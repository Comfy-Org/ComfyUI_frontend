import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import { sameNamedWorkflowTest as test } from '@e2e/fixtures/agentSameNamedWorkflowFixture'

const PROMPT = 'Describe this workflow'

test.describe(
  'Same-named Cloud workflows when a later listing page fails',
  { tag: ['@cloud', '@agent'] },
  () => {
    test('does not show or send to the same-named workflow from the first page', async ({
      sameNamed,
    }) => {
      const { panel } = sameNamed

      await expect(sameNamed.chatOpenFailure()).toBeVisible()
      await expect(panel.root.getByText(sameNamed.otherRequest)).toHaveCount(0)

      await panel.sendMessage(PROMPT)

      await expect
        .poll(
          async () =>
            sameNamed.postedWorkflowIds.length > 0 ||
            (await panel.pendingSendError.isVisible()),
        )
        .toBe(true)
      expect(sameNamed.postedWorkflowIds).toEqual([])
      await expect(panel.pendingSendError).toContainText(
        enMessages.agent.ambiguousWorkflowTarget,
      )
      expect(sameNamed.nameLookups).toEqual([sameNamed.name])
      await expect(sameNamed.activeTab()).toBeVisible()
    })

    test('opening the first-page workflow by its id does not take over the open tab', async ({
      sameNamed,
    }) => {
      const { panel, topbar } = sameNamed
      await topbar.newWorkflowButton.click()
      await expect(sameNamed.activeTab()).toHaveCount(0)
      await panel.openChatFromHistory(sameNamed.otherChat)
      await expect(panel.userMessageBubbles).toContainText(
        sameNamed.otherRequest,
      )

      await sameNamed.otherWorkflowChip().click()

      await expect(
        topbar.page
          .getByTestId('toast')
          .getByText(enMessages.agent.targetNavigationUnavailable),
      ).toBeVisible()
      await expect(sameNamed.activeTab()).toHaveCount(0)

      await topbar.getWorkflowTab(sameNamed.name).click()
      await expect(sameNamed.activeTab()).toBeVisible()
      await expect(sameNamed.chatOpenFailure()).toBeVisible()
      await expect(panel.root.getByText(sameNamed.otherRequest)).toHaveCount(0)
    })
  },
)

test.describe(
  'A Cloud workflow named only once',
  { tag: ['@cloud', '@agent'] },
  () => {
    test.use({ sameNamedLibrary: 'one named' })

    test('sends to the tab workflow found by a complete listing', async ({
      sameNamed,
    }) => {
      await sameNamed.panel.sendMessage(PROMPT)

      await expect
        .poll(() => sameNamed.postedWorkflowIds)
        .toEqual([sameNamed.tabWorkflowId])
    })

    test('keeps sending to the confirmed workflow when a later page then fails', async ({
      sameNamed,
    }) => {
      sameNamed.secondPageFails = true
      const failedWalk = sameNamed.secondPageRead()

      await sameNamed.panel.sendMessage(PROMPT)
      expect((await failedWalk).status()).toBe(503)

      await expect
        .poll(() => sameNamed.postedWorkflowIds)
        .toEqual([sameNamed.tabWorkflowId])
      await expect(sameNamed.panel.pendingSendError).toHaveCount(0)
    })
  },
)

test.describe(
  'A Cloud workflow named only once past a listing that stops short',
  { tag: ['@cloud', '@agent'] },
  () => {
    test.use({ sameNamedLibrary: 'one named past a short listing' })

    test('sends to the only workflow found by its name', async ({
      sameNamed,
    }) => {
      await sameNamed.panel.sendMessage(PROMPT)

      await expect
        .poll(() => sameNamed.postedWorkflowIds)
        .toEqual([sameNamed.tabWorkflowId])
      expect(sameNamed.nameLookups).toEqual([sameNamed.name])
      await expect(sameNamed.panel.pendingSendError).toHaveCount(0)
    })

    test('refuses the send when the name lookup fails', async ({
      sameNamed,
    }) => {
      sameNamed.nameLookupFails = true
      const { panel } = sameNamed

      await panel.sendMessage(PROMPT)

      await expect(panel.pendingSendError).toContainText(
        enMessages.agent.ambiguousWorkflowTarget,
      )
      expect(sameNamed.postedWorkflowIds).toEqual([])
      expect(new Set(sameNamed.nameLookups)).toEqual(new Set([sameNamed.name]))
    })
  },
)
