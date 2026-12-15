import { expect, mergeTests } from '@playwright/test'

import { webSocketFixture } from '@e2e/fixtures/ws'
import {
  agentTest,
  bootAgentApp,
  mockAgentTurnApi,
  mockWorkflowPersistence
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { pushHostFrames } from '@e2e/tests/agent/agentPanelMocks'
import {
  AGENT_SUBGRAPH_CLIP_SOURCE_ID,
  AGENT_SUBGRAPH_HOST_ID,
  AGENT_SUBGRAPH_WORKFLOW_ID,
  AGENT_TRANSFER_EDITED_TEXT,
  AGENT_TRANSFER_LINK_ID,
  agentNestedTransferFrames,
  agentSubgraphNodeDefs
} from '@e2e/fixtures/data/agent/agentSubgraphFollower'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import subgraphWorkflow from '@e2e/assets/subgraphs/agent-subgraph-with-two-promoted-widgets.json' with { type: 'json' }

const test = mergeTests(agentTest, webSocketFixture)

// Source: review thread on frontend #25562 (r4924394398) — the last instance
// of a nested definition moved to the root in one frame must stay a working
// subgraph node, not an error placeholder.
test.describe(
  'Agent follower: last nested instance moved to the root in one frame',
  { tag: ['@cloud', '@agent', '@canvas', '@subgraph'] },
  () => {
    test.use({ connectWebSocketToServer: false })

    for (const kind of ['plain', 'subgraph'] as const) {
      test(`keeps a moved ${kind === 'plain' ? 'plain node (control)' : 'nested subgraph'} working with its link and accepts a later edit`, async ({
        page,
        getAgentSocket
      }) => {
        const { initial, transfer, edit, movedId, definitionId } =
          agentNestedTransferFrames(kind)

        await page.setViewportSize({ width: 1920, height: 1280 })
        await bootAgentApp(page, true, {
          onboardingCompleted: true,
          settings: { 'Comfy.VueNodes.Enabled': true },
          objectInfo: agentSubgraphNodeDefs,
          beforeNavigate: async (page) => {
            await mockAgentTurnApi(page, {
              message_id: '9d2a7c14-3b5e-4f60-8a71-5c0e2d4b6f83',
              thread_id: '2e8b4d60-7a19-4c53-9f02-6b1d3e5a7c94',
              workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID
            })
            await mockWorkflowPersistence(page, AGENT_SUBGRAPH_WORKFLOW_ID)
          }
        })

        const outboundFrames: string[] = []
        await loadSeedIntoActiveTab(page, subgraphWorkflow)
        const agentPanel = new AgentPanel(page)
        await agentPanel.open()
        const socket = await getAgentSocket()
        socket.onMessage((message) => outboundFrames.push(String(message)))
        await agentPanel.sendMessage('Move it out of the subgraph')
        await expect
          .poll(() => outboundFrames, { timeout: 15_000 })
          .toContainEqual(expect.stringContaining('doc_subscribe'))

        pushHostFrames(socket, initial)
        const root = page.locator(`[data-node-id="${AGENT_SUBGRAPH_HOST_ID}"]`)
        await expect(root).toBeVisible()

        pushHostFrames(socket, [transfer])

        const snapshot = () =>
          page.evaluate(
            ({ id, source, linkId, definitionId, kind }) => {
              const graph = window.app!.graph
              const node = graph.nodes.find((n) => String(n.id) === String(id))
              const link = [...graph.links.values()].find(
                (l) => String(l.id) === String(linkId)
              )
              const definition = graph.subgraphs.get(definitionId)
              return {
                rootIds: graph.nodes.map((n) => String(n.id)).sort(),
                type: node?.type ?? null,
                placeholder: node?.has_errors === true,
                isSubgraphNode: node?.isSubgraphNode() ?? false,
                interiorTypes:
                  kind === 'subgraph' && node?.isSubgraphNode()
                    ? node.subgraph.nodes.map((n) => n.type).sort()
                    : [],
                definitionRegistered: definition !== undefined,
                link: link
                  ? [String(link.origin_id), String(link.target_id)]
                  : null,
                source: String(source)
              }
            },
            {
              id: movedId,
              source: AGENT_SUBGRAPH_CLIP_SOURCE_ID,
              linkId: AGENT_TRANSFER_LINK_ID,
              definitionId,
              kind
            }
          )

        await expect.poll(snapshot, { timeout: 15_000 }).toMatchObject({
          type: kind === 'subgraph' ? definitionId : 'CLIPTextEncode',
          placeholder: false,
          isSubgraphNode: kind === 'subgraph',
          link: [String(AGENT_SUBGRAPH_CLIP_SOURCE_ID), String(movedId)],
          ...(kind === 'subgraph' && {
            definitionRegistered: true,
            interiorTypes: ['CLIPTextEncode', 'KSampler']
          })
        })
        expect((await snapshot()).rootIds).toEqual(
          [
            String(AGENT_SUBGRAPH_HOST_ID),
            String(AGENT_SUBGRAPH_CLIP_SOURCE_ID),
            String(movedId)
          ].sort()
        )
        await expect(page.locator(`[data-node-id="${movedId}"]`)).toBeVisible()

        pushHostFrames(socket, [edit])

        if (kind === 'plain') {
          await expect
            .poll(() =>
              page.evaluate(
                (id) =>
                  window
                    .app!.graph.nodes.find((n) => String(n.id) === String(id))
                    ?.widgets?.find(({ name }) => name === 'text')?.value,
                movedId
              )
            )
            .toBe(AGENT_TRANSFER_EDITED_TEXT)
        } else {
          await expect
            .poll(() =>
              page.evaluate((id) => {
                const node = window.app!.graph.nodes.find(
                  (n) => String(n.id) === String(id)
                )
                const interior = node?.isSubgraphNode()
                  ? node.subgraph.nodes.find(
                      ({ type }) => type === 'CLIPTextEncode'
                    )
                  : undefined
                return interior?.widgets?.find(({ name }) => name === 'text')
                  ?.value
              }, movedId)
            )
            .toBe(AGENT_TRANSFER_EDITED_TEXT)
        }
      })
    }
  }
)
