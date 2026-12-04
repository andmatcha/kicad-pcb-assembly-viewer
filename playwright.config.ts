import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  testMatch: '*.spec.ts',
  workers: 2,
  use: { viewport: { width: 1300, height: 850 }, serviceWorkers: 'block' },
  projects: [
    {
      name: 'chrome',
      use: { browserName: 'chromium', channel: process.env.PCB_CHROMIUM_BUNDLED ? undefined : 'chrome' },
    },
    { name: 'firefox', use: { browserName: 'firefox' } },
  ],
});
