import { expect } from '@playwright/test'

import { agentConversationTest as test } from '@e2e/fixtures/agentConversationFixture'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import type { RecordedGraphOperation } from '@e2e/fixtures/data/agent/agentConversation'

function isClear(ops: readonly RecordedGraphOperation[]): boolean {
  return ops.some((op) => op.op === 'clear')
}

test.describe(
  'Agent delete and clear operations',
  { tag: ['@cloud', '@vue-nodes'] },
  () => {
    test.describe('delete_node', () => {
      test.use({ conversationCase: 'agent-rec-add-set-delete' })

      test('removes the requested node while preserving the workflow', async ({
        agentConversation
      }) => {
        test.setTimeout(90_000)

        await agentConversation.rememberRecoveryGraph()
        await agentConversation.runTurns()

        await expect(agentConversation.vueNodes.nodes).toHaveCount(5)
        await expect(
          agentConversation.vueNodes.getNodeLocator('2785690574723683')
        ).toHaveCount(0)
        expect(await agentConversation.isRecoveryGraphUnchanged()).toBe(true)
      })
    })

    test.describe('clear_canvas', () => {
      test.use({ conversationCase: 'agent-rec-clear-workflow' })

      test('leaves the canvas empty after clearing the workflow', async ({
        agentConversation
      }) => {
        test.setTimeout(90_000)
        const added =
          agentConversation.vueNodes.getNodeLocator('3802035302970761')

        await agentConversation.rememberRecoveryGraph()
        await agentConversation.runTurns({
          beforeGraphOps: async (ops) => {
            if (isClear(ops)) await expect(added).toHaveCount(1)
          }
        })

        await expect(agentConversation.vueNodes.nodes).toHaveCount(0)
        expect(await agentConversation.isRecoveryGraphUnchanged()).toBe(true)
      })

      test.describe('Undo with a host that applies human edits', () => {
        test.use({ humanOpsHost: 'apply' })

        // https://linear.app/comfyorg/issue/PM-2165
        test('Undo restores the nodes after the Agent clears the workflow', async ({
          agentConversation,
          page
        }) => {
          test.setTimeout(90_000)
          const nodeId = '3802035302970761'
          const prompt = 'prompt written before the clear'
          const text = agentConversation.vueNodes
            .getNodeLocator(nodeId)
            .getByRole('textbox', { name: 'text' })

          await agentConversation.runTurns({
            beforeGraphOps: async (ops) => {
              if (!isClear(ops)) return
              agentConversation.pushHostOps([
                {
                  op: 'set_widget',
                  node_id: Number(nodeId),
                  widget: 'text',
                  value: prompt
                }
              ])
              await expect(text).toHaveValue(prompt)
            }
          })

          await expect(agentConversation.vueNodes.nodes).toHaveCount(0)
          await new Topbar(page).triggerTopbarCommand(['Edit', 'Undo'])

          await expect
            .poll(() => agentConversation.hostNodeIds())
            .toEqual([nodeId])
          await expect(text).toHaveValue(prompt)
          expect(agentConversation.hostWidgetValue(nodeId, 'text')).toBe(prompt)

          // A later remote frame renders only after every earlier one applied,
          // so a rollback queued behind the first matching sample shows here.
          await agentConversation.waitForPendingFrames(
            nodeId,
            'text',
            'next remote frame landed'
          )
          expect(agentConversation.hostNodeIds()).toEqual([nodeId])
          await expect(agentConversation.vueNodes.nodes).toHaveCount(1)
        })
      })

      test.describe('with groups on the canvas', () => {
        test.use({
          seedPassthrough: {
            groups: [
              {
                id: 7,
                title: 'Prompt group',
                bounding: [0, 0, 420, 260],
                color: '#3f789e',
                font_size: 24,
                flags: {}
              },
              {
                id: 9,
                title: 'Output group',
                bounding: [520, 0, 320, 220],
                color: '#b58b2a',
                font_size: 24,
                flags: {}
              }
            ]
          }
        })

        test('removes the groups along with the nodes', async ({
          agentConversation,
          page
        }) => {
          test.setTimeout(90_000)
          const groupTitles = () =>
            page.evaluate(() =>
              window.app!.graph.groups.map((group) => group.title).sort()
            )

          await expect
            .poll(groupTitles)
            .toEqual(['Output group', 'Prompt group'])
          await agentConversation.runTurns({
            beforeGraphOps: async (ops) => {
              if (isClear(ops))
                expect(await groupTitles()).toEqual([
                  'Output group',
                  'Prompt group'
                ])
            }
          })

          await expect(agentConversation.vueNodes.nodes).toHaveCount(0)
          await expect.poll(groupTitles).toEqual([])
        })
      })

      // PM-1500 / PM-1504: a clear that landed while the bound tab's graph id
      // was unresolvable used to be rejected and left stale nodes on screen.
      test('clears the canvas on the clear frame even when the workflow scope is dropped', async ({
        agentConversation
      }) => {
        test.setTimeout(90_000)
        let restoreScope: (() => Promise<void>) | undefined

        await agentConversation.rememberRecoveryGraph()
        try {
          await agentConversation.sendPrompt(0)
          await agentConversation.replayResponse(0, {
            beforeGraphOps: async (ops) => {
              if (!isClear(ops)) return
              await expect(agentConversation.vueNodes.nodes).not.toHaveCount(0)
              restoreScope = await agentConversation.dropWorkflowScope()
            },
            waitForGraphOpsDelivery: isClear
          })
          if (!restoreScope)
            throw new Error('the clear frame never dropped workflow scope')

          await expect(agentConversation.vueNodes.nodes).toHaveCount(0)
          expect(await agentConversation.isRecoveryGraphUnchanged()).toBe(true)
        } finally {
          await restoreScope?.()
        }
      })
    })
  }
)
