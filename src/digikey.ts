export const DIGIKEY_PRODUCT_PATH = '/api/digikey/product';

const digiKeyHost = /^(?:www\.)?digikey\.(?:jp|com|ca|co\.uk|com\.au|co\.nz|de|fr|it|es|kr|cn)$/i;
const productPath = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?products\/detail\/[^/]+\/[^/]+\/\d+\/?$/i;
const partNumberPattern = /^[a-z0-9][a-z0-9._+/#()=-]{0,119}$/i;

export function digiKeyProductUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  const url = URL.parse(value);
  if (url?.protocol === 'https:' && !url.username && !url.password && !url.port &&
      digiKeyHost.test(url.hostname) && productPath.test(url.pathname)) {
    return url.origin + url.pathname;
  }
}

export function digiKeyPartNumber(value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  const number = value.trim();
  if (partNumberPattern.test(number)) return number;
}
