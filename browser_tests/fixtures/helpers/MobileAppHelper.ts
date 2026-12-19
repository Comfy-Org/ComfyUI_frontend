import type { Locator, Page } from '@playwright/test'
import { expect } from '@playwright/test'

import type { ComfyPageCore } from '@e2e/fixtures/comfyPageCore'
import { TestIds } from '@e2e/fixtures/selectors'
import { nextFrame } from '@e2e/fixtures/utils/timing'

export class MobileAppHelper {
  private readonly page: Page
  readonly contentPanel: Locator
  readonly navigation: Locator
  readonly navigationTabs: Locator
  readonly view: Locator
  readonly workflows: Locator

  constructor(comfyPage: ComfyPageCore) {
    this.page = comfyPage.page
    this.view = this.page.getByTestId(TestIds.linear.mobile)
    this.contentPanel = this.view.getByRole('tabpanel').first()
    this.navigation = this.page.getByRole('tablist').filter({ hasText: 'Run' })
    this.navigationTabs = this.navigation.getByRole('tab')
    this.workflows = this.view.getByTestId(TestIds.linear.mobileWorkflows)
  }

  async switchWorkflow(workflowName: string) {
    await this.workflows.click()
    const workflow = this.page.getByRole('menuitemradio', {
      name: workflowName,
      exact: true
    })
    await workflow.click()
    await this.workflows.click()
    await expect(
      this.page.getByRole('menuitemradio', {
        name: workflowName,
        exact: true,
        checked: true
      })
    ).toBeVisible()
    await this.page.keyboard.press('Escape')
    await expect(workflow).toBeHidden()
  }
  async navigateTab(name: 'run' | 'outputs' | 'assets') {
    await this.navigation.getByRole('tab', { name }).click()
  }
  async tap(locator: Locator, { count = 1 }: { count?: number } = {}) {
    for (let i = 0; i < count; i++) await locator.tap()
  }

  /** Resize the viewport and wait until the page has rendered at the new size. */
  async resizeViewport(size: { width: number; height: number }) {
    await this.page.setViewportSize(size)
    await expect
      .poll(() =>
        this.page.evaluate(() => [window.innerWidth, window.innerHeight])
      )
      .toEqual([size.width, size.height])
    await nextFrame(this.page)
  }
}
