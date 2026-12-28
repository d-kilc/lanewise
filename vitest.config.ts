import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // This package only exists to stop server code reaching the browser. Tests run it on purpose.
  resolve: { alias: { 'server-only': fileURLToPath(new URL('./tests/empty.ts', import.meta.url)) } },
  test: { include: ['tests/**/*.test.ts'] },
});
