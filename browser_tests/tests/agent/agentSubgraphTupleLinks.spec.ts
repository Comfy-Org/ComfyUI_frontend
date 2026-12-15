import { expect } from '@playwright/test'

import {
  NESTED_INNER_ID,
  NESTED_OUTER_ID,
  agentTupleLinkNestedSubgraphDefinition
} from '@e2e/fixtures/data/agent/agentHumanAddBlueprints'
import { agentConversationTest as test } from '@e2e/fixtures/agentConversationFixture'

const CASE = 'agent-rec-text-only-answer'

test.describe(
  'Subgraph definitions whose interior links arrive as tuples',
  { tag: ['@cloud', '@agent', '@canvas', '@node', '@subgraph', '@vue-nodes'] },
  () => {
    test.use({ conversationCase: CASE, humanOpsHost: 'apply' })

    test('registers the definition with its interior connections', async ({
      agentConversation,
      page
    }) => {
      test.setTimeout(90_000)

      await test.step('replay the recorded turn', () =>
        agentConversation.runTurns())

      await test.step('the host seeds a definition with tuple links', () =>
        agentConversation.pushNestedDefinition(
          agentTupleLinkNestedSubgraphDefinition()
        ))

      await test.step('both definitions register with their links', async () => {
        await expect
          .poll(
            () =>
              page.evaluate(
                ([outerId, innerId]) => {
                  const subgraphs = window.app!.graph.subgraphs
                  // Interior ids can be reallocated on registration, so
                  // check each link's endpoints by role, not by number.
                  const links = (id: string) => {
                    const subgraph = subgraphs.get(id)
                    if (!subgraph) return null
                    const interior = new Set(
                      subgraph.nodes.map((node) => String(node.id))
                    )
                    return [...subgraph.links.values()].map((link) => ({
                      fromInterior: interior.has(String(link.origin_id)),
                      toOutput: String(link.target_id) === '-20'
                    }))
                  }
                  return {
                    outerNodes:
                      subgraphs.get(outerId)?.nodes.map(({ type }) => type) ??
                      null,
                    outerLinks: links(outerId),
                    innerLinks: links(innerId)
                  }
                },
                [NESTED_OUTER_ID, NESTED_INNER_ID] as const
              ),
            { timeout: 15_000 }
          )
          .toEqual({
            outerNodes: [NESTED_INNER_ID],
            outerLinks: [{ fromInterior: true, toOutput: true }],
            innerLinks: [{ fromInterior: true, toOutput: true }]
          })
      })

      await test.step('the definition renders as a usable canvas node', async () => {
        const nodeId = await agentConversation.addNodeOfType(
          NESTED_OUTER_ID,
          [300, 300]
        )
        const renderedNode = agentConversation.vueNodes.getNodeLocator(nodeId)
        await expect(renderedNode).toBeVisible()
        await expect(renderedNode.getByTestId('node-title')).toHaveText(
          'nested definition'
        )
      })
    })
  }
)
