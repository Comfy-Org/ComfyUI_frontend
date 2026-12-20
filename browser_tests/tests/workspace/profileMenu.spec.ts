import { expect } from '@playwright/test'

import { PERSONAL_WORKSPACE_NAME } from '@e2e/fixtures/data/workspaceSwitcher'
import { hostSessionPartnerNodeTest as test } from '@e2e/fixtures/hostSessionPartnerNodeFixture'

test.describe('Profile menu', { tag: '@auth' }, () => {
  const longName = 'AlexandriaMontgomeryWellingtonFitzgeraldHarringtonThompson'

  test.use({ billingNewUx: false, hostAccountName: longName })

  test('keeps a long account name inside the menu and exposes the full name on hover', async ({
    comfyPage,
  }) => {
    const { currentUserPopover } = comfyPage
    await currentUserPopover.open()
    await expect(currentUserPopover.root).toContainText(PERSONAL_WORKSPACE_NAME)
    await currentUserPopover.expectTruncatedName(longName)
  })
})
