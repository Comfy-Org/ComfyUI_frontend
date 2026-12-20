import type { Locator, Page } from '@playwright/test'

import { BaseDialog } from '@e2e/fixtures/components/BaseDialog'
import type { SettingDialog } from '@e2e/fixtures/components/SettingDialog'
import { CLOUD_SELF_EMAIL } from '@e2e/fixtures/helpers/CloudAuthHelper'

export class DeleteAccountDialog extends BaseDialog {
  readonly emailInput: Locator
  readonly deleteButton: Locator

  constructor(page: Page) {
    super(
      page,
      page.getByRole('dialog').filter({ hasText: 'Delete your account?' }),
    )
    this.emailInput = this.root.getByLabel(
      `Type ${CLOUD_SELF_EMAIL} to confirm`,
    )
    this.deleteButton = this.root.getByRole('button', {
      name: 'Delete account',
    })
  }

  async open(settingDialog: SettingDialog) {
    await settingDialog.open()
    await settingDialog.category('User').click()
    await this.page.getByRole('button', { name: 'Delete account' }).click()
    await this.waitForVisible()
  }
}
