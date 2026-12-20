import type { ComfyDownloadProgress } from '@comfyorg/comfyui-desktop-bridge-types'
import type { Page } from '@playwright/test'

import { desktopFixture } from '@e2e/fixtures/desktopFixture'

export interface RequestedModelDownload {
  url: string
  filename: string
  directory: string
}

export interface DownloadControl {
  action: 'pause' | 'resume' | 'cancel'
  ref: string
}

declare global {
  interface Window {
    __modelDownloadMock?: {
      downloads: RequestedModelDownload[]
      controls: DownloadControl[]
      listeners: ((progress: ComfyDownloadProgress) => void)[]
    }
  }
}

export class ModelDownloadHost {
  constructor(private readonly page: Page) {}

  /** Model downloads the renderer handed to the host, in order. */
  async downloads(): Promise<RequestedModelDownload[]> {
    return this.page.evaluate(() => window.__modelDownloadMock?.downloads ?? [])
  }

  /** Pause, resume and cancel calls the renderer sent, in order. */
  async controls(): Promise<DownloadControl[]> {
    return this.page.evaluate(() => window.__modelDownloadMock?.controls ?? [])
  }

  /** Delivers one progress event to every listener the renderer registered. */
  async emitProgress(progress: ComfyDownloadProgress): Promise<void> {
    await this.page.evaluate((event) => {
      for (const listener of window.__modelDownloadMock?.listeners ?? []) {
        listener(event)
      }
    }, progress)
  }
}

export const desktopModelDownloadFixture = desktopFixture.extend<{
  modelDownloadHost: ModelDownloadHost
  heldModelDownloads: ComfyDownloadProgress[]
}>({
  heldModelDownloads: [[], { option: true }],

  page: async ({ page, heldModelDownloads }, use) => {
    await page.addInitScript((held: ComfyDownloadProgress[]) => {
      const state = {
        downloads: [] as RequestedModelDownload[],
        controls: [] as DownloadControl[],
        listeners: [] as ((progress: ComfyDownloadProgress) => void)[],
      }
      window.__modelDownloadMock = state

      const bridge = {
        isRemote: () => false,
        downloadModel: async (
          url: string,
          filename: string,
          directory: string,
        ) => {
          state.downloads.push({ url, filename, directory })
          const pending: ComfyDownloadProgress = {
            id: `host-job-${state.downloads.length}`,
            url,
            filename,
            directory,
            progress: 0,
            status: 'pending',
          }
          for (const listener of state.listeners) listener(pending)
          return true
        },
        pauseDownload: async (ref: string) => {
          state.controls.push({ action: 'pause', ref })
          return true
        },
        resumeDownload: async (ref: string) => {
          state.controls.push({ action: 'resume', ref })
          return true
        },
        cancelDownload: async (ref: string) => {
          state.controls.push({ action: 'cancel', ref })
          return true
        },
        listModelDownloads: async () => held,
        onDownloadProgress: (
          listener: (progress: ComfyDownloadProgress) => void,
        ) => {
          state.listeners.push(listener)
          return () => {
            state.listeners = state.listeners.filter(
              (registered) => registered !== listener,
            )
          }
        },
      }

      Object.assign(window, {
        __comfyDesktop2: { ...window.__comfyDesktop2, ...bridge },
      })
    }, heldModelDownloads)
    await use(page)
  },

  modelDownloadHost: async ({ page }, use) => {
    await use(new ModelDownloadHost(page))
  },
})
