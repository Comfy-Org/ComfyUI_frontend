import type { Locator } from '@playwright/test'
import { expect } from '@playwright/test'

import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { BaseDialog } from '@e2e/fixtures/components/BaseDialog'

export class ManagerDialog extends BaseDialog {
  public readonly infoPanel: Locator

  constructor(private readonly comfyPage: ComfyPage) {
    super(
      comfyPage.page,
      comfyPage.page.getByRole('dialog').filter({
        has: comfyPage.page.getByRole('heading', { name: 'Nodes Manager' }),
      }),
    )
    this.infoPanel = this.root.getByRole('complementary')
  }

  async open(): Promise<void> {
    await this.comfyPage.command.executeCommand('Comfy.OpenManagerDialog')
    await this.waitForVisible()
  }

  async showPackInfo(packName: string): Promise<Locator> {
    await this.root.getByText(packName, { exact: true }).first().click()
    await expect(
      this.infoPanel.getByText(packName, { exact: true }),
      `Manager should show details for ${packName}`,
    ).toBeVisible()
    return this.infoPanel
  }
}
