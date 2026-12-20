import { expect } from '@playwright/test'
import type { ApplyOutcome } from '@comfyorg/comfy-multi-player'

import { agentConversationTest as test } from '@e2e/fixtures/agentConversationFixture'
import type { AgentConversationHarness } from '@e2e/fixtures/agentConversationFixture'

const CASE = 'agent-rec-text-only-answer'
const PROMPT_NODE_ID = '6'
const PROMPT_WIDGET = 'text'
const BARRIER_NODE_ID = '9'
const BARRIER_WIDGET = 'filename_prefix'
const ADD_POSITION: [number, number] = [400, 400]

interface AddCase {
  name: string
  add: (agentConversation: AgentConversationHarness) => Promise<string>
}

const CATALOGUED: AddCase = {
  name: 'a node from the pinned catalog',
  add: (agentConversation) =>
    agentConversation.addNodeOfType('KSampler', ADD_POSITION),
}
const FRONTEND_ONLY: AddCase = {
  name: 'a frontend-only node (the footing Get/Set nodes stand on)',
  add: (agentConversation) =>
    agentConversation.addNodeOfType('Note', ADD_POSITION),
}
const FRONTEND_ONLY_VIA_SEARCH: AddCase = {
  name: 'a frontend-only node added through the node search box',
  add: (agentConversation) =>
    agentConversation.addNoteThroughSearchBox({
      x: ADD_POSITION[0],
      y: ADD_POSITION[1],
    }),
}
const BLUEPRINT_PROMOTED: AddCase = {
  name: 'a subgraph blueprint with a promoted widget',
  add: (agentConversation) =>
    agentConversation.addBlueprint(true, ADD_POSITION),
}
const BLUEPRINT_PLAIN: AddCase = {
  name: 'a subgraph blueprint without promoted widgets',
  add: (agentConversation) =>
    agentConversation.addBlueprint(false, ADD_POSITION),
}

function expectApplied(outcomes: ApplyOutcome[], adds: number): void {
  expect(
    outcomes.filter((outcome) => outcome.outcome === 'rejected'),
    'the host rejected none of the ops it was handed',
  ).toEqual([])
  expect(
    outcomes.filter((outcome) => outcome.outcome === 'applied').length,
    'at least one applied op per add; a blueprint paste may mint more, and no-op outcomes are fine',
  ).toBeGreaterThanOrEqual(adds)
}

test.describe(
  'Human-added node across a workflow tab switch with Agent bound',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  () => {
    test.use({ conversationCase: CASE, humanOpsHost: 'apply' })

    test.describe('while an earlier human edit is in flight', () => {
      test.use({ humanOpsHost: 'hold' })

      test('keeps a queued node visible across the tab switch and eventually delivers it', async ({
        agentConversation,
      }, testInfo) => {
        test.setTimeout(90_000)

        await agentConversation.runTurns()
        await agentConversation.installTabSwitchObserver()

        const prompt = agentConversation.vueNodes
          .getNodeLocator(PROMPT_NODE_ID)
          .getByLabel(PROMPT_WIDGET, { exact: true })
        await prompt.press('End')
        await prompt.press('!')
        await expect.poll(() => agentConversation.heldHumanOpCount()).toBe(1)

        const nodeId = await agentConversation.addNoteThroughSearchBox({
          x: ADD_POSITION[0],
          y: ADD_POSITION[1],
        })
        await expect(
          agentConversation.vueNodes.getNodeLocator(nodeId),
        ).toBeVisible()
        expect(agentConversation.heldHumanOpCount()).toBe(1)
        expect(
          agentConversation
            .clientDocFrames()
            .filter((frame) => frame.type === 'doc_ops'),
        ).toHaveLength(1)

        await agentConversation.switchAwayAndBack(
          BARRIER_NODE_ID,
          BARRIER_WIDGET,
        )

        const afterReturn = await agentConversation.attachEvidence(
          testInfo,
          'after-return-before-ack',
        )
        await expect(
          agentConversation.vueNodes.getNodeLocator(nodeId),
        ).toBeVisible()
        expect(afterReturn.live).toContain(nodeId)
        expect(afterReturn.serialized).toContain(nodeId)
        expect(agentConversation.hostNodeIds()).not.toContain(nodeId)

        expect(agentConversation.releaseHeldHumanOps()).toBe(1)
        await expect.poll(() => agentConversation.heldHumanOpCount()).toBe(1)
        expect(
          agentConversation
            .clientDocFrames()
            .filter((frame) => frame.type === 'doc_ops'),
        ).toHaveLength(2)
        expect(agentConversation.releaseHeldHumanOps()).toBe(1)
        await agentConversation.waitForPendingFrames(
          PROMPT_NODE_ID,
          PROMPT_WIDGET,
          'queued node echo landed',
        )

        await expect(
          agentConversation.vueNodes.getNodeLocator(nodeId),
        ).toBeVisible()
        expect(agentConversation.hostNodeIds()).toContain(nodeId)
        const afterDelivery = await agentConversation.readNodeLens()
        expect(afterDelivery.live).toContain(nodeId)
        expect(afterDelivery.serialized).toContain(nodeId)
      })

      test('keeps a queued node visible when the tab-return subscription is refused', async ({
        agentConversation,
      }) => {
        test.setTimeout(90_000)

        await agentConversation.runTurns()

        const prompt = agentConversation.vueNodes
          .getNodeLocator(PROMPT_NODE_ID)
          .getByLabel(PROMPT_WIDGET, { exact: true })
        await prompt.press('End')
        await prompt.press('!')
        await expect.poll(() => agentConversation.heldHumanOpCount()).toBe(1)

        const nodeId = await agentConversation.addNoteThroughSearchBox({
          x: ADD_POSITION[0],
          y: ADD_POSITION[1],
        })
        const node = agentConversation.vueNodes.getNodeLocator(nodeId)
        await expect(node).toBeVisible()

        agentConversation.refuseHostSubscribes('unsupported')
        const tabs = agentConversation.topbar.tabs
        await agentConversation.topbar.newWorkflowButton.click()
        await expect(tabs).toHaveCount(2)
        await agentConversation.returnToRecordedWorkflowAfterRefusedSubscribe()

        await expect(
          agentConversation.topbar
            .getTab(0)
            .and(agentConversation.topbar.getActiveTab()),
        ).toBeVisible()
        await expect(node).toBeVisible()
      })
    })

    for (const { name, add } of [
      CATALOGUED,
      BLUEPRINT_PLAIN,
      FRONTEND_ONLY,
      BLUEPRINT_PROMOTED,
      FRONTEND_ONLY_VIA_SEARCH,
    ]) {
      test(`keeps ${name} after switching to another tab and back`, async ({
        agentConversation,
      }, testInfo) => {
        test.setTimeout(90_000)

        await test.step('replay the recorded turn', async () => {
          await agentConversation.runTurns()
          await agentConversation.installTabSwitchObserver()
        })

        const nodeId =
          await test.step('add the node and wait for the host to judge it', async () => {
            const addedNodeId = await add(agentConversation)
            const node = agentConversation.vueNodes.getNodeLocator(addedNodeId)
            await expect(node).toBeVisible()
            const outcomes = await agentConversation.waitForHumanOps(1)
            expectApplied(outcomes, 1)
            return addedNodeId
          })

        const before = await test.step('capture before-switch evidence', () =>
          agentConversation.attachEvidence(testInfo, 'before-switch'))

        expect(before.live).toContain(nodeId)
        expect(before.serialized).toContain(nodeId)

        await test.step('switch to another tab and back', () =>
          agentConversation.switchAwayAndBack(PROMPT_NODE_ID, PROMPT_WIDGET))

        await test.step('capture after-return evidence and check the node survived the reconcile', async () => {
          const after = await agentConversation.attachEvidence(
            testInfo,
            'after-return',
          )
          expect(after.activeState).toContain(nodeId)
          expect(after.observer?.afterLoad.at(-1)).toContain(nodeId)
          await expect(
            agentConversation.vueNodes.getNodeLocator(nodeId),
          ).toBeVisible()
          expect(after.observer?.removed).not.toContain(nodeId)
          expect(after.live).toContain(nodeId)
          expect(after.serialized).toContain(nodeId)
        })
      })
    }

    test('keeps a frontend-only node when two catalogued nodes are added after it', async ({
      agentConversation,
    }, testInfo) => {
      test.setTimeout(90_000)

      await test.step('replay the recorded turn', async () => {
        await agentConversation.runTurns()
        await agentConversation.installTabSwitchObserver()
      })

      const { noteId, samplerId, encoderId, outcomes } =
        await test.step('add the frontend-only node, then two catalogued nodes', async () => {
          const noteId = await agentConversation.addNodeOfType(
            'Note',
            ADD_POSITION,
          )
          const note = agentConversation.vueNodes.getNodeLocator(noteId)
          await expect(note).toBeVisible()
          await agentConversation.waitForHumanOps(1)

          const samplerId = await agentConversation.addNodeOfType(
            'KSampler',
            ADD_POSITION,
          )
          await agentConversation.waitForHumanOps(2)
          const encoderId = await agentConversation.addNodeOfType(
            'CLIPTextEncode',
            ADD_POSITION,
          )
          const outcomes = await agentConversation.waitForHumanOps(3)
          return { noteId, samplerId, encoderId, outcomes }
        })

      await test.step('reconciliation runs on the next frame; check the node survived it', async () => {
        await agentConversation.waitForPendingFrames(
          PROMPT_NODE_ID,
          PROMPT_WIDGET,
          'op echoes landed',
        )
        const lens = await agentConversation.attachEvidence(
          testInfo,
          'after-adds',
        )
        expectApplied(outcomes, 3)
        expect(agentConversation.hostNodeIds()).toEqual(
          expect.arrayContaining([noteId, samplerId, encoderId]),
        )
        await expect(
          agentConversation.vueNodes.getNodeLocator(noteId),
        ).toBeVisible()
        expect(lens.observer?.removed).not.toContain(noteId)
        expect(lens.live).toEqual(
          expect.arrayContaining([noteId, samplerId, encoderId]),
        )
      })
    })
  },
)
