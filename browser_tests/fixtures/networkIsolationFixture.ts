import { installSeededServerFlags } from '@e2e/fixtures/helpers/FeatureFlagHelper'
import { ToastHelper } from '@e2e/fixtures/helpers/ToastHelper'
import type { LiveCloudBillingConfig } from '@e2e/fixtures/utils/liveCloudBillingConfig'
import {
  getLiveCloudMutationViolation,
  installLiveCloudBillingRouting,
} from '@e2e/fixtures/utils/liveCloudBillingContext'
import {
  getBlockedRequestViolation,
  getLiveCloudDestinationViolation,
  isLiveCloudMutationAllowed,
  isReportedViolation,
} from '@e2e/fixtures/utils/liveCloudBillingPolicy'
import type { NetworkPolicy } from '@e2e/fixtures/utils/networkPolicy'
import { assetPath } from '@e2e/fixtures/utils/paths'
import { mockDeploymentRolloutRefusal } from '@e2e/fixtures/utils/workspaceMocks'
import type {
  APIRequestContext,
  BrowserContext,
  Page,
  Request,
  Route,
  TestInfo,
} from '@playwright/test'
import { expect, test as base } from '@playwright/test'
import { config as dotenvConfig } from 'dotenv'

import { HERO_SLIDES } from '@/platform/cloud/onboarding/constants/heroSlides'

dotenvConfig()

function guardApiRequests(
  request: APIRequestContext,
  origins: Set<string>,
  unexpected: Set<string>,
  baseURL?: string,
  liveCloudBillingConfig?: LiveCloudBillingConfig,
) {
  const fetch = request.fetch.bind(request)
  request.fetch = async (urlOrRequest, options) => {
    const url = new URL(
      typeof urlOrRequest === 'string' ? urlOrRequest : urlOrRequest.url(),
      baseURL,
    )
    if (!origins.has(url.origin)) {
      const message = `API ${url.origin}${url.pathname}`
      unexpected.add(message)
      throw new Error(`Unexpected external request: ${message}`)
    }
    const method =
      options?.method ??
      (typeof urlOrRequest === 'string' ? 'GET' : urlOrRequest.method())
    if (
      liveCloudBillingConfig &&
      !isLiveCloudMutationAllowed(
        url,
        method.toUpperCase(),
        liveCloudBillingConfig,
      )
    ) {
      const message = `Mutation ${method} ${url.origin}${url.pathname}`
      unexpected.add(message)
      throw new Error(`Forbidden live Cloud request: ${message}`)
    }
    return fetch(urlOrRequest, { ...options, maxRedirects: 0 })
  }
  return () => {
    request.fetch = fetch
  }
}

function blockAndRecord({ unexpected, violation }: NetworkPolicy) {
  return (route: Route) => {
    const entry = violation(route.request())
    if (entry) unexpected.add(entry)
    return route.abort('blockedbyclient')
  }
}

function blockSilently(route: Route) {
  return route.abort('blockedbyclient')
}

async function unlessClosed(page: Page, action: () => Promise<unknown>) {
  try {
    await action()
  } catch (error) {
    if (!page.isClosed()) throw error
  }
}

async function swapRoutes(
  target: Page | BrowserContext,
  block: (route: Route) => Promise<void>,
) {
  await Promise.all([
    target.unrouteAll({ behavior: 'ignoreErrors' }),
    target.route('**/*', block),
  ])
}

async function blockAllRequests(
  context: BrowserContext,
  pages: Page[],
  block: (route: Route) => Promise<void>,
) {
  for (const page of pages)
    await unlessClosed(page, () => swapRoutes(page, block))
  await swapRoutes(context, block)
}

async function dropRoutesInFlight(
  context: BrowserContext,
  networkPolicy: NetworkPolicy,
  { status, expectedStatus }: TestInfo,
) {
  const pages = context.pages()
  const keepPagesForFailureSnapshot = status !== expectedStatus
  if (keepPagesForFailureSnapshot) {
    await blockAllRequests(context, pages, blockSilently)
    return
  }
  await Promise.all(pages.map((page) => page.close()))
  await blockAllRequests(context, pages, blockAndRecord(networkPolicy))
}

interface ContextIsolation {
  baseURL: string | undefined
  networkPolicy: NetworkPolicy
  liveCloudBillingConfig: LiveCloudBillingConfig | undefined
  liveNetworkOrigins: string[]
  billingNewUx: boolean
}

/**
 * Install the egress policy on `context` before any page navigates: requests
 * and sockets to unlisted origins are blocked and recorded, and the known
 * third-party endpoints are mocked. Returns the teardown.
 */
async function isolateContext(
  context: BrowserContext,
  {
    baseURL,
    networkPolicy,
    liveCloudBillingConfig,
    liveNetworkOrigins,
    billingNewUx,
  }: ContextIsolation,
): Promise<(testInfo: TestInfo) => Promise<void>> {
  if (billingNewUx) {
    await context.addInitScript(installSeededServerFlags, {
      billing_new_ux_enabled: billingNewUx,
    })
  }
  const { origins, unexpected } = networkPolicy
  const restore = guardApiRequests(
    context.request,
    origins,
    unexpected,
    baseURL,
    liveCloudBillingConfig,
  )
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (origins.has(url.origin)) {
      await route.fallback()
      return
    }
    unexpected.add(getBlockedRequestViolation(url, route.request().method()))
    await route.abort('blockedbyclient')
  })
  await context.routeWebSocket(
    (url) => !origins.has(url.origin.replace(/^ws/, 'http')),
    async (socket) => {
      const url = new URL(socket.url())
      unexpected.add(`WebSocket ${url.origin}${url.pathname}`)
      await socket.close()
    },
  )
  if (liveNetworkOrigins.length > 0) {
    return async (testInfo: TestInfo) => {
      await dropRoutesInFlight(context, networkPolicy, testInfo)
      restore()
    }
  }
  await context.route('https://huggingface.co/**/resolve/**', (route) =>
    route.request().method() === 'HEAD'
      ? route.fulfill({ status: 200, body: '' })
      : route.fallback(),
  )
  await context.route(
    'https://utt.impactcdn.com/A6951770-3747-434a-9ac7-4e582e67d91f1.js',
    (route) =>
      route.fulfill({ contentType: 'application/javascript', body: '' }),
  )
  await context.route('https://apis.google.com/js/api.js**', (route) =>
    route.fulfill({ status: 503, body: '' }),
  )
  await context.route(
    'https://ajax.googleapis.com/ajax/libs/model-viewer/**',
    (route) =>
      route.fulfill({
        contentType: 'application/javascript',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: '',
      }),
  )
  await context.route('https://cloud.comfy.org/cdn-cgi/trace', (route) =>
    route.fulfill({ contentType: 'text/plain', body: 'loc=US\n' }),
  )
  for (const slide of HERO_SLIDES) {
    await context.route(slide.poster, (route) =>
      route.fulfill({ path: assetPath('image32x32.webp') }),
    )
    await context.route(slide.src, (route) =>
      route.fulfill({ path: assetPath('video/video-preview-portrait.webm') }),
    )
  }
  await context.route(
    'https://{api,stagingapi}.comfy.org/comfy-nodes/*/node',
    (route) => route.fulfill({ status: 404, body: '' }),
  )
  await context.route(
    'https://{api,stagingapi}.comfy.org/nodes{,?*}',
    (route) => route.fulfill({ status: 404, body: '' }),
  )

  let endLiveCloudBillingRouting: (() => void) | undefined
  if (liveCloudBillingConfig) {
    endLiveCloudBillingRouting = await installLiveCloudBillingRouting(
      context,
      networkPolicy,
      liveCloudBillingConfig,
    )
  } else {
    await context.route(
      'https://{cloud,stagingcloud,testcloud}.comfy.org/api/features',
      (route) =>
        route.request().method() === 'GET'
          ? route.fulfill({
              headers: { 'access-control-allow-origin': '*' },
              json: {},
            })
          : route.fallback(),
    )
    await mockDeploymentRolloutRefusal(context)
  }
  return async (testInfo: TestInfo) => {
    await dropRoutesInFlight(context, networkPolicy, testInfo)
    endLiveCloudBillingRouting?.()
    restore()
  }
}

export const networkIsolationFixture = base.extend<{
  liveCloudBillingConfig: LiveCloudBillingConfig | undefined
  liveNetworkOrigins: string[]
  billingNewUx: boolean
  networkPolicy: NetworkPolicy
  /**
   * Open another browser context under this test's egress policy. Use it for
   * a peer or reopened tab instead of `browser.newContext()`, which bypasses
   * the policy. Each context keeps its own storage.
   */
  newIsolatedContext: () => Promise<BrowserContext>
  toast: ToastHelper
}>({
  serviceWorkers: 'block',
  liveCloudBillingConfig: [undefined, { option: true }],
  liveNetworkOrigins: [[], { option: true }],
  billingNewUx: [true, { option: true }],
  networkPolicy: [
    async (
      { baseURL, liveCloudBillingConfig, liveNetworkOrigins },
      use,
      testInfo,
    ) => {
      const frontend =
        process.env.PLAYWRIGHT_TEST_URL || 'http://localhost:8188'
      const origins = liveCloudBillingConfig
        ? new Set([
            liveCloudBillingConfig.PLAYWRIGHT_TEST_URL,
            liveCloudBillingConfig.PLAYWRIGHT_SETUP_API_URL,
            liveCloudBillingConfig.customerOrigin,
            'https://identitytoolkit.googleapis.com',
            'https://securetoken.googleapis.com',
            'https://dreamboothy-dev.firebaseapp.com',
          ])
        : new Set(
            [
              frontend,
              baseURL,
              process.env.PLAYWRIGHT_SETUP_API_URL,
              process.env.DEV_SERVER_COMFYUI_URL,
              ...liveNetworkOrigins,
            ].flatMap((url) => (url ? [new URL(url).origin] : [])),
          )
      const unexpected = new Set<string>()
      function violation(request: Request) {
        const url = new URL(request.url())
        return (
          getLiveCloudDestinationViolation(
            url,
            origins,
            request.isNavigationRequest(),
          ) ??
          (liveCloudBillingConfig &&
            getLiveCloudMutationViolation(
              request,
              origins,
              liveCloudBillingConfig,
            )) ??
          (origins.has(url.origin)
            ? undefined
            : getBlockedRequestViolation(url, request.method()))
        )
      }
      await use({ origins, unexpected, violation })
      const blocked = [...unexpected]
      if (liveCloudBillingConfig) {
        await testInfo.attach('blocked-egress.json', {
          body: JSON.stringify(blocked),
          contentType: 'application/json',
        })
      }
      expect(
        liveCloudBillingConfig ? blocked.filter(isReportedViolation) : blocked,
        liveCloudBillingConfig
          ? 'Forbidden live Cloud requests'
          : liveNetworkOrigins.length > 0
            ? 'Unexpected external requests during a live test'
            : 'Unexpected external requests. Add a local mock.',
      ).toEqual([])
    },
    { auto: true },
  ],
  request: async (
    {
      request,
      baseURL,
      networkPolicy: { origins, unexpected },
      liveCloudBillingConfig,
    },
    use,
  ) => {
    const restore = guardApiRequests(
      request,
      origins,
      unexpected,
      baseURL,
      liveCloudBillingConfig,
    )
    await use(request)
    restore()
  },
  context: async (
    {
      context,
      baseURL,
      networkPolicy,
      liveCloudBillingConfig,
      liveNetworkOrigins,
      billingNewUx,
    },
    use,
    testInfo,
  ) => {
    const teardown = await isolateContext(context, {
      baseURL,
      networkPolicy,
      liveCloudBillingConfig,
      liveNetworkOrigins,
      billingNewUx,
    })
    await use(context)
    await teardown(testInfo)
  },
  newIsolatedContext: async (
    {
      browser,
      baseURL,
      networkPolicy,
      liveCloudBillingConfig,
      liveNetworkOrigins,
      billingNewUx,
    },
    use,
    testInfo,
  ) => {
    const open = new Map<
      BrowserContext,
      (testInfo: TestInfo) => Promise<void>
    >()
    await use(async () => {
      // A test may allow workers for its own context; a peer never keeps one.
      const context = await browser.newContext({ serviceWorkers: 'block' })
      open.set(
        context,
        await isolateContext(context, {
          baseURL,
          networkPolicy,
          liveCloudBillingConfig,
          liveNetworkOrigins,
          billingNewUx,
        }),
      )
      // A test that closes its context has already ended its requests.
      context.once('close', () => open.delete(context))
      return context
    })
    for (const [context, teardown] of open) {
      await teardown(testInfo)
      await context.close()
    }
  },
  toast: async ({ page }, use) => {
    await use(new ToastHelper(page))
  },
})
