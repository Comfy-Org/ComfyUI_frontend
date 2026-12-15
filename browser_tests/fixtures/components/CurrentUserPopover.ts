import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { TestIds } from '@e2e/fixtures/selectors'

export class CurrentUserPopover {
  readonly trigger: Locator
  readonly root: Locator

  constructor(page: Page) {
    this.trigger = page.getByRole('button', { name: 'Current user' })
    this.root = page.getByTestId(TestIds.user.currentUserPopover)
  }

  async open(): Promise<void> {
    await this.trigger.click()
    await expect(this.root).toBeVisible()
  }

  async close(): Promise<void> {
    await this.trigger.click()
    await expect(this.root).toBeHidden()
  }

  async expectTruncatedName(name: string): Promise<void> {
    const heading = this.root.getByRole('heading', { name })
    await expect(heading).toBeVisible()
    await expect
      .poll(() => this.root.evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBe(0)
    await expect
      .poll(() => heading.evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBeGreaterThan(0)
    await expect(heading).toHaveAttribute('title', name)
  }
}
