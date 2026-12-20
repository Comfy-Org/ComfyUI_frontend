import type {
  ComfyTemplateInputAsset,
  ComfyTemplateInputDownloadProgress,
} from '@comfyorg/comfyui-desktop-bridge-types'
import type { Page } from '@playwright/test'

import { desktopFixture } from '@e2e/fixtures/desktopFixture'

export interface TemplateInputSeed {
  templateId: string
  assets: ComfyTemplateInputAsset[]
}

declare global {
  interface Window {
    __templateInputMock?: {
      assetsByTemplate: Record<string, ComfyTemplateInputAsset[]>
      lookups: string[]
      downloads: { templateId: string; assetId: string }[]
      listeners: ((data: ComfyTemplateInputDownloadProgress) => void)[]
    }
  }
}

export class TemplateInputHost {
  constructor(private readonly page: Page) {}

  async lookups(): Promise<string[]> {
    return this.page.evaluate(() => window.__templateInputMock?.lookups ?? [])
  }

  async downloads(): Promise<{ templateId: string; assetId: string }[]> {
    return this.page.evaluate(() => window.__templateInputMock?.downloads ?? [])
  }

  async emitProgress(
    progress: ComfyTemplateInputDownloadProgress,
  ): Promise<void> {
    await this.page.evaluate((event) => {
      for (const listener of window.__templateInputMock?.listeners ?? []) {
        listener(event)
      }
    }, progress)
  }
}

export const desktopTemplateInputsFixture = desktopFixture.extend<{
  templateInputHost: TemplateInputHost
  seedTemplateInputs: (seeds: TemplateInputSeed[]) => Promise<void>
}>({
  page: async ({ page }, use) => {
    await page.addInitScript(() => {
      const state = {
        assetsByTemplate: {} as Record<string, ComfyTemplateInputAsset[]>,
        lookups: [] as string[],
        downloads: [] as { templateId: string; assetId: string }[],
        listeners: [] as ((data: ComfyTemplateInputDownloadProgress) => void)[],
      }
      window.__templateInputMock = state

      const bridge = {
        getTemplateInputAssets: async (templateId: string) => {
          state.lookups.push(templateId)
          return state.assetsByTemplate[templateId] ?? []
        },
        downloadTemplateInputAsset: async (
          templateId: string,
          assetId: string,
        ) => {
          state.downloads.push({ templateId, assetId })
          const asset = (state.assetsByTemplate[templateId] ?? []).find(
            (candidate) => candidate.assetId === assetId,
          )
          const download = {
            downloadId: `job-${assetId}`,
            filename: asset?.filename ?? `${assetId}.png`,
            progress: 0,
            status: 'pending' as const,
          }
          for (const listener of state.listeners) {
            listener({
              ...download,
              templateInputs: [{ templateId, assetId }],
            })
          }
          return { status: 'accepted' as const, download }
        },
        onTemplateInputDownloadProgress: (
          callback: (data: ComfyTemplateInputDownloadProgress) => void,
        ) => {
          state.listeners.push(callback)
          return () => {
            state.listeners = state.listeners.filter(
              (listener) => listener !== callback,
            )
          }
        },
      }

      Object.assign(window, {
        __comfyDesktop2: { ...window.__comfyDesktop2, ...bridge },
      })
    })
    await use(page)
  },

  templateInputHost: async ({ page }, use) => {
    await use(new TemplateInputHost(page))
  },

  seedTemplateInputs: async ({ page }, use) => {
    await use(async (seeds: TemplateInputSeed[]) => {
      await page.evaluate((seeded: TemplateInputSeed[]) => {
        const mock = window.__templateInputMock
        if (!mock) throw new Error('template input bridge was never installed')
        for (const { templateId, assets } of seeded) {
          mock.assetsByTemplate[templateId] = assets
        }
      }, seeds)
    })
  },
})
