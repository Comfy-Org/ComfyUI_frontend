import type { BrowserContext, Page, Route } from '@playwright/test'

type RemoveRoute = () => Promise<void>

const pageMergeRemovals = new WeakMap<Page, RemoveRoute[]>()

async function mergeFeatures(
  route: Route,
  features: Record<string, unknown>,
): Promise<void> {
  const response = await route.fetch()
  await route.fulfill({
    response,
    json: { ...(await response.json()), ...features },
  })
}

async function settleAll(operations: Iterable<Promise<void>>): Promise<void> {
  const results = await Promise.allSettled(operations)
  const failure = results.find((result) => result.status === 'rejected')
  if (failure) throw failure.reason
}

async function routeMergedFeatures(
  target: Page | BrowserContext,
  url: string | ((url: URL) => boolean),
  features: Record<string, unknown>,
): Promise<RemoveRoute> {
  const inFlight = new Set<Promise<void>>()
  let draining = false
  const handler = (route: Route) => {
    if (draining) return route.fallback()
    const operation = mergeFeatures(route, features)
    inFlight.add(operation)
    return operation.finally(() => {
      inFlight.delete(operation)
    })
  }
  await target.route(url, handler)
  return async () => {
    draining = true
    try {
      await settleAll(inFlight)
    } finally {
      await target.unroute(url, handler)
    }
  }
}

export function mergeContextServerFeatures(
  context: BrowserContext,
  origin: string,
  features: Record<string, unknown>,
): Promise<RemoveRoute> {
  return routeMergedFeatures(
    context,
    (url) => url.origin === origin && url.pathname === '/api/features',
    features,
  )
}

export async function drainPageFeatureMerges(page: Page): Promise<void> {
  const removals = pageMergeRemovals.get(page) ?? []
  await settleAll(removals.map((remove) => remove()))
}

export class FeatureFlagHelper {
  private readonly featuresRouteRemovals: RemoveRoute[] = []

  constructor(private readonly page: Page) {}

  async seedFlags(flags: Record<string, unknown>): Promise<void> {
    await this.page.addInitScript((flagMap: Record<string, unknown>) => {
      for (const [key, value] of Object.entries(flagMap)) {
        localStorage.setItem(`ff:${key}`, JSON.stringify(value))
      }
    }, flags)
  }

  async setFlags(flags: Record<string, unknown>): Promise<void> {
    await this.page.evaluate((flagMap: Record<string, unknown>) => {
      for (const [key, value] of Object.entries(flagMap)) {
        localStorage.setItem(`ff:${key}`, JSON.stringify(value))
      }
    }, flags)
  }

  async setFlag(name: string, value: unknown): Promise<void> {
    await this.setFlags({ [name]: value })
  }

  async clearFlags(): Promise<void> {
    await this.page.evaluate(() => {
      const keysToRemove: string[] = []
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i)
        if (key?.startsWith('ff:')) keysToRemove.push(key)
      }
      keysToRemove.forEach((k) => {
        localStorage.removeItem(k)
      })
    })
  }

  async setServerFlags(flags: Record<string, unknown>): Promise<void> {
    await this.page.evaluate((flagMap: Record<string, unknown>) => {
      window.app!.api.serverFeatureFlags.value = {
        ...window.app!.api.serverFeatureFlags.value,
        ...flagMap,
      }
    }, flags)
  }

  async setServerFlagsPersistent(
    flags: Record<string, unknown>,
  ): Promise<void> {
    await this.page.evaluate((flagMap: Record<string, unknown>) => {
      const api = window.app!.api
      const apply = () => {
        api.serverFeatureFlags.value = {
          ...api.serverFeatureFlags.value,
          ...flagMap,
        }
      }
      apply()
      api.addEventListener('feature_flags', apply)
    }, flags)
  }

  async seedServerFlags(flags: Record<string, unknown>): Promise<void> {
    await this.page.addInitScript(installSeededServerFlags, flags)
  }

  async clearServerFlagsPersistent(flagNames: string[]): Promise<void> {
    await this.page.evaluate((names: string[]) => {
      const api = window.app!.api
      const apply = () => {
        const flags = { ...api.serverFeatureFlags.value }
        for (const name of names) delete flags[name]
        api.serverFeatureFlags.value = flags
      }
      apply()
      api.addEventListener('feature_flags', apply)
    }, flagNames)
  }

  async serveServerFlagsOnHandshake(
    flags: Record<string, unknown>,
  ): Promise<void> {
    await this.page.routeWebSocket(/\/ws/, (socket) => {
      socket.send(JSON.stringify({ type: 'feature_flags', data: flags }))
    })
  }

  async mockServerFeatures(features: Record<string, unknown>): Promise<void> {
    const handler = (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(features),
      })
    await this.page.route('**/api/features', handler)
    this.featuresRouteRemovals.push(() =>
      this.page.unroute('**/api/features', handler),
    )
  }

  async mergeServerFeatures(features: Record<string, unknown>): Promise<void> {
    const remove = await routeMergedFeatures(
      this.page,
      '**/api/features',
      features,
    )
    this.featuresRouteRemovals.push(remove)
    const removals = pageMergeRemovals.get(this.page) ?? []
    pageMergeRemovals.set(this.page, [...removals, remove])
  }

  async clearMocks(): Promise<void> {
    const removals = this.featuresRouteRemovals.splice(0)
    await settleAll(removals.map((remove) => remove()))
  }
}

export function installSeededServerFlags(
  flagMap: Record<string, unknown>,
): void {
  const seeded = (window.__seededServerFlags ??= {})
  Object.assign(seeded, flagMap)
  if (Object.getOwnPropertyDescriptor(window, 'app')?.set) return
  let comfyApp: Window['app']
  Object.defineProperty(window, 'app', {
    configurable: true,
    get: () => comfyApp,
    set: (value: Window['app']) => {
      comfyApp = value
      const api = value?.api
      if (!api) return
      const apply = () => {
        api.serverFeatureFlags.value = {
          ...api.serverFeatureFlags.value,
          ...window.__seededServerFlags,
        }
      }
      apply()
      api.addEventListener('feature_flags', apply)
    },
  })
}
