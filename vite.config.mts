import { execSync } from 'child_process'
import { existsSync } from 'fs'
import type { IncomingMessage, ServerResponse } from 'http'
import { resolve } from 'path'
import { Readable } from 'stream'
import type { ReadableStream as NodeReadableStream } from 'stream/web'

import { sentryVitePlugin } from '@sentry/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import vue from '@vitejs/plugin-vue'
import { config as dotenvConfig } from 'dotenv'
import { visualizer } from 'rollup-plugin-visualizer'
import { FileSystemIconLoader } from 'unplugin-icons/loaders'
import IconsResolver from 'unplugin-icons/resolver'
import Icons from 'unplugin-icons/vite'
import typegpuPlugin from 'unplugin-typegpu/vite'
import Components from 'unplugin-vue-components/vite'
import type { ProxyOptions } from 'vite'
import { createHtmlPlugin } from 'vite-plugin-html'
import vueDevTools from 'vite-plugin-vue-devtools'
import { defineConfig } from 'vitest/config'

import { cloudflareAccessHeaders } from './build/cloudflareAccess.ts'
import {
  createDevAgentConfig,
  devServerAgentRoutes,
} from './build/devAgentConfig.ts'
import { comfyAPIPlugin } from './build/plugins/comfyAPIPlugin.ts'
import { devShareSnapshots } from './build/plugins/devShareSnapshots.ts'
import { vueDevtoolsKitStub } from './build/plugins/vueDevtoolsKitStub.ts'
import {
  hasCompleteSentryUploadConfig,
  resolveSentryUploadConfig,
} from './build/sentryUploadConfig.ts'

dotenvConfig()

const IS_DEV = process.env.NODE_ENV === 'development'
const SHOULD_MINIFY = process.env.ENABLE_MINIFY === 'true'
const ANALYZE_BUNDLE = process.env.ANALYZE_BUNDLE === 'true'
const DISABLE_TEMPLATES_PROXY = process.env.DISABLE_TEMPLATES_PROXY === 'true'
const GENERATE_SOURCEMAP = process.env.GENERATE_SOURCEMAP !== 'false'
const COLLECT_COVERAGE = process.env.COLLECT_COVERAGE === 'true'
const IS_DES_1417_PROTOTYPE = process.env.VITE_DES_1417_PROTOTYPE === 'true'
const IS_STORYBOOK = process.env.npm_lifecycle_event === 'storybook'
const TEST_SYSTEM_TIME = Date.parse('2024-06-15T12:00:00Z')
const BROWSER_TESTS_DIR = resolve('browser_tests')
const FRONTEND_SCRIPT_TESTS = [
  'scripts/agentConversationFromLangfuse.test.ts',
  'scripts/registry-census/matrix_runner.test.ts',
  'scripts/testingPinia.test.ts',
]
const ISOLATED_STORE_TESTS = [
  'src/stores/entityIdStore.test.ts',
  'src/testing/pinia.test.ts',
]
const CENSUS_TESTS = ['scripts/registry-census/*.census.test.ts']

const NODE_ENVIRONMENT_TESTS = [
  'src/platform/workflow/validation/schemas/shippedTemplates.test.ts',
]

const CRITICAL_COVERAGE_DIRS = [
  'src/base',
  'src/composables',
  'src/core',
  'src/lib/litegraph/src/node',
  'src/lib/litegraph/src/subgraph',
  'src/lib/litegraph/src/utils',
  'src/platform/assets/adapters',
  'src/platform/assets/composables',
  'src/platform/assets/integration',
  'src/platform/assets/services',
  'src/platform/assets/stores',
  'src/platform/assets/types',
  'src/platform/assets/utils',
  'src/platform/extensions',
  'src/platform/billing/api',
  'src/platform/billing/composables',
  'src/platform/billing/stores',
  'src/platform/billing/utils',
  'src/platform/keybindings',
  'src/platform/navigation',
  'src/platform/remote',
  'src/platform/remoteConfig',
  'src/platform/secrets',
  'src/platform/settings',
  'src/platform/workflow',
  'src/platform/workflowErrors/errorCatalog',
  'src/platform/workflowErrors/missingMedia',
  'src/platform/workflowErrors/missingModel',
  'src/platform/workflowErrors/nodeReplacement',
  'src/platform/workspace/api',
  'src/platform/workspace/auth',
  'src/platform/workspace/composables',
  'src/platform/workspace/stores',
  'src/platform/workspace/utils',
  'src/schemas',
  'src/scripts',
  'src/services',
  'src/stores',
  'src/utils',
  'src/platform/customNodes/manager/composables',
  'src/platform/customNodes/manager/services',
  'src/platform/customNodes/manager/stores',
  'src/platform/customNodes/manager/utils',
  'src/workbench/utils',
]

// A single glob key so vitest aggregates all critical dirs into one
// thresholds bucket instead of one bucket per glob
const CRITICAL_COVERAGE_GLOB = `{${CRITICAL_COVERAGE_DIRS.join(',')}}/**/*.{ts,vue}`

const CRITICAL_COVERAGE_THRESHOLDS = {
  statements: 69,
  branches: 60,
  functions: 67,
  lines: 70,
}

// Keep this high-coverage surface separate from the lower general floor.
const AGENT_PANEL_COVERAGE_ROOT = 'src/workbench/extensions/agent'
const AGENT_PANEL_COVERAGE_GLOB = `${AGENT_PANEL_COVERAGE_ROOT}/**/*.{ts,vue}`

// Fail closed if the coverage root moves instead of matching zero files.
if (!existsSync(resolve(import.meta.dirname, AGENT_PANEL_COVERAGE_ROOT))) {
  throw new Error(
    `Agent coverage bucket root '${AGENT_PANEL_COVERAGE_ROOT}' does not exist. ` +
      'If the directory moved, update AGENT_PANEL_COVERAGE_ROOT — otherwise the ' +
      'coverage floor for the agent surface silently passes on zero files.',
  )
}

// Re-measured 2026-10-22 on a full `pnpm test:coverage` run against this tree:
// 95.88% statements / 91.70% branches / 96.69% functions / 97.51% lines. The
// floor sits ~3 points under each, which is about one large untested file of
// headroom: tight enough that a real regression trips it, loose enough that
// ordinary churn does not.
const AGENT_PANEL_COVERAGE_THRESHOLDS = {
  statements: 93,
  branches: 88,
  functions: 94,
  lines: 95,
}

const NON_CRITICAL_LITEGRAPH_COVERAGE_EXCLUDE = [
  'src/lib/litegraph/imgs/**',
  'src/lib/litegraph/public/**',
  'src/lib/litegraph/src/*.{ts,vue}',
  'src/lib/litegraph/src/__fixtures__/**',
  'src/lib/litegraph/src/__snapshots__/**',
  'src/lib/litegraph/src/canvas/**',
  'src/lib/litegraph/src/infrastructure/**',
  'src/lib/litegraph/src/types/**',
  'src/lib/litegraph/src/widgets/**',
]

const DES_1417_CONTENT_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' data: blob:",
  "worker-src 'self' blob:",
  "frame-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ')

// Open Graph / Twitter Meta Tags Constants
const VITE_OG_URL = 'https://cloud.comfy.org'
const VITE_OG_TITLE =
  'Comfy Cloud: Run ComfyUI online | Zero Setup, Powerful GPUs, Create anywhere'
const VITE_OG_DESC =
  'Bring your creative ideas to life with Comfy Cloud. Build and run your workflows to generate stunning images and videos instantly using powerful GPUs — all from your browser, no installation required.'
const VITE_OG_IMAGE = `${VITE_OG_URL}/assets/images/og-image.png`
const VITE_OG_KEYWORDS = 'ComfyUI, Comfy Cloud, ComfyUI online'

export function getCanonicalTags(distribution: string | undefined) {
  return distribution === 'cloud'
    ? [
        {
          tag: 'link',
          attrs: { rel: 'canonical', href: `${VITE_OG_URL}/` },
          injectTo: 'head' as const,
        },
      ]
    : []
}

// Auto-detect cloud mode from DEV_SERVER_COMFYUI_URL
const DEV_SERVER_COMFYUI_ENV_URL = process.env.DEV_SERVER_COMFYUI_URL
const IS_CLOUD_URL = DEV_SERVER_COMFYUI_ENV_URL?.includes('.comfy.org')

const DISTRIBUTION: 'desktop' | 'localhost' | 'cloud' =
  process.env.DISTRIBUTION === 'desktop' ||
  process.env.DISTRIBUTION === 'localhost' ||
  process.env.DISTRIBUTION === 'cloud'
    ? process.env.DISTRIBUTION
    : IS_CLOUD_URL
      ? 'cloud'
      : 'localhost'
const SENTRY_UPLOAD_ENABLED = DISTRIBUTION === 'cloud' && !IS_DEV
const SENTRY_UPLOAD =
  SENTRY_UPLOAD_ENABLED && hasCompleteSentryUploadConfig(process.env)
    ? resolveSentryUploadConfig(process.env)
    : undefined
// Nightly builds are from main branch; RC/stable builds are from core/* branches
// Can be overridden via IS_NIGHTLY env var for testing
const IS_NIGHTLY = process.env.IS_NIGHTLY === 'true'

// Resolve the frontend git commit hash at build time.
// Priority: FRONTEND_COMMIT_HASH env var → git rev-parse HEAD → 'unknown'
// FRONTEND_COMMIT_HASH is an escape hatch for non-git environments (e.g. Docker
// build containers without .git) where the commit hash can be injected externally.
let GIT_COMMIT = process.env.FRONTEND_COMMIT_HASH || ''
if (!GIT_COMMIT) {
  try {
    GIT_COMMIT = execSync('git rev-parse HEAD', {
      timeout: 5000,
      windowsHide: true,
    })
      .toString()
      .trim()
  } catch {
    GIT_COMMIT = 'unknown'
  }
}

/**
 * Escape hatch for a poisoned CDN/browser cache.
 *
 * A content hash only changes when the chunk's own bytes change, so a routine
 * redeploy leaves stable vendor chunks — `rolldown-runtime`, `vendor-*` — at
 * byte-identical URLs. When one of those has been pinned as a 404 by an
 * intermediary or a browser (IR-105), redeploying cannot dislodge it: the
 * client never re-requests a URL it believes it already has.
 *
 * Setting ASSET_CACHE_BUST inserts its value into every emitted asset name, so
 * every URL is new and nothing can be served from a poisoned entry.
 *
 * Only ever increment this. Clearing it reverts filenames to exactly the names
 * that were poisoned in the first place.
 */
function assetCacheBustNames() {
  const salt = process.env.ASSET_CACHE_BUST
  if (!salt) return {}
  if (!/^[a-zA-Z0-9]+$/.test(salt)) {
    throw new Error(
      `ASSET_CACHE_BUST must be alphanumeric (got "${salt}") — it becomes part of every asset filename.`,
    )
  }
  return {
    entryFileNames: `assets/[name]-cb${salt}-[hash].js`,
    chunkFileNames: `assets/[name]-cb${salt}-[hash].js`,
    assetFileNames: `assets/[name]-cb${salt}-[hash][extname]`,
  }
}

// Disable Vue DevTools for production cloud distribution
const DISABLE_VUE_PLUGINS =
  process.env.DISABLE_VUE_PLUGINS === 'true' ||
  (DISTRIBUTION === 'cloud' && !IS_DEV) ||
  IS_STORYBOOK

const DEV_SEVER_FALLBACK_URL =
  DISTRIBUTION === 'cloud'
    ? 'https://stagingcloud.comfy.org'
    : 'http://127.0.0.1:8188'

const DEV_SERVER_COMFYUI_URL =
  DEV_SERVER_COMFYUI_ENV_URL || DEV_SEVER_FALLBACK_URL
const devAgentConfig = createDevAgentConfig(process.env, DISTRIBUTION)

const accessHeaders = cloudflareAccessHeaders(
  process.env,
  DEV_SERVER_COMFYUI_URL,
)

if (accessHeaders && process.env.VITE_REMOTE_DEV === 'true') {
  throw new Error(
    'Cloudflare Access credentials cannot be used with VITE_REMOTE_DEV; bind the authenticated proxy to loopback.',
  )
}

// Cloudflare routes on the Host header, so a token is only usable on a request
// that carries the backend's host rather than the dev server's.
const backendProxyConfig: ProxyOptions = {
  ...(DISTRIBUTION === 'cloud' ? { secure: false, changeOrigin: true } : {}),
  ...(accessHeaders
    ? {
        headers: accessHeaders,
        changeOrigin: true,
        secure: true,
        bypass: rejectForeignCaller,
      }
    : {}),
}

// The agent proxy adds the session token, so only the dev server's own pages may use it.
function isCrossOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin
  if (origin === undefined) return false
  try {
    return new URL(origin).host !== req.headers.host
  } catch {
    return true
  }
}

// A foreign page cannot read a cross-origin response without CORS headers, but
// the request still reaches the gated backend with our service token attached,
// so a CORS-simple `POST /api/interrupt` from another localhost port drives a
// real side effect on it. `Origin` covers those writes; browsers omit it on a
// simple GET, so `Sec-Fetch-Site` covers the rest. A caller that sends neither
// is not a browser page and is left alone, which is the policy `/api/agent`
// already applies to its own token.
function isForeignCaller(req: IncomingMessage): boolean {
  if (isCrossOrigin(req)) return true
  const site = req.headers['sec-fetch-site']
  return typeof site === 'string' && site !== 'same-origin' && site !== 'none'
}

// Refuses the caller before the Access token is attached. Vite turns a `false`
// bypass result into a bare 404, so the 403 and its reason are written here
// first; the already-ended response makes Vite's status assignment a no-op.
// `res` is undefined on a WebSocket upgrade, which `authenticatedWsGuard`
// owns, so this leaves that path untouched.
function rejectForeignCaller(
  req: IncomingMessage,
  res: ServerResponse | undefined,
): false | null {
  if (!accessHeaders || !res || !isForeignCaller(req)) return null
  res.statusCode = 403
  res.end('The authenticated dev proxy serves the dev server origin only')
  return false
}

// `bypass` is a single slot, so a route that already owns one has to run the
// credential guard itself rather than inheriting it from `backendProxyConfig`.
function guardedBypass(
  bypass: NonNullable<ProxyOptions['bypass']>,
): NonNullable<ProxyOptions['bypass']> {
  return (req, res, options) =>
    rejectForeignCaller(req, res) === false ? false : bypass(req, res, options)
}

// Browsers do not apply the same-origin policy to WebSocket handshakes, so any
// page can open ws://localhost:5173/ws. Once the service token rides on that
// upgrade the dev server is an authenticated relay to the gated backend, so
// reject a cross-origin upgrade the same way `/api/agent` does. Only applied
// where credentials are actually attached, leaving the unconfigured checkout's
// `/ws` proxy exactly as it was.
const authenticatedWsGuard: Pick<ProxyOptions, 'configure'> = accessHeaders
  ? {
      configure: (proxy) => {
        proxy.on('proxyReqWs', (_proxyReq, req, socket) => {
          if (isCrossOrigin(req)) socket.destroy()
        })
      },
    }
  : {}
function handleGcsRedirect(
  proxyRes: IncomingMessage,
  req: IncomingMessage,
  res: ServerResponse,
) {
  const location = proxyRes.headers.location
  const isGcsRedirect =
    proxyRes.statusCode === 302 &&
    location?.includes('storage.googleapis.com') &&
    proxyRes.headers.via?.includes('google')

  // Not a GCS redirect - pass through normally
  if (!isGcsRedirect || !location) {
    Object.keys(proxyRes.headers).forEach((key) => {
      const value = proxyRes.headers[key]
      if (value !== undefined) {
        res.setHeader(key, value)
      }
    })
    res.writeHead(proxyRes.statusCode || 200)
    proxyRes.pipe(res)
    return
  }

  // GCS redirect detected - fetch server-side to avoid CORS. Range headers
  // are forwarded and the partial-content response relayed so ranged reads
  // behave like production, where the browser talks to GCS directly.
  const rangeHeader = req.headers.range
  fetch(location, rangeHeader ? { headers: { range: rangeHeader } } : undefined)
    .then(async (gcsResponse) => {
      if (!gcsResponse.body) {
        res.statusCode = 500
        res.end('Empty response from GCS')
        return
      }

      // Set response headers from GCS
      res.statusCode = gcsResponse.status
      res.setHeader(
        'Content-Type',
        gcsResponse.headers.get('content-type') || 'application/octet-stream',
      )

      for (const header of [
        'content-length',
        'content-range',
        'accept-ranges',
        'cache-control',
        'etag',
        'last-modified',
      ]) {
        const value = gcsResponse.headers.get(header)
        if (value) {
          res.setHeader(header, value)
        }
      }

      // Convert Web ReadableStream to Node.js stream and pipe to client
      const readable = Readable.fromWeb(gcsResponse.body as NodeReadableStream)
      readable.pipe(res)
    })
    .catch((error) => {
      console.error('Error fetching from GCS:', error)
      res.statusCode = 500
      res.end('Error fetching media')
    })
}

const gcsRedirectProxyConfig: ProxyOptions = {
  target: DEV_SERVER_COMFYUI_URL,
  ...backendProxyConfig,
  selfHandleResponse: true,
  configure: (proxy) => {
    proxy.on('proxyRes', handleGcsRedirect)
  },
}

// Disabling absolute asset-URL transforms under Vitest keeps `/assets/...` as
// string literals, avoiding rootless `file:///assets/...` imports that crash
// Vitest's `createRequire` on Windows.
const vuePluginOptions = process.env.VITEST
  ? { template: { transformAssetUrls: { includeAbsolute: false } } }
  : undefined

export default defineConfig({
  base: DISTRIBUTION === 'cloud' ? '/' : '',
  server: {
    host: devAgentConfig.host,
    allowedHosts: process.env.AMP_ORB ? true : undefined,
    warmup: {
      clientFiles: ['./src/main.ts', './src/views/GraphView.vue'],
    },
    watch: {
      ignored: [
        './browser_tests/**',
        './node_modules/**',
        '.eslintcache',
        '.oxlintrc.json',
        '*.config.{ts,mts}',
        '**/.git/**',
        '**/.github/**',
        '**/*.{test,spec,stories}.ts',
        '**/coverage/**',
        '**/dist/**',
        '**/playwright-report/**',
        '**/test-results/**',
      ],
    },
    proxy: {
      '/internal': {
        target: DEV_SERVER_COMFYUI_URL,
        ...backendProxyConfig,
      },

      ...(DISTRIBUTION === 'cloud'
        ? {
            '/api/view': gcsRedirectProxyConfig,
            '/api/viewvideo': gcsRedirectProxyConfig,
          }
        : {}),

      ...devServerAgentRoutes(devAgentConfig.proxy, {
        target: DEV_SERVER_COMFYUI_URL,
        ...backendProxyConfig,
      }),

      '/api': {
        target: DEV_SERVER_COMFYUI_URL,
        ...backendProxyConfig,
        bypass: guardedBypass((req, res, _options) => {
          if (!res) return null

          // Return empty array for extensions API as these modules
          // are not on vite's dev server.
          if (req.url === '/api/extensions') {
            res.end(JSON.stringify([]))
            return false
          }

          // Bypass multi-user auth check from staging (cloud only)
          if (DISTRIBUTION === 'cloud' && req.url === '/api/users') {
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({})) // Return empty object to simulate single-user mode
            return false
          }

          return null
        }),
      },

      '/oauth': {
        target: DEV_SERVER_COMFYUI_URL,
        ...backendProxyConfig,
        bypass: guardedBypass((req) => {
          const path = (req.url ?? '').split('?')[0]
          if (path === '/oauth/consent' || path.startsWith('/oauth/consent/')) {
            return req.url
          }
          return null
        }),
      },

      '/ws': {
        target: DEV_SERVER_COMFYUI_URL,
        ws: true,
        ...backendProxyConfig,
        ...authenticatedWsGuard,
      },

      '/workflow_templates': {
        target: DEV_SERVER_COMFYUI_URL,
        ...backendProxyConfig,
      },

      '/extensions': {
        target: DEV_SERVER_COMFYUI_URL,
        changeOrigin: true,
        ...backendProxyConfig,
      },

      '/docs': {
        target: DEV_SERVER_COMFYUI_URL,
        changeOrigin: true,
        ...backendProxyConfig,
      },

      ...(!DISABLE_TEMPLATES_PROXY
        ? {
            '/templates': {
              target: DEV_SERVER_COMFYUI_URL,
              ...backendProxyConfig,
            },
          }
        : {}),

      '/testsubrouteindex': {
        target: 'http://localhost:5173',
        rewrite: (path) => path.substring('/testsubrouteindex'.length),
      },
    },
  },

  plugins: [
    ...(!DISABLE_VUE_PLUGINS
      ? [vueDevTools(), vue(vuePluginOptions), createHtmlPlugin({})]
      : [vue(vuePluginOptions)]),
    vueDevtoolsKitStub(!DISABLE_VUE_PLUGINS),
    tailwindcss(),
    typegpuPlugin({}),
    comfyAPIPlugin(IS_DEV),
    devShareSnapshots(resolve(import.meta.dirname, 'dev-share-snapshots')),
    {
      name: 'emit-build-manifest',
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'build-manifest.json',
          source: JSON.stringify({
            commit: GIT_COMMIT,
            distribution: DISTRIBUTION,
          }),
        })
      },
    },
    {
      name: 'inject-frontend-commit',
      transformIndexHtml: () => [
        {
          tag: 'script',
          children: `globalThis.__COMFYUI_FRONTEND_COMMIT__=${JSON.stringify(GIT_COMMIT)}`,
          injectTo: 'head-prepend',
        },
      ],
    },
    // Exclude proprietary fonts from non-cloud builds
    {
      name: 'exclude-proprietary-fonts',
      generateBundle(_options, bundle) {
        if (DISTRIBUTION !== 'cloud') {
          for (const [fileName] of Object.entries(bundle)) {
            if (/(ABCROM|PPFormula).*\.(woff2?|ttf|otf)$/i.test(fileName)) {
              delete bundle[fileName]
            }
          }
        }
      },
    },
    // Inject legacy user stylesheet links for desktop/localhost only
    {
      name: 'inject-user-stylesheet-links',
      enforce: 'post',
      transformIndexHtml(html) {
        if (DISTRIBUTION === 'cloud' || IS_DES_1417_PROTOTYPE) return html

        return {
          html,
          tags: [
            {
              tag: 'link',
              attrs: {
                rel: 'stylesheet',
                type: 'text/css',
                href: 'user.css',
              },
              injectTo: 'head-prepend',
            },
          ],
        }
      },
    },

    ...(IS_DES_1417_PROTOTYPE
      ? [
          {
            name: 'des-1417-public-page',
            enforce: 'post' as const,
            transformIndexHtml: () => [
              {
                tag: 'meta',
                attrs: {
                  'http-equiv': 'Content-Security-Policy',
                  content: DES_1417_CONTENT_POLICY,
                },
                injectTo: 'head-prepend' as const,
              },
              {
                tag: 'meta',
                attrs: { name: 'robots', content: 'noindex, nofollow' },
                injectTo: 'head-prepend' as const,
              },
            ],
          },
        ]
      : []),

    // Twitter/Open Graph meta tags plugin (cloud distribution only)
    {
      name: 'inject-twitter-meta',
      transformIndexHtml(html) {
        if (DISTRIBUTION !== 'cloud') {
          return {
            html,
            tags: [{ tag: 'title', children: 'ComfyUI', injectTo: 'head' }],
          }
        }

        return {
          html,
          tags: [
            ...getCanonicalTags(DISTRIBUTION),
            // Basic SEO
            { tag: 'title', children: VITE_OG_TITLE, injectTo: 'head' },
            {
              tag: 'meta',
              attrs: { name: 'description', content: VITE_OG_DESC },
              injectTo: 'head',
            },
            {
              tag: 'meta',
              attrs: { name: 'keywords', content: VITE_OG_KEYWORDS },
              injectTo: 'head',
            },

            // Twitter Card tags
            {
              tag: 'meta',
              attrs: { name: 'twitter:card', content: 'summary_large_image' },
              injectTo: 'head',
            },
            {
              tag: 'meta',
              attrs: { name: 'twitter:title', content: VITE_OG_TITLE },
              injectTo: 'head',
            },
            {
              tag: 'meta',
              attrs: { name: 'twitter:description', content: VITE_OG_DESC },
              injectTo: 'head',
            },
            {
              tag: 'meta',
              attrs: { name: 'twitter:image', content: VITE_OG_IMAGE },
              injectTo: 'head',
            },

            // Open Graph tags (Twitter fallback & other platforms)
            {
              tag: 'meta',
              attrs: { property: 'og:title', content: VITE_OG_TITLE },
              injectTo: 'head',
            },
            {
              tag: 'meta',
              attrs: { property: 'og:description', content: VITE_OG_DESC },
              injectTo: 'head',
            },
            {
              tag: 'meta',
              attrs: { property: 'og:image', content: VITE_OG_IMAGE },
              injectTo: 'head',
            },
            {
              tag: 'meta',
              attrs: { property: 'og:url', content: VITE_OG_URL },
              injectTo: 'head',
            },
            {
              tag: 'meta',
              attrs: { property: 'og:type', content: 'website' },
              injectTo: 'head',
            },
            {
              tag: 'meta',
              attrs: { property: 'og:site_name', content: 'Comfy Cloud' },
              injectTo: 'head',
            },
            {
              tag: 'meta',
              attrs: { property: 'og:locale', content: 'en_US' },
              injectTo: 'head',
            },
          ],
        }
      },
    },
    Icons({
      compiler: 'vue3',
      customCollections: {
        comfy: FileSystemIconLoader('packages/design-system/src/icons'),
      },
    }),

    Components({
      dts: !process.env.VITEST,
      resolvers: [
        IconsResolver({
          customCollections: ['comfy'],
        }),
      ],
      dirs: ['src/components', 'src/layout', 'src/views'],
      deep: true,
      extensions: ['vue'],
      directoryAsNamespace: true,
    }),

    // Bundle analyzer - generates dist/stats.html after build
    // Only enabled when ANALYZE_BUNDLE=true
    ...(ANALYZE_BUNDLE
      ? [
          visualizer({
            filename: 'dist/stats.html',
            open: true,
            gzipSize: true,
            brotliSize: true,
            template: 'treemap', // or 'sunburst', 'network'
          }),
        ]
      : []),

    // Sentry sourcemap upload plugin
    // Uploads sourcemaps to both staging and prod Sentry projects so that
    // error stack traces are readable in both environments.
    ...(SENTRY_UPLOAD_ENABLED
      ? [
          {
            name: 'validate-sentry-upload-config',
            apply: 'build' as const,
            configResolved: () => {
              resolveSentryUploadConfig(process.env)
            },
          },
          ...(SENTRY_UPLOAD ? [sentryVitePlugin(SENTRY_UPLOAD)] : []),
        ]
      : []),
  ],

  build: {
    minify: SHOULD_MINIFY,
    target: 'es2022',
    // Use 'hidden' so sourcemaps are still generated (for Sentry upload) but the
    // browser-facing `//# sourceMappingURL=` comment is NOT injected into the JS
    // bundles. This kills the ~57k/3d `/assets/*.js.map` 404 noise in prod
    // (the .map files aren't served) without losing Sentry symbolication. See FE-1405.
    // A coverage build serves its own .map files and needs the comment back:
    // monocart maps V8 coverage to src/** only by following it.
    sourcemap: GENERATE_SOURCEMAP && (COLLECT_COVERAGE || 'hidden'),
    // Exclude heavy optional vendor chunks from initial module preload
    // These chunks are only needed when their features are used (3D, terminal, etc.)
    modulePreload: {
      resolveDependencies: (_filename, deps, { hostType }) => {
        // Only filter for HTML entry points, not for dynamic imports
        if (hostType !== 'html') return deps

        // Exclude heavy vendor chunks that should be lazy-loaded
        // - vendor-three: 3D preview (Load3D nodes)
        // - vendor-xterm: Terminal emulator (logs panel)
        // - vendor-tiptap: Rich text editor (markdown widgets)
        // - vendor-chart: Chart.js (stats/monitoring)
        // - vendor-yjs: CRDT library (layout store, loaded on first graph)
        const lazyVendors = [
          'vendor-three',
          'vendor-xterm',
          'vendor-tiptap',
          'vendor-chart',
          'vendor-yjs',
        ]
        return deps.filter(
          (dep) => !lazyVendors.some((vendor) => dep.includes(vendor)),
        )
      },
    },
    rolldownOptions: {
      treeshake: {
        manualPureFunctions: [
          'console.clear',
          'console.count',
          'console.countReset',
          'console.debug',
          'console.dir',
          'console.dirxml',
          'console.group',
          'console.groupCollapsed',
          'console.groupEnd',
          'console.info',
          'console.log',
          'console.profile',
          'console.profileEnd',
          'console.table',
          'console.time',
          'console.timeEnd',
          'console.timeLog',
          'console.trace',
        ],
      },
      output: {
        keepNames: true,
        ...assetCacheBustNames(),
        codeSplitting: {
          groups: [
            // Framework core - highest priority, very stable
            {
              name: 'vendor-vue-core',
              test: /[\\/]node_modules[\\/](vue|@vue|pinia|vue-router)[\\/]/,
              priority: 20,
            },

            {
              name: 'vendor-firebase',
              test: /[\\/]node_modules[\\/](@?firebase|@firebase)[\\/]/,
              priority: 15,
            },
            {
              name: 'vendor-sentry',
              test: /[\\/]node_modules[\\/]@sentry[\\/]/,
              priority: 15,
            },
            {
              name: 'vendor-datadog',
              test: /[\\/]node_modules[\\/]@datadog[\\/]/,
              priority: 15,
            },

            // UI component libraries
            {
              name: 'vendor-reka-ui',
              test: /[\\/]node_modules[\\/]reka-ui[\\/]/,
              priority: 15,
            },

            // Heavy optional features
            {
              name: 'vendor-three',
              test: /[\\/]node_modules[\\/](three|@sparkjsdev)[\\/]/,
              priority: 15,
            },
            {
              name: 'vendor-tiptap',
              test: /[\\/]node_modules[\\/]@tiptap[\\/]/,
              priority: 15,
            },
            {
              name: 'vendor-chart',
              test: /[\\/]node_modules[\\/]chart\.js[\\/]/,
              priority: 15,
            },
            {
              name: 'vendor-xterm',
              test: /[\\/]node_modules[\\/]@xterm[\\/]/,
              priority: 15,
            },
            {
              name: 'vendor-yjs',
              test: /[\\/]node_modules[\\/](yjs|lib0)[\\/]/,
              priority: 15,
            },
            {
              name: 'vendor-ag-psd',
              test: /[\\/]node_modules[\\/]ag-psd[\\/]/,
              priority: 15,
            },

            // Utilities and validation
            {
              name: 'vendor-vueuse',
              test: /[\\/]node_modules[\\/]@vueuse[\\/]/,
              priority: 12,
            },
            {
              name: 'vendor-i18n',
              test: /[\\/]node_modules[\\/](vue-i18n|@intlify)[\\/]/,
              priority: 12,
            },
            {
              name: 'vendor-zod',
              test: /[\\/]node_modules[\\/](zod|zod-validation-error)[\\/]/,
              priority: 12,
            },
            {
              name: 'vendor-axios',
              test: /[\\/]node_modules[\\/]axios[\\/]/,
              priority: 12,
            },
            {
              name: 'vendor-markdown',
              test: /[\\/]node_modules[\\/](marked|dompurify)[\\/]/,
              priority: 12,
            },
          ],
        },
      },
    },
  },

  define: {
    __COMFYUI_FRONTEND_VERSION__: JSON.stringify(
      process.env.npm_package_version,
    ),
    __COMFYUI_FRONTEND_COMMIT__: process.env.VITEST
      ? JSON.stringify(GIT_COMMIT)
      : 'globalThis.__COMFYUI_FRONTEND_COMMIT__',
    __SENTRY_DSN__: JSON.stringify(process.env.SENTRY_DSN || ''),
    __ALGOLIA_APP_ID__: JSON.stringify(process.env.ALGOLIA_APP_ID || ''),
    __ALGOLIA_API_KEY__: JSON.stringify(process.env.ALGOLIA_API_KEY || ''),
    __USE_PROD_CONFIG__: process.env.USE_PROD_CONFIG === 'true',
    __DISTRIBUTION__: JSON.stringify(DISTRIBUTION),
    __IS_NIGHTLY__: JSON.stringify(IS_NIGHTLY),
    'import.meta.env.VITE_DEV_AGENT_PROXY_CREDENTIAL': JSON.stringify(
      devAgentConfig.proxySuppliesCredential ? 'true' : '',
    ),
  },

  resolve: {
    alias: {
      '@/base/credits/comfyCredits':
        '/packages/shared-frontend-utils/src/creditsUtil.ts',
      '@/utils/formatUtil': '/packages/shared-frontend-utils/src/formatUtil.ts',
      '@/utils/networkUtil':
        '/packages/shared-frontend-utils/src/networkUtil.ts',
      '@/utils/urlSafety': '/packages/shared-frontend-utils/src/urlSafety.ts',
      '@': '/src',
      '@e2e': BROWSER_TESTS_DIR,
    },
  },

  optimizeDeps: {
    exclude: ['@comfyorg/comfyui-electron-types'],
    entries: ['index.html'],
  },

  test: {
    mockReset: true,
    restoreMocks: true,
    unstubEnvs: true,
    unstubGlobals: true,
    strictTags: true,
    tags: [
      {
        name: 'concurrent-safe',
        description:
          'Independent async tests with test-owned state and cleanup.',
        concurrent: true,
      },
      {
        name: 'shared-state',
        description: 'Sequential siblings; not a cross-file resource lock.',
        concurrent: false,
      },
    ],
    fakeTimers: { now: TEST_SYSTEM_TIME, shouldAdvanceTime: true },
    globals: true,
    environment: 'happy-dom',
    environmentOptions: {
      happyDOM: {
        settings: {
          // Stop happy-dom fetching real subresources. An <iframe src> or
          // <link rel=stylesheet> pointing at a remote host issues a request
          // that outlives the test; happy-dom aborts it during teardown and
          // the resulting error is reported against whichever file is running
          // then. Unit tests should never depend on the network.
          disableIframePageLoading: true,
          disableCSSFileLoading: true,
          disableJavaScriptFileLoading: true,
        },
      },
    },
    // Pin the timezone so date-formatting assertions are deterministic
    // regardless of the contributor's local timezone (CI runs in UTC).
    env: { TZ: 'UTC' },
    retry: process.env.CI ? 2 : 0,
    projects: [
      {
        extends: true,
        test: {
          name: 'frontend',
          setupFiles: [
            './vitest.console.setup.ts',
            './vitest.timer.setup.ts',
            './vitest.setup.ts',
          ],
          exclude: [...ISOLATED_STORE_TESTS, ...NODE_ENVIRONMENT_TESTS],
          include: [
            'src/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}',
            'packages/api-client/src/**/*.test.ts',
            'packages/graph-model/src/**/*.test.ts',
            'packages/settings-core/src/**/*.test.ts',
            'packages/theme-core/src/**/*.test.ts',
            'packages/telemetry/src/**/*.test.ts',
            'browser_tests/**/*.test.{js,mjs,cjs,ts,mts,cts,jsx,tsx}',
            ...FRONTEND_SCRIPT_TESTS,
          ],
        },
      },
      {
        extends: true,
        test: {
          name: 'node-environment',
          environment: 'node',
          setupFiles: [
            './vitest.console.setup.ts',
            './vitest.network.setup.ts',
            './vitest.timer.setup.ts',
          ],
          include: NODE_ENVIRONMENT_TESTS,
        },
      },
      {
        extends: true,
        test: {
          name: 'isolated-stores',
          environment: 'node',
          setupFiles: [
            './vitest.console.setup.ts',
            './vitest.network.setup.ts',
          ],
          include: ISOLATED_STORE_TESTS,
        },
      },
      {
        extends: true,
        test: {
          name: 'tooling',
          environment: 'node',
          setupFiles: [
            './vitest.console.setup.ts',
            './vitest.network.setup.ts',
          ],
          exclude: [...FRONTEND_SCRIPT_TESTS, ...CENSUS_TESTS],
          include: [
            'scripts/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}',
            'tools/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}',
            'build/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}',
          ],
        },
      },
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html', 'lcov'],
      include: ['src/**/*.{ts,vue}'],
      exclude: [
        'src/**/*.test.ts',
        'src/**/*.spec.ts',
        'src/**/*.stories.ts',
        'src/**/*.d.ts',
        'src/locales/**',
        'src/assets/**',
        'packages/**',
        ...NON_CRITICAL_LITEGRAPH_COVERAGE_EXCLUDE,
      ],
      thresholds: process.env.VITEST_SHARD
        ? undefined
        : {
            [CRITICAL_COVERAGE_GLOB]: CRITICAL_COVERAGE_THRESHOLDS,
            [AGENT_PANEL_COVERAGE_GLOB]: AGENT_PANEL_COVERAGE_THRESHOLDS,
          },
    },
    exclude: [
      'src/__ecs_matrix__/**',
      '**/node_modules/**',
      '**/dist/**',
      '**/cypress/**',
      '**/.{idea,git,cache,output,temp}/**',
      '**/{karma,rollup,webpack,vite,vitest,jest,ava,babel,nyc,cypress,tsup,build,eslint}.config.*',
      '**/.{oxlintrc,oxfmtrc}.json',
    ],
    silent: 'passed-only',
  },
})
