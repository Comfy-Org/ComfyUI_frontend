import { comfyExpect as expect } from '@e2e/fixtures/ComfyPage'
import { workflowDraftSignOutTest as test } from '@e2e/fixtures/workflowDraftSignOutFixture'
import { readPersistedDraftPayloads } from '@e2e/fixtures/utils/draftStorage'

test.describe(
  'Workflow recovery cleanup on sign-out',
  { tag: ['@cloud'] },
  () => {
    test.use({ initialSettings: { 'Comfy.Workflow.Persist': false } })

    test('removes stored workflow content when signing out during hydration', async ({
      comfyPage,
      draftSignOut
    }) => {
      const { page } = comfyPage

      await test.step('reload with existing drafts and busy browser storage', async () => {
        await draftSignOut.holdDraftStorage()
        await page.reload()
        await comfyPage.waitForAppReady()
      })

      await test.step('sign out through the account menu', async () => {
        await comfyPage.currentUserPopover.open()
        await page.getByTestId('logout-menu-item').click()
        await expect(page).toHaveURL(/\/cloud\/login/)
      })

      await test.step('sign-out removed the stored workflow content', async () => {
        const remainingDrafts = await readPersistedDraftPayloads(page)
        expect(remainingDrafts.map(({ id }) => id)).toEqual([])
      })
    })
  }
)
