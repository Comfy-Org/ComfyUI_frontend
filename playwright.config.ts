import { fileURLToPath } from 'node:url'

import type { PlaywrightTestConfig } from '@playwright/test'
import { defineConfig, devices } from '@playwright/test'

import { NODES2_ACCEPTANCE_SETTINGS } from './browser_tests/fixtures/data/nodes2AcceptanceSettings'
import './browser_tests/reporters/nodes2Acceptance/reportDir'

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

export default defineConfig<{ initialSettings: Record<string, unknown> }>({
  testDir: './browser_tests',
  testIgnore: [
    '**/liveCloud/**',
    '**/crossOriginSession/**',
    '**/*.test.ts',
    ...(process.env.VUE_WRAPPER_PILOT_CAPTURE
      ? []
      : ['**/vueWrapperPilot.spec.ts']),
    // Untransformed recorder output — still bare codegen, not a runnable spec
    '**/*.raw.spec.ts',
    // The recorder's scratch spec calls page.pause(), so collecting it outside
    // a recording session hangs the suite. comfy-test opts back in.
    ...(process.env.COMFY_TEST_RECORDING
      ? []
      : ['**/_recording-session.spec.ts']),
  ],
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: [
    [process.env.PLAYWRIGHT_BLOB_OUTPUT_DIR ? 'blob' : 'html'],
    [
      fileURLToPath(
        new URL(
          './browser_tests/reporters/nodes2AcceptanceReporter.ts',
          import.meta.url,
        ),
      ),
    ],
  ],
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
              /@mobile|@perf|@audit|@cloud|@desktop|@custom-nodes|@agent-harness|@nodes2-acceptance/,
          },

          {
            name: 'nodes2-acceptance',
            use: {
              ...devices['Desktop Chrome'],
              trace: 'retain-on-failure',
              initialSettings: NODES2_ACCEPTANCE_SETTINGS,
            },
            timeout: 30_000,
            grep: /@nodes2-acceptance/,
            grepInvert: /@acceptance-packs|@acceptance-perf|@acceptance-layout/,
          },

          {
            name: 'nodes2-acceptance-packs',
            use: {
              ...devices['Desktop Chrome'],
              trace: 'retain-on-failure',
              initialSettings: NODES2_ACCEPTANCE_SETTINGS,
            },
            timeout: 60_000,
            grep: /@acceptance-packs/,
            fullyParallel: false,
          },

          {
            name: 'nodes2-acceptance-perf',
            workers: 1,
            use: {
              ...devices['Desktop Chrome'],
              trace: 'off',
              video: 'off',
              initialSettings: NODES2_ACCEPTANCE_SETTINGS,
            },
            timeout: 600_000,
            grep: /@acceptance-perf/,
            fullyParallel: false,
          },

          {
            name: 'nodes2-acceptance-layout',
            use: {
              ...devices['Desktop Chrome'],
              viewport: { width: 1600, height: 1400 },
              trace: 'off',
              video: 'off',
              initialSettings: NODES2_ACCEPTANCE_SETTINGS,
            },
            timeout: 3_600_000,
            grep: /@acceptance-layout/,
            fullyParallel: true,
          },

          {
            name: 'desktop',
            use: { ...devices['Desktop Chrome'] },
            timeout: 15000,
            grep: /@desktop/,
          },

          // Runs only against the local agent integration harness
          // (scripts/dev-agent-integration.ts): the panel's local-agent path gates
          // on VITE_AGENT_STANDALONE, baked at build time and unset in the CI
          // dist, so these specs are excluded from every CI project by tag.
          {
            name: 'agent-harness',
            use: { ...devices['Desktop Chrome'] },
            timeout: 180000,
            grep: /@agent-harness/,
          },

          // The custom-node suite needs the manifest packs installed and a quiet
          // backend queue, so it runs in its own gating job
          // (ci-tests-custom-nodes.yaml) with --workers=1, not alongside the
          // parallel main e2e shards: the auto-run tier waits on the WHOLE queue
          // to go quiet before it measures, which a parallel shard cannot provide.
          // retain-on-failure trace: ~40 serial tests, negligible overhead, and a
          // red run needs 6 installed packs + a live backend to reproduce.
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
