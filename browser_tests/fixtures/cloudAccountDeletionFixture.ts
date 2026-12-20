import type { Page } from '@playwright/test'

import { mockCloudComfyPageFixture } from '@e2e/fixtures/ComfyPage'
import { waitForCloudApp } from '@e2e/fixtures/cloudAppFixture'
import { DeleteAccountDialog } from '@e2e/fixtures/components/DeleteAccountDialog'
import { DELETION_ACCEPTED } from '@e2e/fixtures/data/accountDeletion'
import { bootCloud, mockCloudBoot } from '@e2e/fixtures/utils/cloudBootMocks'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'

const APP_URL = process.env.PLAYWRIGHT_TEST_URL || 'http://localhost:8188'

interface DeletionAnswer {
  status: number
  body: unknown
}

class AccountDeletionHelper {
  readonly dialog: DeleteAccountDialog
  readonly posts: unknown[] = []

  constructor(private readonly page: Page) {
    this.dialog = new DeleteAccountDialog(page)
  }

  async mockDeletion(
    eligibility: unknown,
    answer: DeletionAnswer = DELETION_ACCEPTED,
  ) {
    await this.page.route('**/api/user/deletion', async (route) => {
      const request = route.request()
      if (request.method() === 'GET')
        return route.fulfill(jsonRoute(eligibility))
      this.posts.push(request.postDataJSON())
      return route.fulfill({
        status: answer.status,
        contentType: 'application/json',
        body: JSON.stringify(answer.body),
      })
    })
  }

  async serveAccountDeletedPage() {
    const appShell = await this.page.request
      .get(APP_URL)
      .then((response) => response.text())
      .then((html) => html.replace('<head>', '<head><base href="/">'))
    await this.page.route('**/cloud/account-deleted*', (route) =>
      route.request().resourceType() === 'document'
        ? route.fulfill({ contentType: 'text/html', body: appShell })
        : route.fallback(),
    )
  }

  async boot() {
    await this.page.goto(APP_URL)
    await waitForCloudApp(this.page)
  }
}

export const test = mockCloudComfyPageFixture.extend<{
  accountDeletion: AccountDeletionHelper
}>({
  accountDeletion: async ({ page }, use) => {
    await mockCloudBoot(page, {
      features: {},
      settings: { 'Comfy.TutorialCompleted': true },
    })
    await bootCloud(page)
    await use(new AccountDeletionHelper(page))
  },
})
