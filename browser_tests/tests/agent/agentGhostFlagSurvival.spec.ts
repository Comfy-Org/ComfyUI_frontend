import assert from 'node:assert/strict'

import { agentConversationTest as test } from '@e2e/fixtures/agentConversationFixture'
import { expect } from '@playwright/test'

const PLACEMENT = { x: 400, y: 400 }

test.describe(
  'A ghosted placement flag does not survive into a rebuilt node',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  () => {
    test.use({
      conversationCase: 'agent-rec-text-only-answer',
      humanOpsHost: 'apply',
    })

    test('a node placed through the search box is still selectable after a browser reload', async ({
      agentConversation,
    }, testInfo) => {
      test.setTimeout(120_000)

      await agentConversation.runTurns()

      const nodeId =
        await test.step('place a node while it follows the cursor', async () => {
          const added =
            await agentConversation.addNoteThroughSearchBox(PLACEMENT)
          await expect(
            agentConversation.vueNodes.getNodeLocator(added),
          ).toBeVisible()
          const outcomes = await agentConversation.waitForHumanOps(1)
          expect(
            outcomes.filter((outcome) => outcome.outcome === 'rejected'),
          ).toEqual([])
          expect(
            outcomes.some((outcome) => outcome.outcome === 'applied'),
          ).toBe(true)
          expect(agentConversation.placementWasGhosted).toBe(true)
          return added
        })

      await test.step('neither the live canvas nor the document kept the flag', async () => {
        await expect(
          agentConversation.vueNodes.getNodeLocator(nodeId),
        ).not.toHaveAttribute('data-ghost')
        await expect
          .poll(() => agentConversation.hostNode(nodeId))
          .toBeDefined()
        expect(
          agentConversation.hostNode(nodeId)?.flags ?? {},
        ).not.toHaveProperty('ghost')
      })

      await test.step('reload with no local workflow, so the node can only come back from the document', async () => {
        const before = agentConversation.subscribeCount()
        await agentConversation.reloadWithoutLocalWorkflow()
        await agentConversation.sendPrompt()
        await expect
          .poll(() => agentConversation.subscribeCount())
          .toBeGreaterThan(before)
      })

      await test.step('the rebuilt node is solid, clickable and selectable', async () => {
        await agentConversation.attachEvidence(testInfo, 'after-reload')
        const node = agentConversation.vueNodes.getNodeLocator(nodeId)
        await expect(node).toBeVisible()
        await expect(node).not.toHaveAttribute('data-ghost')
        await expect(node).not.toHaveClass(/pointer-events-none/)

        await agentConversation.fitCanvasToGraph()
        await agentConversation.vueNodes.selectNode(nodeId)
        await expect(agentConversation.vueNodes.emphasizedNodes).toHaveCount(1)
        await expect(node).toHaveAttribute('data-emphasized', 'true')
      })
    })

    test('a node the agent adds carrying a ghost flag is not handed back as a ghost', async ({
      agentConversation,
    }, testInfo) => {
      test.setTimeout(120_000)

      await agentConversation.runTurns()

      const placedId =
        await test.step('place a node through the search box', async () => {
          const added =
            await agentConversation.addNoteThroughSearchBox(PLACEMENT)
          const outcomes = await agentConversation.waitForHumanOps(1)
          expect(
            outcomes.filter((outcome) => outcome.outcome === 'rejected'),
          ).toEqual([])
          expect(
            outcomes.some((outcome) => outcome.outcome === 'applied'),
          ).toBe(true)
          expect(agentConversation.placementWasGhosted).toBe(true)
          return added
        })

      const replacementId = '990001'

      await test.step('the agent adds a node whose snapshot is still ghosted, as a peer or older writer may send it', async () => {
        const source = agentConversation.hostNode(placedId)
        assert(source, 'the document lost the placed node')
        assert(source.pos, 'the document lost the node position')
        expect(agentConversation.hostNode(replacementId)).toBeUndefined()
        const pos = [source.pos[0] + 320, source.pos[1]]
        agentConversation.pushHostOps([
          {
            op: 'add_node',
            node_id: replacementId,
            class_type: source.type,
            pos,
            node: {
              ...source,
              id: replacementId,
              pos,
              flags: { ...source.flags, ghost: true },
            },
          },
        ])
        expect(agentConversation.hostNode(replacementId)?.flags).toHaveProperty(
          'ghost',
          true,
        )
        await expect(
          agentConversation.vueNodes.getNodeLocator(replacementId),
        ).toBeVisible()
      })

      await test.step('the node the agent added is solid, clickable and selectable', async () => {
        await agentConversation.attachEvidence(testInfo, 'after-agent-add')
        const node = agentConversation.vueNodes.getNodeLocator(replacementId)
        await expect(node).not.toHaveAttribute('data-ghost')
        await expect(node).not.toHaveClass(/pointer-events-none/)

        await agentConversation.vueNodes.selectNode(replacementId)
        await expect(agentConversation.vueNodes.emphasizedNodes).toHaveCount(1)
        await expect(node).toHaveAttribute('data-emphasized', 'true')
      })
    })
  },
)
