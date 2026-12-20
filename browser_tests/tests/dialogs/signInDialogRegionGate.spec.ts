import { expect } from '@playwright/test'

import { SignInDialog } from '@e2e/fixtures/components/SignInDialog'
import { localSignedOutFixture as test } from '@e2e/fixtures/localSignedOutFixture'

test.describe('Sign In dialog — region gate', () => {
  test('replaces the sign-up form with the region notice inside China', async ({
    comfyPage,
  }) => {
    const page = comfyPage.page
    await page.route('https://cloud.comfy.org/cdn-cgi/trace', (route) =>
      route.fulfill({ contentType: 'text/plain', body: 'loc=CN\n' }),
    )

    const dialog = new SignInDialog(page)
    await dialog.open()
    await dialog.signUpLink.click()

    await expect(
      page.getByText(
        'In accordance with local regulatory requirements, our services are temporarily unavailable to users located in China.',
      ),
    ).toBeVisible()
    await expect(dialog.signUpEmailInput).toBeHidden()
    await expect(
      page.getByRole('button', { name: 'Sign up with Google' }),
    ).toBeVisible()
  })
})
