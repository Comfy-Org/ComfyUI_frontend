import type { Locator, Page } from '@playwright/test'
import { expect } from '@playwright/test'

import { TestIds } from '@e2e/fixtures/selectors'

const { newTabStart } = TestIds

export class NewTabStartScreen {
  readonly root: Locator
  readonly chips: Locator
  readonly search: Locator
  readonly results: Locator
  readonly emptyWorkflow: Locator
  readonly recentList: Locator

  constructor(private readonly page: Page) {
    this.root = page.getByTestId(newTabStart.root)
    this.chips = this.root.getByTestId(newTabStart.chips)
    this.search = this.root.getByTestId(newTabStart.search)
    this.results = this.root.getByTestId(newTabStart.results)
    this.emptyWorkflow = this.root.getByTestId(newTabStart.emptyWorkflow)
    this.recentList = this.root.getByTestId(newTabStart.recentList)
  }

  listHeading(name: 'Recent' | 'Popular templates'): Locator {
    return this.recentList.getByRole('heading', { name, exact: true })
  }

  async dismiss(): Promise<void> {
    await expect(this.root).toBeVisible()
    await this.search.focus()
    await expect(async () => {
      await this.page.keyboard.press('Escape')
      await expect(this.root).toBeHidden({ timeout: 1_000 })
    }).toPass({ timeout: 5_000 })
  }
}
