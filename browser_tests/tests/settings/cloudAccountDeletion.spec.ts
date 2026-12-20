import { expect } from '@playwright/test'

import { test } from '@e2e/fixtures/cloudAccountDeletionFixture'
import {
  DELETABLE_ACCOUNT,
  PAID_PLAN_ACCOUNT,
  STALE_SIGN_IN_REFUSAL,
  TEAM_OWNER_REFUSAL,
} from '@e2e/fixtures/data/accountDeletion'
import { CLOUD_SELF_EMAIL } from '@e2e/fixtures/helpers/CloudAuthHelper'

test.describe('Cloud account deletion', { tag: '@cloud' }, () => {
  test('lists the blockers ingest returns and offers no way to confirm', async ({
    comfyPage,
    accountDeletion,
  }) => {
    await accountDeletion.mockDeletion(PAID_PLAN_ACCOUNT)
    await accountDeletion.boot()
    const { dialog } = accountDeletion

    await dialog.open(comfyPage.settingDialog)

    await expect(
      dialog.root.getByText('Cancel your paid plan and wait for it to end.', {
        exact: false,
      }),
    ).toBeVisible()
    await expect(dialog.emailInput).toHaveCount(0)
    await expect(dialog.deleteButton).toBeDisabled()
  })

  test('sends the typed email and opens the confirmation page', async ({
    comfyPage,
    accountDeletion,
  }) => {
    await accountDeletion.mockDeletion(DELETABLE_ACCOUNT)
    await accountDeletion.serveAccountDeletedPage()
    await accountDeletion.boot()
    const { dialog } = accountDeletion

    await dialog.open(comfyPage.settingDialog)
    await dialog.emailInput.fill('someone@else.com')
    await expect(dialog.deleteButton).toBeDisabled()

    await dialog.emailInput.fill(CLOUD_SELF_EMAIL.toUpperCase())
    await expect(dialog.deleteButton).toBeEnabled()
    await dialog.deleteButton.click()

    await expect(comfyPage.page).toHaveURL(/\/cloud\/account-deleted/)
    await expect(
      comfyPage.page.getByText('Your account is being deleted'),
    ).toBeVisible()
    expect(accountDeletion.posts).toEqual([
      { confirm_email: CLOUD_SELF_EMAIL.toUpperCase() },
    ])
  })

  test('shows the blockers when ingest refuses the request', async ({
    comfyPage,
    accountDeletion,
  }) => {
    await accountDeletion.mockDeletion(DELETABLE_ACCOUNT, TEAM_OWNER_REFUSAL)
    await accountDeletion.boot()
    const { dialog } = accountDeletion

    await dialog.open(comfyPage.settingDialog)
    await dialog.emailInput.fill(CLOUD_SELF_EMAIL)
    await dialog.deleteButton.click()

    await expect(
      dialog.root.getByText('Delete the team workspaces you own.'),
    ).toBeVisible()
    await expect(comfyPage.page).not.toHaveURL(/account-deleted/)
  })

  test('asks the user to sign in again when the sign-in is too old', async ({
    comfyPage,
    accountDeletion,
  }) => {
    await accountDeletion.mockDeletion(DELETABLE_ACCOUNT, STALE_SIGN_IN_REFUSAL)
    await accountDeletion.boot()
    const { dialog } = accountDeletion

    await dialog.open(comfyPage.settingDialog)
    await dialog.emailInput.fill(CLOUD_SELF_EMAIL)
    await dialog.deleteButton.click()

    await expect(
      comfyPage.page.getByText('Re-authentication Required'),
    ).toBeVisible()
    await expect(comfyPage.page).not.toHaveURL(/account-deleted/)
  })
})
