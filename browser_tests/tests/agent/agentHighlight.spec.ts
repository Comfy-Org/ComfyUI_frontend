import subgraphWorkflow from '@e2e/assets/subgraphs/agent-subgraph-with-two-promoted-widgets.json' with { type: 'json' }
import { agentConversationTest as conversationTest } from '@e2e/fixtures/agentConversationFixture'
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
import {
  agentThreadPage,
  agentThreadSummary,
} from '@e2e/fixtures/data/agent/agentThreadList'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

const HOST_ID = String(AGENT_SUBGRAPH_HOST_ID)
const INTERIOR_ID = String(AGENT_SUBGRAPH_INTERIOR_TEXT_NODE_ID)
const SOURCE_ID = String(AGENT_SUBGRAPH_CLIP_SOURCE_ID)
const OUTLINE_GAP = 4
const IN_VIEW: [number, number] = [190, 320]
const OFF_SCREEN: [number, number] = [5000, 320]
const MESSAGE_ID = '14140000-0000-4000-8000-000000000002'
const PROMPT = 'Edit this workflow'
const THREAD_ID = '14140000-0000-4000-8000-000000000003'
const OTHER_MESSAGE_ID = '14140000-0000-4000-8000-000000000004'
const OTHER_THREAD_ID = '14140000-0000-4000-8000-000000000005'
const COMFY_AGENT = `agent:${THREAD_ID}:${MESSAGE_ID}`

type AgentOp = Parameters<HostDoc['apply']>[0][number]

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
    features: { agent_highlight_enabled: highlightEnabled },
    settings: { 'Comfy.VueNodes.Enabled': vueNodes },
    objectInfo: agentSubgraphNodeDefs,
    beforeNavigate: async (page) => {
      await mockAgentTurnApi(page, {
        message_id: MESSAGE_ID,
        thread_id: THREAD_ID,
        workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID,
      })
      await mockWorkflowPersistence(page, AGENT_SUBGRAPH_WORKFLOW_ID)
    },
  })
  await loadSeedIntoActiveTab(page, subgraphWorkflow)
  const agentPanel = new AgentPanel(page)
  await agentPanel.open()
  await agentPanel.sendMessage(PROMPT)
  await socket.waitForSubscribe()
  return { host, socket }
}

function interiorTextEdit(value: string): AgentOp {
  return {
    op: 'set_widget',
    node_id: AGENT_SUBGRAPH_INTERIOR_TEXT_NODE_ID,
    widget: 'text',
    value,
    path: [HOST_ID, INTERIOR_ID],
    inner_widget: 'text',
  }
}

function sourceNodeAddition(pos: [number, number]): AgentOp {
  return {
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
  }
}

function editInteriorText(host: HostDoc, value: string) {
  return host.apply([interiorTextEdit(value)], COMFY_AGENT)
}

function addSourceNode(host: HostDoc, pos: [number, number]) {
  return host.apply([sourceNodeAddition(pos)], COMFY_AGENT)
}

function outlineMisfit(page: Page, nodeId: string): Promise<number> {
  return page.evaluate(
    ({ nodeId, gap }) => {
      const { canvas } = window.app!
      const node = canvas.graph?.nodes.find(({ id }) => String(id) === nodeId)
      if (!node) return Infinity
      const [x, y, width, height] = node.boundingRect
      const { offset, scale } = canvas.ds
      const element = canvas.canvas.getBoundingClientRect()
      const left = element.left + (x + offset[0]) * scale - gap
      const top = element.top + (y + offset[1]) * scale - gap
      const outlines = document.querySelectorAll(
        '[data-testid="agent-highlight-outline"]',
      )
      const misfits = [...outlines].map((element) => {
        const outline = element.getBoundingClientRect()
        return Math.max(
          Math.abs(outline.left - left),
          Math.abs(outline.top - top),
          Math.abs(outline.width - width * scale - gap * 2),
          Math.abs(outline.height - height * scale - gap * 2),
        )
      })
      return Math.min(...misfits)
    },
    { nodeId, gap: OUTLINE_GAP },
  )
}

async function expectOutlineOn(page: Page, nodeId: string): Promise<void> {
  await expect.poll(() => outlineMisfit(page, nodeId)).toBeLessThan(1)
}

async function moveNodeTo(
  page: Page,
  nodeId: string,
  target: { x: number; y: number },
): Promise<void> {
  await page.evaluate(
    ({ nodeId, target }) => {
      const { canvas } = window.app!
      const node = canvas.graph!.nodes.find(({ id }) => String(id) === nodeId)!
      const element = canvas.canvas.getBoundingClientRect()
      canvas.ds.scale = 1
      canvas.ds.offset[0] = target.x - element.left - node.boundingRect[0]
      canvas.ds.offset[1] = target.y - element.top - node.boundingRect[1]
      canvas.setDirty(true, true)
    },
    { nodeId, target },
  )
  await expect.poll(() => outlineMisfit(page, nodeId)).toBeLessThan(1)
}

async function trackCursorRight(page: Page): Promise<() => Promise<number>> {
  const furthest = await page.evaluateHandle(() => {
    const seen = { x: 0 }
    const look = () => {
      const pointer = document.querySelector(
        '[data-testid="agent-cursor-pointer"]',
      )
      seen.x = Math.max(seen.x, pointer?.getBoundingClientRect().x ?? 0)
      requestAnimationFrame(look)
    }
    look()
    return seen
  })
  return () => furthest.evaluate(({ x }) => x)
}

function cameraOf(page: Page) {
  return page.evaluate(() => {
    const { ds } = window.app!.canvas
    return { scale: ds.scale, offset: [...ds.offset] }
  })
}

test.describe(
  'Agent highlight',
  { tag: ['@cloud', '@agent', '@canvas', '@subgraph'] },
  () => {
    test.describe.configure({ timeout: 60_000 })

    for (const vueNodes of [true, false]) {
      const renderer = vueNodes ? 'Vue nodes' : 'canvas nodes'

      test(`marks the node Comfy Agent is editing, with no banner, with ${renderer}`, async ({
        page,
      }) => {
        const { host, socket } = await openWorkflow(page, { vueNodes })

        socket.send(addSourceNode(host, IN_VIEW))

        await expectOutlineOn(page, SOURCE_ID)
        await expect(page.getByTestId('agent-cursor')).toHaveText('Comfy Agent')
        await expect(page.getByTestId('agent-edits-banner')).toBeHidden()
      })
    }

    test('outlines every node of one update, with a single cursor', async ({
      page,
    }) => {
      const { host, socket } = await openWorkflow(page)

      socket.send(
        host.apply(
          [
            interiorTextEdit('a lighthouse at dawn'),
            sourceNodeAddition(IN_VIEW),
          ],
          COMFY_AGENT,
        ),
      )

      await expect(page.getByTestId('agent-highlight-outline')).toHaveCount(2)
      await expectOutlineOn(page, HOST_ID)
      await expectOutlineOn(page, SOURCE_ID)
      await expect(page.getByTestId('agent-cursor')).toHaveCount(1)
      await expect(page.getByTestId('agent-edits-banner')).toBeHidden()
    })

    test('the cursor stays beside the minimap with its node, and hides once the node is behind it', async ({
      page,
    }) => {
      const { host, socket } = await openWorkflow(page)
      socket.send(addSourceNode(host, IN_VIEW))
      await expectOutlineOn(page, SOURCE_ID)
      const minimap = (await page
        .getByTestId('minimap-container')
        .boundingBox())!
      const pointer = page.getByTestId('agent-cursor-pointer')

      await moveNodeTo(page, SOURCE_ID, {
        x: minimap.x - 80,
        y: minimap.y + 20,
      })
      await expect(pointer).toBeVisible()
      const tip = (await pointer.boundingBox())!
      const label = (await page
        .getByTestId('agent-cursor-label')
        .boundingBox())!
      expect(tip.x).toBeGreaterThan(minimap.x - 80)
      expect(tip.x + tip.width).toBeLessThanOrEqual(minimap.x)
      expect(label.x + label.width).toBeLessThanOrEqual(minimap.x)

      await moveNodeTo(page, SOURCE_ID, {
        x: minimap.x + 20,
        y: minimap.y + 40,
      })
      await expect(pointer).toHaveCount(0)
    })

    test('marks the subgraph node, then the edited node once inside it', async ({
      page,
    }) => {
      const { host, socket } = await openWorkflow(page)
      const nodes = new VueNodeHelpers(page)

      await test.step('from outside, the subgraph node is marked', async () => {
        socket.send(editInteriorText(host, 'a lighthouse at dawn'))
        await expectOutlineOn(page, HOST_ID)
      })

      await test.step('inside, the edited node itself is marked', async () => {
        await nodes.enterSubgraph(HOST_ID)
        await expect(nodes.getNodeLocator(INTERIOR_ID)).toBeVisible()
        socket.send(editInteriorText(host, 'a lighthouse at dusk'))
        await expectOutlineOn(page, INTERIOR_ID)
      })
    })

    test('says so when it edits off screen, and moves the view only when asked', async ({
      page,
    }) => {
      const { host, socket } = await openWorkflow(page)
      const before = await cameraOf(page)

      socket.send(addSourceNode(host, OFF_SCREEN))

      const banner = page.getByTestId('agent-edits-banner')
      await expect(banner).toContainText('Comfy Agent is editing off screen')
      expect(await cameraOf(page)).toEqual(before)

      await banner.getByRole('button', { name: 'View' }).click()
      await expect(
        new VueNodeHelpers(page).getNodeLocator(SOURCE_ID),
      ).toBeInViewport()
      await expect
        .poll(async () => (await cameraOf(page)).scale)
        .toBeLessThanOrEqual(1)
      await expect(banner).toBeHidden()
      await expectOutlineOn(page, SOURCE_ID)
    })

    test('the cursor leaves past the edge toward an edit off screen, then comes back', async ({
      page,
    }) => {
      const { host, socket } = await openWorkflow(page)
      socket.send(editInteriorText(host, 'a lighthouse at dawn'))
      const cursor = page.getByTestId('agent-cursor-pointer')
      await expect(cursor).toBeVisible()
      const canvas = (await page.locator('.graph-canvas-panel').boundingBox())!
      const furthestRight = await trackCursorRight(page)

      socket.send(addSourceNode(host, OFF_SCREEN))

      await expect(cursor).toHaveCount(0)
      await expect(page.getByTestId('agent-edits-banner')).toBeVisible()
      expect(await furthestRight()).toBeGreaterThan(canvas.x + canvas.width)

      socket.send(editInteriorText(host, 'a lighthouse at dusk'))
      await expect(cursor).toBeVisible()
      await expect(page.getByTestId('agent-edits-banner')).toBeHidden()
    })

    test('View leaves the subgraph for an edit made outside it', async ({
      page,
    }) => {
      const { host, socket } = await openWorkflow(page)
      const nodes = new VueNodeHelpers(page)
      await nodes.enterSubgraph(HOST_ID)
      await expect(nodes.getNodeLocator(INTERIOR_ID)).toBeVisible()

      socket.send(addSourceNode(host, OFF_SCREEN))

      const banner = page.getByTestId('agent-edits-banner')
      await expect(banner).toContainText(
        'Comfy Agent is editing outside this subgraph',
      )
      await banner.getByRole('button', { name: 'View' }).click()
      await expect(nodes.getNodeLocator(SOURCE_ID)).toBeInViewport()
      await expectOutlineOn(page, SOURCE_ID)
    })

    test('clears the marks when the next update only deletes another node', async ({
      page,
    }) => {
      const { host, socket } = await openWorkflow(page)
      socket.send(addSourceNode(host, IN_VIEW))
      await expectOutlineOn(page, SOURCE_ID)

      socket.send(
        host.apply(
          [{ op: 'delete_node', node_id: HOST_ID, removed_links: [] }],
          COMFY_AGENT,
        ),
      )

      await expect(
        new VueNodeHelpers(page).getNodeLocator(HOST_ID),
      ).toHaveCount(0)
      await expect(page.getByTestId('agent-highlight-outline')).toHaveCount(0)
      await expect(page.getByTestId('agent-cursor')).toHaveCount(0)
    })

    test('sums up a turn that only deletes nodes, not counting one it added itself', async ({
      page,
    }) => {
      const { host, socket } = await openWorkflow(page)
      const nodes = new VueNodeHelpers(page)
      const remove = (node_id: number) =>
        host.apply(
          [{ op: 'delete_node', node_id, removed_links: [] }],
          COMFY_AGENT,
        )
      socket.send(addSourceNode(host, IN_VIEW))
      await expectOutlineOn(page, SOURCE_ID)

      socket.send(remove(AGENT_SUBGRAPH_CLIP_SOURCE_ID))
      socket.send(remove(AGENT_SUBGRAPH_HOST_ID))
      await expect(nodes.nodes).toHaveCount(0)
      const banner = page.getByTestId('agent-edits-banner')
      await expect(banner).toBeHidden()

      socket.send({
        type: 'agent_message_done',
        data: { message_id: MESSAGE_ID, thread_id: THREAD_ID, usage: null },
      })
      await expect(banner).toContainText('Comfy Agent removed 1 node')
      await expect(banner.getByRole('button', { name: 'View' })).toHaveCount(0)

      await banner.getByRole('button', { name: 'Close' }).click()
      await expect(banner).toBeHidden()
    })

    test('hides the marks once another chat is open', async ({ page }) => {
      const { host, socket } = await openWorkflow(page)
      socket.send(addSourceNode(host, IN_VIEW))
      await expectOutlineOn(page, SOURCE_ID)

      await new AgentPanel(page).newChatButton.click()

      await expect(page.getByTestId('agent-highlight-outline')).toHaveCount(0)
      await expect(page.getByTestId('agent-cursor')).toHaveCount(0)
      await expect(
        new VueNodeHelpers(page).getNodeLocator(SOURCE_ID),
      ).toBeVisible()
      await expect(page.getByTestId('agent-edits-banner')).toHaveCount(0)
    })

    test('brings the marks back, then sums them up, after the agent started working in another chat', async ({
      page,
    }) => {
      const { host, socket } = await openWorkflow(page)
      const agentPanel = new AgentPanel(page)
      socket.send(addSourceNode(host, IN_VIEW))
      await expectOutlineOn(page, SOURCE_ID)
      await mockAgentTurnApi(page, {
        message_id: OTHER_MESSAGE_ID,
        thread_id: OTHER_THREAD_ID,
        workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID,
      })
      await page.route('**/api/agent/threads?*', (route) =>
        route.fulfill(
          jsonRoute(agentThreadPage([agentThreadSummary(THREAD_ID, PROMPT)])),
        ),
      )

      await agentPanel.newChatButton.click()
      await agentPanel.sendMessage('Something else')
      await expect(page.getByTestId('agent-highlight-outline')).toHaveCount(0)
      await agentPanel.openChatFromHistory(PROMPT)
      await expectOutlineOn(page, SOURCE_ID)

      socket.send({
        type: 'agent_message_done',
        data: { message_id: MESSAGE_ID, thread_id: THREAD_ID, usage: null },
      })
      await expect(page.getByTestId('agent-edits-banner')).toContainText(
        'Comfy Agent edited 1 node',
      )
    })

    test('shows nothing while the flag is off', async ({ page }) => {
      const { host, socket } = await openWorkflow(page, {
        highlightEnabled: false,
      })

      socket.send(addSourceNode(host, OFF_SCREEN))

      await expect
        .poll(() =>
          page.evaluate(
            (id) =>
              window.app!.graph.nodes.some((node) => String(node.id) === id),
            SOURCE_ID,
          ),
        )
        .toBe(true)
      await expect(page.getByTestId('agent-graph-activity-bar')).toBeVisible()
      await expect(page.getByTestId('agent-edits-overlay')).toHaveCount(0)
      await expect(page.getByTestId('agent-edits-banner')).toHaveCount(0)
    })
  },
)

conversationTest.describe(
  'Agent edit summary',
  { tag: ['@cloud', '@agent', '@canvas', '@vue-nodes'] },
  () => {
    conversationTest.describe.configure({ timeout: 90_000 })
    conversationTest.use({
      conversationCase: 'agent-rec-three-sequential-adds',
      agentHighlightEnabled: true,
    })

    conversationTest(
      'a recorded turn ends in one summary that shows every edited node',
      async ({ agentConversation, page }) => {
        const added = agentConversation.addedNodeIds()
        await agentConversation.runTurns()

        const banner = page.getByTestId('agent-edits-banner')
        await expect(banner).toContainText('Comfy Agent edited 3 nodes')
        await expect(page.getByTestId('agent-highlight-outline')).toBeHidden()
        await expect(page.getByTestId('agent-graph-added-toast')).toBeHidden()
        await expect(page.getByTestId('minimap-container')).toHaveAttribute(
          'aria-label',
          'Minimap. Highlighted nodes: 3',
        )

        await banner.getByRole('button', { name: 'View' }).click()
        await expect
          .poll(() => agentConversation.nodesOutsideVisibleCanvas(added))
          .toEqual([])

        await banner.getByRole('button', { name: 'Close' }).click()
        await expect(banner).toBeHidden()
      },
    )
  },
)
