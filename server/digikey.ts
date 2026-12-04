import { execFile } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { promisify } from 'node:util';
import { digiKeyPartNumber } from '../src/digikey.ts';

const run = promisify(execFile);

export type DigiKeyLookup = (partNumber: string) => Promise<string | undefined>;

export function createDigiKeyLookup(directory: string): DigiKeyLookup {
  return async (partNumber) => {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const program = process.env.PCB_DIGIKEY_CLI?.trim() || 'dktools';
    const result = await run(program, ['search', 'part', '--no-save', '--', partNumber], {
      cwd: directory,
      timeout: 15000,
      maxBuffer: 1024 * 1024,
    }).catch((error: { stdout?: string }) => {
      // dktools emits a JSON error and exits nonzero if the catalog has no product.
      const payload = error.stdout ? JSON.parse(error.stdout) : undefined;
      if (payload?.error?.status_code === 404) return undefined;
      throw error;
    });
    if (!result) return;
    const response = JSON.parse(result.stdout);
    const product = response.product;
    if (response.ok && Array.isArray(product?.variations) && product.variations.some(
      (variation: { digikey_product_number?: unknown } | null) =>
        digiKeyPartNumber(variation?.digikey_product_number)?.toUpperCase() === partNumber.toUpperCase(),
    )) {
      return typeof product.product_url === 'string' ? product.product_url : undefined;
    }
  };
}

export function cacheDigiKeyLookup(lookup: DigiKeyLookup): DigiKeyLookup {
  const recent = new Map<string, { result: Promise<string | undefined>; expiresAt: number }>();
  return (partNumber) => {
    const now = Date.now();
    for (const [key, entry] of recent) {
      if (entry.expiresAt <= now) recent.delete(key);
    }
    const key = partNumber.toUpperCase();
    const previous = recent.get(key);
    if (previous) return previous.result;

    const entry = { result: lookup(partNumber), expiresAt: Infinity };
    recent.set(key, entry);
    // Chromium can request the same local redirect twice for one navigation.
    void entry.result.then(
      () => { entry.expiresAt = Date.now() + 30000; },
      () => { entry.expiresAt = Date.now() + 1000; },
    );
    return entry.result;
  };
}
