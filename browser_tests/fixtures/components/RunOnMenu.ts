import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { Tooltip } from '@e2e/fixtures/components/Tooltip'
import type { DeploymentApiMock } from '@e2e/fixtures/helpers/DeploymentApiMock'

export class RunOnMenu {
  public readonly trigger: Locator
  public readonly building: Locator
  public readonly buildName: Locator
  public readonly menu: Locator
  public readonly cloudRow: Locator
  public readonly empty: Locator
  public readonly notice: Locator
  public readonly create: Locator
  public readonly builds: Locator
  private readonly tooltip: Tooltip

  constructor(
    private readonly page: Page,
    private readonly deployments: DeploymentApiMock
  ) {
    this.trigger = page.getByTestId('deployment-switcher-trigger')
    this.building = page.getByTestId('deployment-switcher-building')
    this.buildName = page.getByTestId('deployment-switcher-build-name')
    this.menu = page.getByRole('menu')
    this.cloudRow = page.getByTestId('deployment-row-cloud')
    this.empty = page.getByTestId('deployment-switcher-empty')
    this.notice = page.getByTestId('deployment-switcher-notice')
    this.create = page.getByTestId('deployment-switcher-create')
    this.builds = page.getByTestId('deployment-switcher-builds')
    this.tooltip = new Tooltip(page)
  }

  row(deploymentId: string): Locator {
    return this.page.getByTestId(`deployment-row-${deploymentId}`)
  }

  pencil(deploymentId: string): Locator {
    return this.row(deploymentId).getByTestId('deployment-row-edit')
  }

  buildTooltip(text: string): Locator {
    return this.tooltip.named(text)
  }

  async open(): Promise<void> {
    const reread = this.deployments.nextListingRead()
    await this.trigger.click()
    await reread
    await expect(this.create).toBeVisible()
  }

  async close(): Promise<void> {
    await this.trigger.click()
    await expect(this.create).toBeHidden()
  }

  async openUpdate(deploymentId: string): Promise<void> {
    await this.row(deploymentId).hover()
    await this.pencil(deploymentId).click()
  }
}
