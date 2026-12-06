import type { Page, Route } from '@playwright/test'

type FeaturesRouteHandler = (route: Route) => Promise<void>

export class FeatureFlagHelper {
  private readonly featuresRouteHandlers: FeaturesRouteHandler[] = []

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
        ...flagMap
      }
    }, flags)
  }

  async setServerFlagsPersistent(
    flags: Record<string, unknown>
  ): Promise<void> {
    await this.page.evaluate((flagMap: Record<string, unknown>) => {
      const api = window.app!.api
      const apply = () => {
        api.serverFeatureFlags.value = {
          ...api.serverFeatureFlags.value,
          ...flagMap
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
    flags: Record<string, unknown>
  ): Promise<void> {
    await this.page.routeWebSocket(/\/ws/, (socket) => {
      socket.send(JSON.stringify({ type: 'feature_flags', data: flags }))
    })
  }

  async mockServerFeatures(features: Record<string, unknown>): Promise<void> {
    await this.routeFeatures((route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(features)
      })
    )
  }

  async mergeServerFeatures(features: Record<string, unknown>): Promise<void> {
    await this.routeFeatures(async (route) => {
      const response = await route.fetch()
      await route.fulfill({
        response,
        json: { ...(await response.json()), ...features }
      })
    })
  }

  async clearMocks(): Promise<void> {
    const handlers = this.featuresRouteHandlers.splice(0)
    for (const handler of handlers)
      await this.page.unroute('**/api/features', handler)
  }

  private async routeFeatures(handler: FeaturesRouteHandler): Promise<void> {
    this.featuresRouteHandlers.push(handler)
    await this.page.route('**/api/features', handler)
  }
}

export function installSeededServerFlags(
  flagMap: Record<string, unknown>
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
          ...window.__seededServerFlags
        }
      }
      apply()
      api.addEventListener('feature_flags', apply)
    }
  })
}
