import { comfyExpect as expect } from '@e2e/fixtures/ComfyPage'
import { readPersistedDraftPayloads } from '@e2e/fixtures/utils/draftStorage'
import { workflowDraftSignOutTest as test } from '@e2e/fixtures/workflowDraftSignOutFixture'

test.describe(
  'Workflow recovery cleanup on sign-out',
  { tag: ['@cloud'] },
  () => {
    test.use({ initialSettings: { 'Comfy.Workflow.Persist': false } })

    test('removes private drafts even when their timestamps are ahead of the browser clock', async ({
      comfyPage,
      draftSignOut,
    }) => {
      const { page } = comfyPage

      await test.step('prepare a draft written before the browser clock moved backwards', async () => {
        await draftSignOut.seedPrivateDraft(Date.now() + 24 * 60 * 60 * 1000)
        expect(await draftSignOut.readStoredDrafts()).toHaveLength(1)
      })

      await test.step('sign out through the account menu', async () => {
        await comfyPage.currentUserPopover.open()
        await page.getByTestId('logout-menu-item').click()
        await expect(page).toHaveURL(/\/cloud\/login/)
      })

      await test.step('leave no private workflow content for the next browser user', async () => {
        expect(await draftSignOut.readStoredDrafts()).toEqual([])
      })
    })

    test('removes stored workflow content when signing out during hydration', async ({
      comfyPage,
      draftSignOut,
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

    test('keeps a lower-timestamp peer edit committed after sign-out cleanup starts', async ({
      comfyPage,
      draftSignOut,
    }) => {
      const { page } = comfyPage

      await test.step('hold hydration with private drafts already in browser storage', async () => {
        await draftSignOut.seedPrivateDraft(Date.now() + 24 * 60 * 60 * 1000)
        await draftSignOut.holdDraftStorage({ writeAfterClear: true })
        await page.reload()
        await comfyPage.waitForAppReady()
      })

      await test.step('sign out while the peer commits a genuinely new edit', async () => {
        await comfyPage.currentUserPopover.open()
        await page.getByTestId('logout-menu-item').click()
        await expect(page).toHaveURL(/\/cloud\/login/)
      })

      await test.step('retain only the post-cleanup peer edit', async () => {
        const remainingDrafts = await draftSignOut.readStoredDrafts()
        expect(remainingDrafts.map(({ id }) => id)).toEqual([
          'test-user-e2e:personal:new-peer-draft',
        ])
        expect(remainingDrafts[0].payload).toMatchObject({
          data: '{"revision":"new peer edit"}',
          updatedAt: 1,
        })
      })
    })

    for (const failure of ['transaction abort', 'storage denied'] as const) {
      test(`keeps the cleanup warning and offers sign-in after ${failure}`, async ({
        comfyPage,
        draftSignOut,
      }) => {
        const { page } = comfyPage
        const originalUrl = page.url()

        await test.step('prepare private browser drafts and refuse cleanup', async () => {
          await draftSignOut.seedPrivateDraft()
          if (failure === 'storage denied') {
            await draftSignOut.denyDraftStorage()
            await comfyPage.waitForAppReady()
          } else {
            await draftSignOut.armCleanupTransactionAbort()
          }
          await page.clock.install()
        })

        await test.step('sign out through the account menu', async () => {
          await comfyPage.currentUserPopover.open()
          await page.getByTestId('logout-menu-item').click()
          if (failure === 'transaction abort')
            await draftSignOut.waitForCleanupTransactionAbort()
        })

        await test.step('warn about retained drafts without a successful logout redirect', async () => {
          await expect(comfyPage.toast.toastWarnings).toContainText(
            "You are signed out, but this browser could not delete your local workflow drafts. Clear this site's data before sharing this browser.",
          )
          await expect(comfyPage.toast.toastSuccesses).toHaveCount(0)
          await expect(page).toHaveURL(originalUrl)
          const remainingDrafts = await draftSignOut.readStoredDrafts()
          expect(remainingDrafts).toEqual(
            expect.arrayContaining([
              {
                id: 'test-user-e2e:personal:private-sign-out-draft',
                payload: {
                  data: expect.stringContaining(
                    'Private workflow prompt left behind after sign-out.',
                  ),
                  updatedAt: expect.any(Number),
                },
              },
            ]),
          )
        })

        await test.step('continue to sign-in after reading the cleanup warning', async () => {
          await page.clock.fastForward(11000)
          await expect(comfyPage.toast.toastWarnings).toContainText(
            "Clear this site's data before sharing this browser.",
          )
          await expect(
            comfyPage.toast.toastWarnings.getByTestId('toast-close'),
          ).toHaveCount(0)
          await page.keyboard.press('Escape')
          await expect(
            comfyPage.toast.toastWarnings.filter({
              hasText:
                "You are signed out, but this browser could not delete your local workflow drafts. Clear this site's data before sharing this browser.",
            }),
          ).toBeVisible()
          await page
            .getByRole('button', { name: 'Continue to sign in' })
            .click()
          await expect(page).toHaveURL(/\/cloud\/login/)
        })
      })
    }
  },
)
