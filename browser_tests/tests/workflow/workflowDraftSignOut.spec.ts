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

    test('warns when a native cleanup transaction aborts and leaves private content stored', async ({
      comfyPage,
      draftSignOut
    }) => {
      const { page } = comfyPage
      const originalUrl = page.url()

      await test.step('prepare private browser drafts and arm a cleanup transaction abort', async () => {
        await draftSignOut.seedPrivateDraft()
        await draftSignOut.armCleanupTransactionAbort()
      })

      await test.step('sign out through the account menu', async () => {
        await comfyPage.currentUserPopover.open()
        await page.getByTestId('logout-menu-item').click()
        await draftSignOut.waitForCleanupTransactionAbort()
      })

      await test.step('warn about retained drafts without a successful logout redirect', async () => {
        await expect(comfyPage.toast.toastWarnings).toContainText(
          "You are signed out, but this browser could not delete your local workflow drafts. Clear this site's data before sharing this browser."
        )
        await expect(comfyPage.toast.toastSuccesses).toHaveCount(0)
        await expect(page).toHaveURL(originalUrl)
        const remainingDrafts = await readPersistedDraftPayloads(page)
        expect(remainingDrafts).toEqual(
          expect.arrayContaining([
            {
              id: 'test-user-e2e:personal:private-sign-out-draft',
              payload: {
                data: expect.stringContaining(
                  'Private workflow prompt left behind after sign-out.'
                ),
                updatedAt: expect.any(Number)
              }
            }
          ])
        )
      })
    })
  }
)
