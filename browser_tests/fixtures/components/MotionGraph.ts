import type { Page } from '@playwright/test'

export class MotionGraph {
  constructor(private readonly page: Page) {}

  get connectedInput() {
    return this.page.locator(
      '[data-node-id="3"] .lg-slot--input.lg-slot--connected',
    )
  }
}
