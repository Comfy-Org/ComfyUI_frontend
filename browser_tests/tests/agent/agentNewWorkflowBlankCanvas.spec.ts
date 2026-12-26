import { toNodeId } from '@comfyorg/graph-model/nodeId'
import subgraphWorkflow from '@e2e/assets/subgraphs/agent-subgraph-with-two-promoted-widgets.json' with { type: 'json' }
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest as test,
  bootAgentApp,
  mockAgentTurnApi,
  mockWorkflowPersistence,
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import {
  AGENT_SUBGRAPH_HOST_ID,
  AGENT_SUBGRAPH_INTERIOR_TEXT_NODE_ID,
  AGENT_SUBGRAPH_WORKFLOW_ID,
  agentSubgraphHostDoc,
  agentSubgraphNodeDefs,
} from '@e2e/fixtures/data/agent/agentSubgraphFollower'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

const HOST_ID = String(AGENT_SUBGRAPH_HOST_ID)
const INTERIOR_ID = String(AGENT_SUBGRAPH_INTERIOR_TEXT_NODE_ID)
const SUBGRAPH_ID = subgraphWorkflow.definitions.subgraphs[0].id
const LEAVING_NODE_ID = 71
const AWAY_NODE_ID = 72

/**
 * What the visible tab holds: its root node types, the subgraph definitions
 * its graph has registered, and the ones it would save.
 */
function tabContents(page: Page) {
  return page.evaluate(() => {
    const root = window.app!.rootGraph
    const saved = root.serialize()
    return {
      nodes: root.nodes.map((node) => node.type).sort(),
      definitions: [...root.subgraphs.keys()],
      savedDefinitions: (saved.definitions?.subgraphs ?? []).map((s) => s.id),
    }
  })
}

function rootTexts(page: Page) {
  return page.evaluate(
    (ids) =>
      ids.map(
        (id) => window.app!.rootGraph.getNodeById(id)?.widgets?.[0]?.value,
      ),
    [toNodeId(LEAVING_NODE_ID), toNodeId(AWAY_NODE_ID)],
  )
}

test.describe(
  'Agent New Workflow after following a workflow',
  { tag: ['@cloud', '@agent', '@subgraph', '@vue-nodes'] },
  () => {
    // A followed workflow's document must never be projected onto the blank
    // tab New Workflow opens, while edits the agent makes in the meantime
    // still reach the followed workflow when the user returns to it.
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26050#discussion_r5059561033
    test('keeps the blank tab empty and catches the followed workflow up on return', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120_000)
      const host = agentSubgraphHostDoc()
      const socket = new AgentFollowerHostSocket(
        page,
        AGENT_SUBGRAPH_WORKFLOW_ID,
        host,
        'hold',
      )
      await socket.install()
      await page.setViewportSize({ width: 1920, height: 1280 })
      await bootAgentApp(page, agentFlagEnabled, {
        onboardingCompleted: true,
        settings: { 'Comfy.VueNodes.Enabled': true },
        objectInfo: agentSubgraphNodeDefs,
        beforeNavigate: async (page) => {
          await mockAgentTurnApi(page, {
            message_id: '25406300-0000-4000-8000-000000001615',
            thread_id: '25406300-0000-4000-8000-000000011615',
            workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID,
          })
          await mockWorkflowPersistence(page, AGENT_SUBGRAPH_WORKFLOW_ID)
        },
      })
      await loadSeedIntoActiveTab(page, subgraphWorkflow)
      const panel = new AgentPanel(page)
      await panel.open()
      await panel.sendMessage('Edit inside the subgraph')
      await socket.waitForSubscribe()
      const nodes = new VueNodeHelpers(page)
      await expect(nodes.getNodeLocator(HOST_ID)).toBeVisible()

      await test.step('the followed workflow applies an agent edit', async () => {
        await nodes.enterSubgraph(HOST_ID)
        socket.send(
          host.apply([
            {
              op: 'set_widget',
              node_id: Number(INTERIOR_ID),
              widget: 'text',
              inner_widget: 'text',
              value: 'confirmed inside',
              path: [HOST_ID, INTERIOR_ID],
            },
          ]),
        )
        await expect
          .poll(() =>
            page.evaluate(
              (id) =>
                window.app!.canvas.graph!.getNodeById(id)?.widgets?.[0]?.value,
              toNodeId(INTERIOR_ID),
            ),
          )
          .toBe('confirmed inside')
      })

      const addNode = (id: number, text: string) =>
        host.apply([
          {
            op: 'add_node',
            node_id: id,
            class_type: 'CLIPTextEncode',
            pos: [900, 100 + id * 3],
            node: {
              id,
              type: 'CLIPTextEncode',
              pos: [900, 100 + id * 3],
              size: [400, 200],
              flags: {},
              order: 0,
              mode: 0,
              inputs: [
                { name: 'clip', type: 'CLIP', link: null },
                {
                  name: 'text',
                  type: 'STRING',
                  widget: { name: 'text' },
                  link: null,
                },
              ],
              outputs: [
                { name: 'CONDITIONING', type: 'CONDITIONING', links: [] },
              ],
              properties: {},
              widgets_values: [text],
            },
          },
        ])

      const topbar = new Topbar(page)
      const blank = { nodes: [], definitions: [], savedDefinitions: [] }

      await test.step('user opens New Workflow while the agent keeps editing', async () => {
        const leaving = addNode(LEAVING_NODE_ID, 'sent while leaving')
        await topbar.newWorkflowButton.click()
        socket.send(leaving)
        await expect(topbar.tabs).toHaveCount(2)
        await expect(topbar.getTab(1).and(topbar.getActiveTab())).toBeVisible()
        socket.send(addNode(AWAY_NODE_ID, 'sent while away'))
        await expect.poll(() => tabContents(page)).toEqual(blank)
      })

      await test.step('the followed workflow catches up on return', async () => {
        await topbar.getTab(0).click()
        await expect(topbar.getTab(0).and(topbar.getActiveTab())).toBeVisible()
        await expect
          .poll(() => rootTexts(page))
          .toEqual(['sent while leaving', 'sent while away'])
        await expect
          .poll(() => tabContents(page))
          .toEqual({
            nodes: ['CLIPTextEncode', 'CLIPTextEncode', SUBGRAPH_ID].sort(),
            definitions: [SUBGRAPH_ID],
            savedDefinitions: [SUBGRAPH_ID],
          })
      })

      await test.step('the blank tab still holds nothing from it', async () => {
        await topbar.getTab(1).click()
        await expect(topbar.getTab(1).and(topbar.getActiveTab())).toBeVisible()
        await expect.poll(() => nodes.getNodeCount()).toBe(0)
        // Let any projection the switch scheduled run before reading.
        await page.evaluate(
          () => new Promise((resolve) => setTimeout(resolve, 500)),
        )
        expect(await tabContents(page)).toEqual(blank)
      })
    })
  },
)
