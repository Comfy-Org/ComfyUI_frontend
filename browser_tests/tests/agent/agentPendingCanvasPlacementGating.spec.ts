import { agentPendingPlacementTest as test } from '@e2e/fixtures/agentPendingPlacementFixture'
import { agentStorageScope } from '@e2e/fixtures/utils/agentStorageScope'
import { expect } from '@playwright/test'

import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'

test.describe(
  'Pending canvas placement: which panel gestures place the node',
  {
    tag: ['@cloud', '@agent', '@canvas', '@node', '@vue-nodes'],
    annotation: {
      type: 'source',
      description: 'https://github.com/Comfy-Org/ComfyUI_frontend/pull/25243',
    },
  },
  () => {
    test.use({
      initialSettings: { 'Comfy.NodeSearchBoxImpl.FollowCursor': true },
      objectInfo: 'server',
    })

    for (const button of ['right', 'middle'] as const) {
      test(`a ${button} press in the panel leaves the node pending; a primary click places it`, async ({
        agentPanel,
        comfyPage,
        pendingPlacement,
      }) => {
        await comfyPage.workflow.newBlankWorkflow()
        await comfyPage.newTabStart.dismiss()
        await agentPanel.open()
        const node = await pendingPlacement.startPendingKSampler()

        await pendingPlacement.pressComposer(button)
        await expect(agentPanel.composer).toBeFocused()
        await pendingPlacement.expectPending(node)

        await pendingPlacement.pressComposer('left')
        await expect(agentPanel.composer).toBeFocused()
        await pendingPlacement.expectPlaced(node)
      })
    }

    test('an allowed send places the node before the draft is sent', async ({
      agentPanel,
      comfyPage,
      pendingPlacement,
      postedMessages,
    }) => {
      await comfyPage.workflow.newBlankWorkflow()
      await comfyPage.newTabStart.dismiss()
      await agentPanel.open()
      const node = await pendingPlacement.startPendingKSampler()

      await pendingPlacement.pressComposer('right')
      await expect(agentPanel.composer).toBeFocused()
      await expect(node).toHaveAttribute('data-ghost')

      const prompt = 'What does this node do?'
      await comfyPage.page.keyboard.type(prompt)
      await comfyPage.page.keyboard.press('Enter')
      await expect(agentPanel.userMessageBubbles).toContainText(prompt)

      await expect.poll(() => postedMessages.length).toBe(1)
      pendingPlacement.expectDraftCarriesPlacedKSampler(postedMessages[0])
      await pendingPlacement.expectPlaced(node)
    })
  },
)

test.describe(
  'Pending canvas placement: a send that does not go out',
  {
    tag: ['@cloud', '@agent', '@canvas', '@node', '@vue-nodes'],
    annotation: {
      type: 'source',
      description: 'https://github.com/Comfy-Org/ComfyUI_frontend/pull/25243',
    },
  },
  () => {
    test.use({
      agentConsentAccepted: false,
      initialSettings: { 'Comfy.NodeSearchBoxImpl.FollowCursor': true },
      initialLocalStorage: {
        'Comfy.AgentConsent.IntroductionResponded.test-user-e2e.ws-personal':
          'true',
        [StorageKeys.agentOnboarded(agentStorageScope())]: 'true',
      },
      objectInfo: 'server',
    })

    test('a send held at the consent card leaves the node pending until the card closes', async ({
      agentPanel,
      comfyPage,
      pendingPlacement,
      postedMessages,
    }) => {
      await comfyPage.workflow.newBlankWorkflow()
      await comfyPage.newTabStart.dismiss()
      await expect(agentPanel.root).toBeVisible()
      const node = await pendingPlacement.startPendingKSampler()

      await pendingPlacement.pressComposer('right')
      await expect(agentPanel.composer).toBeFocused()
      await comfyPage.page.keyboard.type('Build a product photo workflow')
      await comfyPage.page.keyboard.press('Enter')

      await expect(agentPanel.consentDialog).toBeVisible()
      await expect(agentPanel.userMessageBubbles).toHaveText([
        'Build a product photo workflow',
      ])
      await expect(node).toHaveAttribute('data-ghost')
      expect(postedMessages).toHaveLength(0)

      await agentPanel.consentRejectButton.click()
      await expect(agentPanel.consentDialog).toHaveCount(0)
      await expect(agentPanel.userMessageBubbles).toHaveCount(0)
      await pendingPlacement.expectPlaced(node)
      expect(postedMessages).toHaveLength(0)
    })
  },
)
