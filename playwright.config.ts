import type { PlaywrightTestConfig } from '@playwright/test'
import { defineConfig, devices } from '@playwright/test'

const distribution = process.env.DISTRIBUTION
Object.assign(globalThis, {
  __DISTRIBUTION__:
    distribution === 'desktop' ||
    distribution === 'localhost' ||
    distribution === 'cloud'
      ? distribution
      : process.env.DEV_SERVER_COMFYUI_URL?.includes('.comfy.org')
        ? 'cloud'
        : 'localhost',
  __IS_NIGHTLY__: process.env.IS_NIGHTLY === 'true',
})

const maybeLocalOptions: PlaywrightTestConfig = process.env.PLAYWRIGHT_LOCAL
  ? {
      timeout: 30_000,
      retries: 0,
      workers: 1,
      use: {
        trace: 'off',
        video: process.env.RECORD_VIDEO === 'true' ? 'on' : 'off',
        launchOptions: {
          slowMo: Number(process.env.SLOW_MO) || 0,
        },
      },
    }
  : {
      retries: process.env.CI ? 3 : 0,
      workers: process.env.CI ? 2 : undefined,
      use: {
        trace: 'on-first-retry',
        video: process.env.RECORD_VIDEO === 'true' ? 'on' : undefined,
        launchOptions: {
          slowMo: Number(process.env.SLOW_MO) || 0,
        },
      },
    }

const UNTRANSFORMED_RECORDER_CODEGEN = '**/*.raw.spec.ts'

export default defineConfig({
  testDir: './browser_tests',
  testIgnore: [
    '**/liveCloud/**',
    '**/crossOriginSession/**',
    '**/*.test.ts',
    ...(process.env.VUE_WRAPPER_PILOT_CAPTURE
      ? []
      : ['**/vueWrapperPilot.spec.ts']),
    UNTRANSFORMED_RECORDER_CODEGEN,
    ...(process.env.COMFY_TEST_RECORDING
      ? []
      : ['**/_recording-session.spec.ts']),
  ],
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: process.env.PLAYWRIGHT_BLOB_OUTPUT_DIR ? 'blob' : 'html',
  ...maybeLocalOptions,

  globalSetup:
    process.env.PLAYWRIGHT_CLOUD_LIVE === '1'
      ? undefined
      : './browser_tests/globalSetup.ts',
  globalTeardown:
    process.env.PLAYWRIGHT_CLOUD_LIVE === '1'
      ? undefined
      : './browser_tests/globalTeardown.ts',

  projects:
    process.env.PLAYWRIGHT_CLOUD_LIVE === '1'
      ? [
          {
            name: 'cloud-live',
            testMatch: '**/tests/liveCloud/**/*.spec.ts',
            testIgnore: [],
            fullyParallel: false,
            retries: 0,
            timeout: 120_000,
            expect: { timeout: 30_000 },
            use: {
              ...devices['Desktop Chrome'],
              locale: 'en-US',
              trace: 'off',
              video: 'off',
              screenshot: 'off',
            },
          } satisfies NonNullable<PlaywrightTestConfig['projects']>[number],
        ]
      : [
          {
            name: 'chromium',
            use: { ...devices['Desktop Chrome'] },
            timeout: 30_000,
            grepInvert:
              /@mobile|@perf|@audit|@cloud|@desktop|@custom-nodes|@agent-harness/,
          },

          {
            name: 'desktop',
            use: { ...devices['Desktop Chrome'] },
            timeout: 15000,
            grep: /@desktop/,
          },

          {
            name: 'agent-harness',
            use: { ...devices['Desktop Chrome'] },
            timeout: 180000,
            grep: /@agent-harness/,
          },

          {
            name: 'custom-nodes',
            use: {
              ...devices['Desktop Chrome'],
              trace: 'retain-on-failure',
            },
            timeout: 15000,
            grep: /@custom-nodes/,
            fullyParallel: false,
          },

          {
            name: 'performance',
            use: {
              ...devices['Desktop Chrome'],
              trace: 'retain-on-failure',
            },
            timeout: 60_000,
            grep: /@perf/,
            fullyParallel: false,
          },

          {
            name: 'audit',
            use: {
              ...devices['Desktop Chrome'],
              trace: 'retain-on-failure',
            },
            timeout: 120_000,
            grep: /@audit/,
            fullyParallel: false,
          },

          {
            name: 'chromium-2x',
            use: { ...devices['Desktop Chrome'], deviceScaleFactor: 2 },
            timeout: 15000,
            grep: /@2x/,
          },

          {
            name: 'chromium-0.5x',
            use: { ...devices['Desktop Chrome'], deviceScaleFactor: 0.5 },
            timeout: 15000,
            grep: /@0.5x/,
          },

          {
            name: 'cloud',
            use: { ...devices['Desktop Chrome'] },
            timeout: 15000,
            grep: /@cloud/,
            grepInvert: /@oss|@mobile-ios/,
          },

          {
            name: 'mobile-chrome',
            use: { ...devices['Pixel 5'], hasTouch: true },
            grep: /@mobile\b/,
            grepInvert: /@mobile-ios/,
          },

          {
            name: 'mobile-safari',
            use: { ...devices['iPhone 15'] },
            grep: /@mobile-ios/,
          },
        ],
})
