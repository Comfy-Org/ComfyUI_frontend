import subgraphWorkflow from '@e2e/assets/subgraphs/agent-subgraph-with-two-promoted-widgets.json' with { type: 'json' }
import type { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest as test,
  bootAgentApp,
  mockAgentTurnApi,
  mockWorkflowPersistence,
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import {
  AGENT_SUBGRAPH_CLIP_SOURCE_ID,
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
const SOURCE_ID = String(AGENT_SUBGRAPH_CLIP_SOURCE_ID)
const RING_GAP = 4

interface OpenWorkflowOptions {
  vueNodes?: boolean
  highlightEnabled?: boolean
}

async function openWorkflow(
  page: Page,
  { vueNodes = true, highlightEnabled = true }: OpenWorkflowOptions = {},
): Promise<{ host: HostDoc; socket: AgentFollowerHostSocket }> {
  const host = agentSubgraphHostDoc()
  const socket = new AgentFollowerHostSocket(
    page,
    AGENT_SUBGRAPH_WORKFLOW_ID,
    host,
  )
  await socket.install()
  await page.setViewportSize({ width: 1920, height: 1080 })
  await bootAgentApp(page, true, {
    onboardingCompleted: true,
    features: { agent_edit_highlight_enabled: highlightEnabled },
    settings: { 'Comfy.VueNodes.Enabled': vueNodes },
    objectInfo: agentSubgraphNodeDefs,
    beforeNavigate: async (page) => {
      await mockAgentTurnApi(page, {
        message_id: '14140000-0000-4000-8000-000000000002',
        thread_id: '14140000-0000-4000-8000-000000000003',
        workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID,
      })
      await mockWorkflowPersistence(page, AGENT_SUBGRAPH_WORKFLOW_ID)
    },
  })
  await loadSeedIntoActiveTab(page, subgraphWorkflow)
  const agentPanel = new AgentPanel(page)
  await agentPanel.open()
  await agentPanel.sendMessage('Edit this workflow')
  await socket.waitForSubscribe()
  return { host, socket }
}

function editInteriorText(host: HostDoc, value: string) {
  return host.apply([
    {
      op: 'set_widget',
      node_id: AGENT_SUBGRAPH_INTERIOR_TEXT_NODE_ID,
      widget: 'text',
      value,
      path: [HOST_ID, INTERIOR_ID],
      inner_widget: 'text',
    },
  ])
}

function addSourceNode(host: HostDoc, pos: [number, number]) {
  return host.apply([
    {
      op: 'add_node',
      node_id: AGENT_SUBGRAPH_CLIP_SOURCE_ID,
      class_type: 'AgentClipSource',
      pos,
      node: {
        id: AGENT_SUBGRAPH_CLIP_SOURCE_ID,
        type: 'AgentClipSource',
        title: 'Added source',
        pos,
        size: [180, 80],
        inputs: [],
        outputs: [{ name: 'CLIP', type: 'CLIP', links: [] }],
      },
    },
  ])
}

function ringMisfit(page: Page, nodeId: string): Promise<number> {
  return page.evaluate(
    ({ nodeId, gap }) => {
      const { canvas } = window.app!
      const node = canvas.graph?.nodes.find(({ id }) => String(id) === nodeId)
      const ring = document
        .querySelector('[data-testid="agent-edit-ring"]')
        ?.getBoundingClientRect()
      if (!node || !ring) return Infinity
      const [x, y, width, height] = node.boundingRect
      const { offset, scale } = canvas.ds
      const element = canvas.canvas.getBoundingClientRect()
      const left = element.left + (x + offset[0]) * scale - gap
      const top = element.top + (y + offset[1]) * scale - gap
      return Math.max(
        Math.abs(ring.left - left),
        Math.abs(ring.top - top),
        Math.abs(ring.width - width * scale - gap * 2),
        Math.abs(ring.height - height * scale - gap * 2),
      )
    },
    { nodeId, gap: RING_GAP },
  )
}

async function expectRingOn(page: Page, nodeId: string): Promise<void> {
  await expect.poll(() => ringMisfit(page, nodeId)).toBeLessThan(1)
}

function cameraOf(page: Page) {
  return page.evaluate(() => {
    const { ds } = window.app!.canvas
    return { scale: ds.scale, offset: [...ds.offset] }
  })
}

test.describe(
  'Agent edit highlight',
  { tag: ['@cloud', '@agent', '@canvas', '@subgraph'] },
  () => {
    test.describe.configure({ timeout: 60_000 })

    for (const vueNodes of [true, false]) {
      const renderer = vueNodes ? 'Vue nodes' : 'canvas nodes'

      test(`marks the node Comfy Agent edited, then clears, with ${renderer}`, async ({
        page,
      }) => {
        const { host, socket } = await openWorkflow(page, { vueNodes })

        socket.send(addSourceNode(host, [700, 320]))

        await expectRingOn(page, SOURCE_ID)
        await expect(page.getByTestId('agent-edit-badge')).toHaveText(
          'Comfy Agent',
        )
        await expect(page.getByTestId('agent-edit-ring')).toBeHidden()
      })
    }

    test('marks the subgraph node, then the edited node once inside it', async ({
      page,
    }) => {
      const { host, socket } = await openWorkflow(page)
      const nodes = new VueNodeHelpers(page)

      await test.step('from outside, the subgraph node is marked', async () => {
        socket.send(editInteriorText(host, 'a lighthouse at dawn'))
        await expectRingOn(page, HOST_ID)
      })

      await test.step('inside, the edited node itself is marked', async () => {
        await nodes.enterSubgraph(HOST_ID)
        await expect(nodes.getNodeLocator(INTERIOR_ID)).toBeVisible()
        socket.send(editInteriorText(host, 'a lighthouse at dusk'))
        await expectRingOn(page, INTERIOR_ID)
      })
    })

    test('points to an off-screen edit and moves the view only when asked', async ({
      page,
    }) => {
      const { host, socket } = await openWorkflow(page)
      const before = await cameraOf(page)

      socket.send(addSourceNode(host, [5000, 320]))

      const pointer = page.getByRole('button', {
        name: 'Comfy Agent edited Added source',
      })
      await expect(pointer).toBeVisible()
      expect(await cameraOf(page)).toEqual(before)

      await pointer.click()
      await expect(
        new VueNodeHelpers(page).getNodeLocator(SOURCE_ID),
      ).toBeInViewport()
      await expect(pointer).toBeHidden()
    })

    test('shows nothing while the flag is off', async ({ page }) => {
      const { host, socket } = await openWorkflow(page, {
        highlightEnabled: false,
      })

      socket.send(addSourceNode(host, [5000, 320]))

      await expect
        .poll(() =>
          page.evaluate(
            (id) =>
              window.app!.graph.nodes.some((node) => String(node.id) === id),
            SOURCE_ID,
          ),
        )
        .toBe(true)
      await expect(page.getByTestId('agent-edits-overlay')).toHaveCount(0)
    })
  },
)
