import { zAgentPostMessageRequest } from '@comfyorg/ingest-types/zod'
import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'
import { z } from 'zod'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import type { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { agentTest as test } from '@e2e/tests/agent/agentPanelMocks'

/**
 * Which panel gestures place a node that is still following the cursor.
 *
 * Source: https://github.com/Comfy-Org/ComfyUI_frontend/pull/25243 and its
 * review thread asking for black-box coverage of the same three behaviours
 * the unit tests pin: a right or middle press in the panel does not place the
 * node (on the canvas that gesture cancels it), a primary click does, and a
 * send places it only once the send is allowed to go out.
 *
 * The composer is reached with a right-click throughout so the send cases
 * start with the node still pending.
 */

const zDraftContent = z.object({
  nodes: z.array(z.object({ type: z.string() }))
})

const GHOST_AT = { x: 300, y: 300 }

async function startPendingKSampler(comfyPage: ComfyPage): Promise<Locator> {
  const { searchBoxV2 } = comfyPage
  await searchBoxV2.openByDoubleClickCanvas(GHOST_AT)
  await searchBoxV2.input.fill('KSampler')
  await expect(searchBoxV2.results.first()).toContainText('KSampler')
  await searchBoxV2.input.press('Enter')
  await expect(searchBoxV2.dialog).toBeHidden()
  await expect(comfyPage.page.getByTestId('dialog-overlay')).toHaveCount(0)

  const ghost = comfyPage.page.locator('[data-node-id][data-ghost]')
  await expect(ghost).toBeVisible()
  await expect(ghost).toHaveAttribute('data-node-id', /.+/)
  const nodeId = await ghost.getAttribute('data-node-id')
  return comfyPage.vueNodes.getNodeLocator(nodeId!)
}

async function pressComposer(
  comfyPage: ComfyPage,
  agentPanel: AgentPanel,
  button: 'left' | 'right' | 'middle'
): Promise<void> {
  const box = await agentPanel.composer.boundingBox()
  expect(box).not.toBeNull()
  const { mouse } = comfyPage.page
  await mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2)
  await mouse.down({ button })
  await mouse.up({ button })
}

/** Pending means the canvas still marks it as a ghost and it follows the cursor. */
async function expectPending(comfyPage: ComfyPage, node: Locator) {
  await expect(node).toHaveAttribute('data-ghost')
  const before = await node.boundingBox()
  await comfyPage.page.mouse.move(GHOST_AT.x + 120, GHOST_AT.y + 80)
  await comfyPage.nextFrame()
  await expect.poll(() => node.boundingBox()).not.toEqual(before)
  await expect(node).toHaveAttribute('data-ghost')
}

/** Placed means no ghost marker and the node stays put when the cursor moves. */
async function expectPlaced(comfyPage: ComfyPage, node: Locator) {
  await expect(node).toBeVisible()
  await expect(node).not.toHaveAttribute('data-ghost')
  const placed = await node.boundingBox()
  await comfyPage.page.mouse.move(GHOST_AT.x + 200, GHOST_AT.y + 150)
  await comfyPage.nextFrame()
  expect(await node.boundingBox()).toEqual(placed)
}

test.describe(
  'Pending canvas placement: which panel gestures place the node',
  { tag: ['@cloud', '@agent', '@canvas', '@node', '@vue-nodes'] },
  () => {
    test.use({
      initialSettings: { 'Comfy.NodeSearchBoxImpl.FollowCursor': true },
      objectInfo: 'server'
    })

    for (const button of ['right', 'middle'] as const) {
      test(`a ${button} press in the panel leaves the node pending; a primary click places it`, async ({
        agentPanel,
        comfyPage
      }) => {
        await comfyPage.workflow.newBlankWorkflow()
        await agentPanel.open()
        const node = await startPendingKSampler(comfyPage)

        await pressComposer(comfyPage, agentPanel, button)
        await expectPending(comfyPage, node)

        await pressComposer(comfyPage, agentPanel, 'left')
        await expect(agentPanel.composer).toBeFocused()
        await expectPlaced(comfyPage, node)
      })
    }

    test('an allowed send places the node before the draft is sent', async ({
      agentPanel,
      comfyPage,
      postedMessages
    }) => {
      await comfyPage.workflow.newBlankWorkflow()
      await agentPanel.open()
      const node = await startPendingKSampler(comfyPage)

      await pressComposer(comfyPage, agentPanel, 'right')
      await expect(agentPanel.composer).toBeFocused()
      await expect(node).toHaveAttribute('data-ghost')

      const prompt = 'What does this node do?'
      await comfyPage.page.keyboard.type(prompt)
      await comfyPage.page.keyboard.press('Enter')
      await expect(agentPanel.userMessageBubbles).toContainText(prompt)

      await expect.poll(() => postedMessages.length).toBe(1)
      const posted = zAgentPostMessageRequest.parse(
        JSON.parse(postedMessages[0])
      )
      const draft = zDraftContent.parse(posted.draft?.content)
      expect(draft.nodes.map(({ type }) => type)).toContain('KSampler')
      await expectPlaced(comfyPage, node)
    })
  }
)

test.describe(
  'Pending canvas placement: a send that does not go out',
  { tag: ['@cloud', '@agent', '@canvas', '@node', '@vue-nodes'] },
  () => {
    test.use({
      agentConsentAccepted: false,
      initialSettings: { 'Comfy.NodeSearchBoxImpl.FollowCursor': true },
      initialLocalStorage: {
        'Comfy.AgentConsent.IntroductionResponded.test-user-e2e.ws-personal':
          'true',
        'Comfy.AgentPanel.onboarded.test-user-e2e.ws-personal': 'true'
      },
      objectInfo: 'server'
    })

    // The card holds the send at the consent gate, before the send is allowed
    // to go out, so the node must still be pending while it is open. Closing
    // the card returns focus to the composer, and focus entering the panel
    // places the node (pinned in agentPendingCanvasPlacement.spec.ts), so the
    // node is kept and nothing is sent.
    test('a send held at the consent card leaves the node pending until the card closes', async ({
      agentPanel,
      comfyPage,
      postedMessages
    }) => {
      await comfyPage.workflow.newBlankWorkflow()
      await expect(agentPanel.root).toBeVisible()
      const node = await startPendingKSampler(comfyPage)

      await pressComposer(comfyPage, agentPanel, 'right')
      await expect(agentPanel.composer).toBeFocused()
      await comfyPage.page.keyboard.type('Build a product photo workflow')
      await comfyPage.page.keyboard.press('Enter')

      const dialog = comfyPage.page.getByRole('dialog', {
        name: enMessages.agent.consent.title
      })
      await expect(dialog).toBeVisible()
      await expect(agentPanel.userMessageBubbles).toHaveText([
        'Build a product photo workflow'
      ])
      await expect(node).toHaveAttribute('data-ghost')
      expect(postedMessages).toHaveLength(0)

      await dialog
        .getByRole('button', { name: enMessages.agent.consent.reject })
        .click()
      await expect(dialog).toHaveCount(0)
      await expect(agentPanel.userMessageBubbles).toHaveCount(0)
      expect(postedMessages).toHaveLength(0)
      await expectPlaced(comfyPage, node)
    })
  }
)
