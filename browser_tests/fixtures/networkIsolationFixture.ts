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

async function installNetworkGuards(
  context: BrowserContext,
  { origins, unexpected }: NetworkPolicy,
) {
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
}

async function installOfflineMocks(context: BrowserContext) {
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
}

/**
 * Every browser context a test opens gets the same egress policy: the origin
 * guard, then either nothing more (live origins), the offline mocks plus the
 * live Cloud mutation policy, or the offline mocks plus local feature mocks.
 * Returns the callback that marks the test as ended for live Cloud routing.
 */
async function installContextPolicy(
  context: BrowserContext,
  networkPolicy: NetworkPolicy,
  liveCloudBillingConfig: LiveCloudBillingConfig | undefined,
  liveNetworkOrigins: string[],
): Promise<() => void> {
  await installNetworkGuards(context, networkPolicy)
  if (liveNetworkOrigins.length > 0) return () => {}
  await installOfflineMocks(context)
  if (liveCloudBillingConfig) {
    return installLiveCloudBillingRouting(
      context,
      networkPolicy,
      liveCloudBillingConfig,
    )
  }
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
  return () => {}
}

export const networkIsolationFixture = base.extend<{
  liveCloudBillingConfig: LiveCloudBillingConfig | undefined
  liveNetworkOrigins: string[]
  billingNewUx: boolean
  networkPolicy: NetworkPolicy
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
  newIsolatedContext: async (
    {
      browser,
      networkPolicy,
      baseURL,
      liveCloudBillingConfig,
      liveNetworkOrigins,
    },
    use,
  ) => {
    const endRouting: (() => void)[] = []
    await use(async () => {
      const context = await browser.newContext({ serviceWorkers: 'block' })
      try {
        guardApiRequests(
          context.request,
          networkPolicy.origins,
          networkPolicy.unexpected,
          baseURL,
          liveCloudBillingConfig,
        )
        endRouting.push(
          await installContextPolicy(
            context,
            networkPolicy,
            liveCloudBillingConfig,
            liveNetworkOrigins,
          ),
        )
        return context
      } catch (error) {
        await context.close()
        throw error
      }
    })
    for (const end of endRouting) end()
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
    const endRouting = await installContextPolicy(
      context,
      networkPolicy,
      liveCloudBillingConfig,
      liveNetworkOrigins,
    )
    await use(context)
    await dropRoutesInFlight(context, networkPolicy, testInfo)
    endRouting()
    restore()
  },
  toast: async ({ page }, use) => {
    await use(new ToastHelper(page))
  },
})
