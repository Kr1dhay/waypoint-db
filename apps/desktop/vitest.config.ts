import { defineConfig } from 'vitest/config';

// Unit tests for pure logic (SQL safety, persistence, reducers). Anything that
// needs a real Electron app or database belongs in a manual test.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
});
