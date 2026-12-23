import type { Page } from '@playwright/test'

export interface ComfyPageCore {
  readonly page: Page
  nextFrame(): Promise<void>
}
