import { zAgentPostMessageRequest } from '@comfyorg/ingest-types/zod'
import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'
import { z } from 'zod'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import type { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { agentTest as test } from '@e2e/tests/agent/agentPanelMocks'

const zDraftContent = z.object({
  nodes: z.array(
    z.object({
      type: z.string(),
      flags: z.object({ ghost: z.boolean().optional() }).optional()
    })
  )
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

async function nodePosition(node: Locator): Promise<{ x: number; y: number }> {
  const box = await node.boundingBox()
  expect(box).not.toBeNull()
  return { x: box!.x, y: box!.y }
}

async function expectPending(comfyPage: ComfyPage, node: Locator) {
  await expect(node).toHaveAttribute('data-ghost')
  const { mouse } = comfyPage.page
  await mouse.move(GHOST_AT.x, GHOST_AT.y)
  await comfyPage.nextFrame()
  const before = await nodePosition(node)
  const cursorDelta = { x: 120, y: 80 }
  await mouse.move(GHOST_AT.x + cursorDelta.x, GHOST_AT.y + cursorDelta.y)
  await expect
    .poll(async () => {
      const after = await nodePosition(node)
      return (
        Math.abs(after.x - before.x - cursorDelta.x) <= 1 &&
        Math.abs(after.y - before.y - cursorDelta.y) <= 1
      )
    })
    .toBe(true)
  await expect(node).toHaveAttribute('data-ghost')
}

async function expectPlaced(comfyPage: ComfyPage, node: Locator) {
  await expect(node).toBeVisible()
  await expect(node).not.toHaveAttribute('data-ghost')
  const placed = await nodePosition(node)
  await comfyPage.page.mouse.move(GHOST_AT.x + 200, GHOST_AT.y + 150)
  for (let frame = 0; frame < 10; frame++) {
    await comfyPage.nextFrame()
    expect(await nodePosition(node)).toEqual(placed)
  }
}

test.describe(
  'Pending canvas placement: which panel gestures place the node',
  {
    tag: ['@cloud', '@agent', '@canvas', '@node', '@vue-nodes'],
    annotation: {
      type: 'source',
      description: 'https://github.com/Comfy-Org/ComfyUI_frontend/pull/25243'
    }
  },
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
        await expect(agentPanel.composer).toBeFocused()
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
      const sent = draft.nodes.filter(({ type }) => type === 'KSampler')
      expect(sent).toHaveLength(1)
      expect(sent[0].flags?.ghost).toBeUndefined()
      await expectPlaced(comfyPage, node)
    })
  }
)

test.describe(
  'Pending canvas placement: a send that does not go out',
  {
    tag: ['@cloud', '@agent', '@canvas', '@node', '@vue-nodes'],
    annotation: {
      type: 'source',
      description: 'https://github.com/Comfy-Org/ComfyUI_frontend/pull/25243'
    }
  },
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
      await expectPlaced(comfyPage, node)
      expect(postedMessages).toHaveLength(0)
    })
  }
)
