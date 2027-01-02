import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    globals: false,
    include: ['src/**/*.test.ts'],
    setupFiles: [
      '../../vitest.network.setup.ts',
      '../../vitest.timer.setup.ts',
    ],
    coverage: {
      reporter: ['text', 'lcov'],
    },
    mockReset: true,
    restoreMocks: true,
    unstubEnvs: true,
    unstubGlobals: true,
  },
})
