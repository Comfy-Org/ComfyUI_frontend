import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { ComfyPage } from '@e2e/fixtures/ComfyPage'
import {
  cloudAppFixture as test,
  waitForCloudApp
} from '@e2e/fixtures/cloudAppFixture'
import { CLOUD_SELF_EMAIL } from '@e2e/fixtures/helpers/CloudAuthHelper'
import { bootCloud, mockCloudBoot } from '@e2e/fixtures/utils/cloudBootMocks'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'

const APP_URL = process.env.PLAYWRIGHT_TEST_URL || 'http://localhost:8188'

const BOOT_SETTINGS = { 'Comfy.TutorialCompleted': true }

interface DeletionAnswer {
  status: number
  body: unknown
}

async function mockDeletionRoute(
  page: Page,
  eligibility: unknown,
  answer: DeletionAnswer = {
    status: 202,
    body: { deletion_requested: true }
  }
) {
  const posts: unknown[] = []
  await page.route('**/api/user/deletion', async (route) => {
    const request = route.request()
    if (request.method() === 'GET') {
      await route.fulfill(jsonRoute(eligibility))
      return
    }
    posts.push(request.postDataJSON())
    await route.fulfill({
      status: answer.status,
      contentType: 'application/json',
      body: JSON.stringify(answer.body)
    })
  })
  return posts
}

const deletable = { can_delete_account: true, blockers: [] }

async function serveAppShellForAccountDeleted(page: Page) {
  const appShell = await page.request
    .get(APP_URL)
    .then((response) => response.text())
    .then((html) => html.replace('<head>', '<head><base href="/">'))
  await page.route('**/cloud/account-deleted*', (route) =>
    route.request().resourceType() === 'document'
      ? route.fulfill({ contentType: 'text/html', body: appShell })
      : route.fallback()
  )
}

async function openDeleteDialog(page: Page, request: ComfyPage['request']) {
  await page.goto(APP_URL)
  await waitForCloudApp(page)
  const settingDialog = new ComfyPage(page, request).settingDialog
  await settingDialog.open()
  await settingDialog.category('User').click()
  await page.getByRole('button', { name: 'Delete account' }).click()
  return page.getByRole('dialog').filter({ hasText: 'Delete your account?' })
}

async function typeEmail(page: Page, email: string) {
  await page.getByLabel(`Type ${CLOUD_SELF_EMAIL} to confirm`).fill(email)
}

test.describe('Cloud account deletion', { tag: '@cloud' }, () => {
  test.beforeEach(async ({ page }) => {
    await mockCloudBoot(page, { features: {}, settings: BOOT_SETTINGS })
    await bootCloud(page)
  })

  test('lists the blockers ingest returns and offers no way to confirm', async ({
    page,
    request
  }) => {
    await mockDeletionRoute(page, {
      can_delete_account: false,
      blockers: ['billing_active'],
      denied_reasons: { can_delete_account: 'billing_active' }
    })

    const dialog = await openDeleteDialog(page, request)

    await expect(
      dialog.getByText('Cancel your paid plan and wait for it to end.', {
        exact: false
      })
    ).toBeVisible()
    await expect(
      dialog.getByLabel(`Type ${CLOUD_SELF_EMAIL} to confirm`)
    ).toHaveCount(0)
    await expect(
      dialog.getByRole('button', { name: 'Delete account' })
    ).toBeDisabled()
  })

  test('sends the typed email and opens the confirmation page', async ({
    page,
    request
  }) => {
    const posts = await mockDeletionRoute(page, deletable)
    await serveAppShellForAccountDeleted(page)
    const dialog = await openDeleteDialog(page, request)
    const confirm = dialog.getByRole('button', { name: 'Delete account' })

    await typeEmail(page, 'someone@else.com')
    await expect(confirm).toBeDisabled()

    await typeEmail(page, CLOUD_SELF_EMAIL.toUpperCase())
    await expect(confirm).toBeEnabled()
    await confirm.click()

    await expect(page).toHaveURL(/\/cloud\/account-deleted/)
    await expect(page.getByText('Your account is being deleted')).toBeVisible()
    expect(posts).toEqual([{ confirm_email: CLOUD_SELF_EMAIL.toUpperCase() }])
  })

  test('shows the blockers when ingest refuses the request', async ({
    page,
    request
  }) => {
    await mockDeletionRoute(page, deletable, {
      status: 409,
      body: {
        code: 'ACCOUNT_DELETION_BLOCKED',
        message: 'Clear the blockers before deleting the account',
        can_delete_account: false,
        blockers: ['team_workspace_owner'],
        denied_reasons: { can_delete_account: 'team_workspace_owner' }
      }
    })
    const dialog = await openDeleteDialog(page, request)

    await typeEmail(page, CLOUD_SELF_EMAIL)
    await dialog.getByRole('button', { name: 'Delete account' }).click()

    await expect(
      dialog.getByText('Delete the team workspaces you own.')
    ).toBeVisible()
    await expect(page).not.toHaveURL(/account-deleted/)
  })

  test('asks the user to sign in again when the sign-in is too old', async ({
    page,
    request
  }) => {
    await mockDeletionRoute(page, deletable, {
      status: 403,
      body: {
        code: 'RECENT_SIGN_IN_REQUIRED',
        message: 'Sign in again to delete your account'
      }
    })
    const dialog = await openDeleteDialog(page, request)

    await typeEmail(page, CLOUD_SELF_EMAIL)
    await dialog.getByRole('button', { name: 'Delete account' }).click()

    await expect(page.getByText('Re-authentication Required')).toBeVisible()
    await expect(page).not.toHaveURL(/account-deleted/)
  })
})
