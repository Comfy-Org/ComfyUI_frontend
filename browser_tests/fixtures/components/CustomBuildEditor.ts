import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { Tooltip } from '@e2e/fixtures/components/Tooltip'
import { TestIds } from '@e2e/fixtures/selectors'

export class CustomBuildEditor {
  public readonly extensionsButton: Locator
  public readonly runButton: Locator
  public readonly card: Locator
  public readonly cardMissingItems: Locator
  public readonly cardPlatformButton: Locator
  public readonly switchCard: Locator
  public readonly switchButton: Locator
  public readonly issuesToastOffer: Locator
  public readonly queueBanner: Locator
  private readonly cardCloseButton: Locator
  private readonly switchCardCloseButton: Locator
  private readonly tooltip: Tooltip

  constructor(private readonly comfyPage: ComfyPage) {
    const { page } = comfyPage
    this.extensionsButton = page
      .getByTestId(TestIds.topbar.actionBarCard)
      .getByRole('button', { name: 'Extensions', exact: true })
    this.runButton = comfyPage.runButton
    this.card = page.getByTestId('custom-deployment-card')
    this.cardMissingItems = page.getByTestId('custom-deployment-missing')
    this.cardPlatformButton = page.getByTestId('custom-deployment-platform')
    this.cardCloseButton = this.card.getByRole('button', {
      name: 'Close',
      exact: true
    })
    this.switchCard = page.getByTestId('switch-deployment-card')
    this.switchButton = this.switchCard.getByRole('button', {
      name: 'Switch',
      exact: true
    })
    this.switchCardCloseButton = this.switchCard.getByRole('button', {
      name: 'Close',
      exact: true
    })
    this.issuesToastOffer = page.getByTestId(
      TestIds.dialogs.errorOverlayCustomBuild
    )
    this.queueBanner = page.getByTestId(TestIds.queue.notificationBanner)
    this.tooltip = new Tooltip(page)
  }

  workflowTab(name: string): Locator {
    return this.comfyPage.menu.topbar.tabs.filter({ hasText: name })
  }

  runTooltip(text: string): Locator {
    return this.tooltip.named(text)
  }

  noticeAction(notice: Locator, name: string): Locator {
    return notice.getByRole('button', { name, exact: true })
  }

  noticeTitle(notice: Locator, title: string): Locator {
    return notice.getByText(title, { exact: true })
  }

  workflowTabNames(): Promise<string[]> {
    return this.comfyPage.menu.topbar.getTabNames()
  }

  async openWorkflowMissingAPack(): Promise<void> {
    await this.comfyPage.workflow.loadWorkflow(
      'missing/missing_nodes_same_pack'
    )
  }

  async closeCard(): Promise<void> {
    await this.cardCloseButton.click()
    await expect(this.card).toHaveCount(0)
  }

  async closeSwitchCard(): Promise<void> {
    await this.switchCardCloseButton.click()
    await expect(this.switchCard).toHaveCount(0)
  }
}
