import seedAsset from '@e2e/assets/subgraphs/agent-subgraph-with-two-promoted-widgets.json' with { type: 'json' }
// https://github.com/Comfy-Org/ComfyUI_frontend/pull/25930
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest as test,
  bootAgentApp,
  mockAgentTurnApi,
  mockWorkflowPersistence,
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import {
  AGENT_SUBGRAPH_HOST_ID,
  AGENT_SUBGRAPH_WORKFLOW_ID,
  agentSubgraphHostDocFor,
  agentSubgraphNodeDefs,
} from '@e2e/fixtures/data/agent/agentSubgraphFollower'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

const HOST_ID = String(AGENT_SUBGRAPH_HOST_ID)
const saved = structuredClone(seedAsset)
const inner = saved.definitions.subgraphs[0]
const sampler = inner.nodes.find((n) => n.type === 'KSampler')!
inner.nodes.push({
  id: 14,
  type: 'AgentLatentSaver',
  pos: [sampler.pos[0] + 420, sampler.pos[1] + 220],
  size: [260, 100],
  flags: {},
  order: 2,
  mode: 0,
  inputs: [{ name: 'samples', type: 'LATENT', link: null }],
  outputs: [],
  properties: {},
  widgets_values: ['original'],
} as unknown as typeof sampler)
saved.last_node_id = inner.state.lastNodeId = 14

async function openSaver(page: Page, agentFlagEnabled: boolean) {
  test.setTimeout(120000)
  const host = agentSubgraphHostDocFor(saved)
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
        message_id: `25930562-0000-4000-8000-000000000000`,
        thread_id: `25930562-0000-4000-8000-000000000010`,
        workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID,
      })
      await mockWorkflowPersistence(page, AGENT_SUBGRAPH_WORKFLOW_ID)
    },
  })
  await loadSeedIntoActiveTab(page, saved)
  const agentPanel = new AgentPanel(page)
  await agentPanel.open(30000)
  await agentPanel.sendMessage('Edit inside the subgraph')
  await socket.waitForSubscribe()
  const nodes = new VueNodeHelpers(page)
  await expect(nodes.getNodeLocator(HOST_ID)).toBeVisible()
  await nodes.enterSubgraph(HOST_ID)

  const saver = nodes.getNodeByTitle('Agent Latent Saver')
  const field = saver.locator('input')
  await expect(field).toHaveValue('original')
  const slot = saver.locator('.lg-slot--input[data-slot-type="LATENT"]')
  await expect(slot).toBeVisible()
  await expect(slot).not.toHaveClass(/lg-slot--connected/)

  async function undoPrefix() {
    await expect(slot).toHaveClass(/lg-slot--connected/)
    await expect(field).toHaveValue('original')
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    )
    await field.fill('temporary')
    await field.press('Enter')
    await field.blur()
    await expect(field).toHaveValue('temporary')
    await expect(slot).toHaveClass(/lg-slot--connected/)
    await page.keyboard.press('Control+z')
    await expect(field).toHaveValue('original')
  }
  return { socket, host, nodes, saver, slot, field, undoPrefix }
}
const options = { tag: ['@cloud', '@agent', '@subgraph', '@vue-nodes'] }

test(
  'Undo prefix after peer cable',
  options,
  async ({ page, agentFlagEnabled }) => {
    const { socket, host, slot, undoPrefix } = await openSaver(
      page,
      agentFlagEnabled,
    )
    socket.send(
      host.apply([
        {
          op: 'connect',
          path: [HOST_ID],
          link_id: 40,
          from_node: 11,
          from_slot: 0,
          to_node: 14,
          to_slot: 0,
          link_type: 'LATENT',
        },
      ]),
    )

    await undoPrefix()
    await expect(slot).toHaveClass(/lg-slot--connected/)
  },
)

test(
  'Undo prefix then local cable',
  options,
  async ({ page, agentFlagEnabled }) => {
    const { nodes, saver, slot, field, undoPrefix } = await openSaver(
      page,
      agentFlagEnabled,
    )
    const from = await nodes
      .getNodeByTitle('KSampler')
      .getAttribute('data-node-id')
    const to = await saver.getAttribute('data-node-id')
    await nodes
      .getOutputSlotConnectionDot(from!, 0)
      .dragTo(nodes.getInputSlotConnectionDot(to!, 0))

    await undoPrefix()
    await expect(slot).toHaveClass(/lg-slot--connected/)
    await page.keyboard.press('Control+z')
    await expect(slot).toBeVisible()
    await expect(slot).not.toHaveClass(/lg-slot--connected/)
    await expect(field).toHaveValue('original')
  },
)
