import { zComfyWorkflow } from '@comfyorg/graph-model/workflowSchema'
import {
  agentTest as test,
  bootAgentApp,
  loadIntoBootWorkflow,
  mockAgentTurnApi,
  mockWorkflowPersistence,
} from '@e2e/fixtures/agentPanelFixture'
// https://github.com/Comfy-Org/ComfyUI_frontend/pull/25930#pullrequestreview-6473235750
// https://github.com/Comfy-Org/ComfyUI_frontend/pull/25930#discussion_r5028052324
// https://github.com/Comfy-Org/ComfyUI_frontend/pull/25930#discussion_r5055777074
import { AgentSharedHostFixture } from '@e2e/fixtures/agentSharedHostFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import {
  AGENT_EMPTY_WIDGET_CATALOG,
  AGENT_SUBGRAPH_HOST_ID,
  AGENT_SUBGRAPH_SAVER_PREFIXES,
  AGENT_SUBGRAPH_SINK_IDS,
  AGENT_SUBGRAPH_WORKFLOW_ID,
  agentSubgraphNodeDefs,
  agentSubgraphPositionalSaversWorkflow,
} from '@e2e/fixtures/data/agent/agentSubgraphFollower'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

const HOST_ID = String(AGENT_SUBGRAPH_HOST_ID)
const [UPPER_ID, LOWER_ID] = AGENT_SUBGRAPH_SINK_IDS
const [UPPER_PREFIX, LOWER_PREFIX] = AGENT_SUBGRAPH_SAVER_PREFIXES
const SAVER_TITLE = 'Agent Latent Saver'

// Synthetic extension saves its prompt control by name only.
async function installSaver(page: Page) {
  await page.evaluate(() => {
    const graph = [...window.app!.rootGraph.subgraphs.values()][0]
    for (const node of graph.nodes.filter(
      (n) => n.type === 'AgentLatentSaver',
    )) {
      const prefix = node.widgets!.find((w) => w.name === 'filename_prefix')!
      prefix.serialize = false
      node.onSerialize = (data) => {
        data.widgets_values_named = { filename_prefix: prefix.value }
      }
    }
  })
}

// A display-only preview mounted ahead of the saved prefix, like PreviewImage.
async function mountPreviewAhead(page: Page, prefix: string) {
  await page.evaluate((prefix) => {
    const graph = [...window.app!.rootGraph.subgraphs.values()][0]
    const node = graph.nodes.find(
      (n) =>
        n.type === 'AgentLatentSaver' &&
        n.widgets?.some(
          (w) => w.name === 'filename_prefix' && w.value === prefix,
        ),
    )!
    const preview = node.addWidget(
      'text',
      '$$canvas-image-preview',
      '',
      () => {},
    )
    preview.serialize = false
    node.widgets!.splice(node.widgets!.indexOf(preview), 1)
    node.widgets!.unshift(preview)
  }, prefix)
}

test(
  'named opt-out alone identifies the reopened saver',
  { tag: ['@cloud', '@agent', '@subgraph', '@vue-nodes'] },
  async ({ page, agentFlagEnabled }) => {
    test.setTimeout(120000)
    // Same type and position leave the named prefix as the only evidence.
    const seed = agentSubgraphPositionalSaversWorkflow()
    const { nodes: interiorsBeforeSave } = seed.definitions.subgraphs[0]
    const upper = interiorsBeforeSave.find((n) => n.id === UPPER_ID)!
    const lower = interiorsBeforeSave.find((n) => n.id === LOWER_ID)!
    lower.pos = [...upper.pos]
    const minted = structuredClone(seed)
    minted.definitions.subgraphs[0].nodes =
      minted.definitions.subgraphs[0].nodes.filter(
        (n) => n.id !== UPPER_ID && n.id !== LOWER_ID,
      )
    const host = new AgentSharedHostFixture(
      AGENT_SUBGRAPH_WORKFLOW_ID,
      minted,
      AGENT_EMPTY_WIDGET_CATALOG,
    )
    await page.setViewportSize({ width: 1920, height: 1280 })
    await bootAgentApp(page, agentFlagEnabled, {
      onboardingCompleted: true,
      settings: { 'Comfy.VueNodes.Enabled': true },
      objectInfo: agentSubgraphNodeDefs,
      beforeNavigate: async (page) => {
        await mockAgentTurnApi(page, {
          message_id: '25930562-0000-4000-8000-000000000000',
          thread_id: '25930562-0000-4000-8000-000000000010',
          workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID,
        })
        await mockWorkflowPersistence(page, AGENT_SUBGRAPH_WORKFLOW_ID)
      },
    })
    await loadSeedIntoActiveTab(page, seed)
    await installSaver(page)
    const saved = await page.evaluate(() => window.app!.rootGraph.serialize())
    const interiors = saved.definitions!.subgraphs![0].nodes!
    const pair = interiors.filter((n) => n.type === 'AgentLatentSaver')
    expect(pair.map((n) => n.widgets_values)).toEqual([[], []])
    expect(pair.map((n) => n.widgets_values_named?.filename_prefix)).toEqual([
      UPPER_PREFIX,
      LOWER_PREFIX,
    ])
    host.pushAgentOps(
      pair.map((node) => ({
        op: 'add_node' as const,
        path: [HOST_ID],
        node_id: Number(node.id),
        class_type: node.type,
        pos: [node.pos[0], node.pos[1]] as [number, number],
        node,
      })),
    )
    await host.attach(page)
    interiors.reverse()
    await loadIntoBootWorkflow(page, zComfyWorkflow.parse(saved))
    await installSaver(page)
    await mountPreviewAhead(page, UPPER_PREFIX)
    const panel = new AgentPanel(page)
    await panel.open()
    await panel.sendMessage('Edit inside the subgraph')
    await host.waitForSubscribers()
    const nodes = new VueNodeHelpers(page)
    await nodes.enterSubgraph(HOST_ID)
    const check = async (fed: string[]) => {
      await expect(nodes.getNodeByTitle(SAVER_TITLE)).toHaveCount(2)
      const fields = page.getByRole('textbox', { name: 'filename_prefix' })
      await expect(fields).toHaveCount(2)
      await expect(fields.first()).toHaveValue(LOWER_PREFIX)
      await expect(fields.last()).toHaveValue(UPPER_PREFIX)
      await expect
        .poll(() =>
          page.evaluate(() =>
            window
              .app!.canvas.graph!.serialize()
              .nodes.filter(
                (n) =>
                  n.type === 'AgentLatentSaver' && n.inputs?.[0].link != null,
              )
              .map((n) => n.widgets_values_named?.filename_prefix),
          ),
        )
        .toEqual(fed)
    }
    await check([])
    host.pushAgentOps([
      {
        op: 'connect',
        path: [HOST_ID],
        link_id: 41,
        from_node: 11,
        from_slot: 0,
        to_node: Number(pair[0].id),
        to_slot: 0,
        link_type: 'LATENT',
      },
    ])
    await check([UPPER_PREFIX])
  },
)
