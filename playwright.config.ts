import { defineConfig, devices } from '@playwright/test';

/**
 * Browser tests run the real app against fake services on this computer, so they are free, repeatable
 * and need no keys. Chrome must be installed. Stop `npm run dev` first: Next.js runs one at a time.
 */
const FAKES = 'http://localhost:3399';

/** The map needs WebGL. Macs draw it with their own graphics chip, and other machines in software. */
const GRAPHICS =
  process.platform === 'darwin'
    ? ['--use-angle=metal', '--enable-gpu']
    : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env['CI'],
  retries: process.env['CI'] ? 1 : 0,
  reporter: process.env['CI'] ? 'github' : 'list',
  use: {
    baseURL: 'http://localhost:3398',
    channel: 'chrome',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: { args: GRAPHICS },
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1280, height: 800 } } },
    { name: 'phone', use: { ...devices['Pixel 7'], channel: 'chrome' } },
  ],
  webServer: [
    { command: 'tsx e2e/fake-services.ts', url: `${FAKES}/health` },
    {
      command: 'next dev --port 3398',
      url: 'http://localhost:3398',
      timeout: 60_000,
      env: {
        ASSISTANT: 'stand-in',
        ANTHROPIC_API_KEY: '',
        ORS_API_KEY: 'fake',
        ROUTING_URL: `${FAKES}/ors`,
        GEOCODING_URL: `${FAKES}/pelias`,
        ROADS_URL: `${FAKES}/overpass`,
        WIKIMEDIA_URL: `${FAKES}/wikimedia`,
        // All tests share one server, so together they plan more than the app-wide limits allow.
        LIMIT_ROUTES_PER_MINUTE: '2000',
        LIMIT_ROUTES_PER_DAY: '20000',
        LIMIT_SNAPS_PER_MINUTE: '2000',
        LIMIT_SNAPS_PER_DAY: '20000',
        UPSTASH_REDIS_REST_URL: '',
        UPSTASH_REDIS_REST_TOKEN: '',
      },
    },
  ],
});
