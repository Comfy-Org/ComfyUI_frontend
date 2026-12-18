import type { Locator, Page } from '@playwright/test'
import { expect } from '@playwright/test'

import { TestIds } from '@e2e/fixtures/selectors'

const { newTabStart } = TestIds

/**
 * The start screen a tab opened as new shows over its empty canvas: New
 * Blank Workflow, the topbar's new-tab button, or closing the last tab.
 */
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

  /** The list's section heading: Recent, or Popular templates when there is no recent work. */
  listHeading(name: 'Recent' | 'Popular templates'): Locator {
    return this.recentList.getByRole('heading', { name, exact: true })
  }

  /**
   * Leaves the screen with Esc, as a user would, for a test that needs the
   * bare empty canvas of a new tab. Esc counts when it comes from the screen
   * or the canvas, so it starts in the empty search box; Esc first closes an
   * open results menu, so it presses until the screen is gone.
   */
  async dismiss(): Promise<void> {
    await expect(this.root).toBeVisible()
    await this.search.focus()
    await expect(async () => {
      await this.page.keyboard.press('Escape')
      await expect(this.root).toBeHidden({ timeout: 1_000 })
    }).toPass({ timeout: 5_000 })
  }
}
