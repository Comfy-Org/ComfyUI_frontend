import assert from 'node:assert/strict'

import type { DocResetFrame } from '@comfyorg/ingest-types'
import subgraphWorkflow from '@e2e/assets/subgraphs/agent-subgraph-with-two-promoted-widgets.json' with { type: 'json' }
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest as test,
  bootAgentApp,
  mockAgentTurnApi,
  mockWorkflowPersistence,
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import {
  deleteNode,
  setNodeTitle,
} from '@e2e/fixtures/data/agent/agentRemoteApply'
import {
  AGENT_INNER_HOST_ID,
  AGENT_OUTER_SUBGRAPH_ID,
  AGENT_SUBGRAPH_CLIP_SOURCE_ID,
  AGENT_SUBGRAPH_HOST_ID,
  AGENT_SUBGRAPH_WORKFLOW_ID,
  agentSubgraphHostDoc,
  agentNestedHostWorkflow,
  agentSubgraphHostDocFor,
  agentSubgraphNodeDefs,
} from '@e2e/fixtures/data/agent/agentSubgraphFollower'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

import type { LGraphCanvas } from '@/lib/litegraph/src/LGraphCanvas'

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26084#discussion_r5060651557
// The agent deletes the only instance of a subgraph while a second view is
// inside its definition and cannot leave. The graph refuses the removal, so
// the node stays. Closing that view must replay the deletion rather than
// leave the canvas holding a node the document has deleted.

type ViewWindow = Window & {
  __stuckView?: LGraphCanvas
  __leaveAttempts?: number
}

const HOST_ID = String(AGENT_SUBGRAPH_HOST_ID)
const SOURCE_ID = String(AGENT_SUBGRAPH_CLIP_SOURCE_ID)

/** `workflow` without the subgraph host, as a new lineage would hold it. */
function withoutHost(workflow: typeof subgraphWorkflow) {
  const next = structuredClone(workflow)
  next.nodes = next.nodes.filter((node) => node.id !== AGENT_SUBGRAPH_HOST_ID)
  return next
}

/** Ids of the root nodes on the main canvas. */
function rootNodeIds(page: Page) {
  return page.evaluate(() =>
    window.app!.rootGraph.nodes.map((node) => String(node.id)).sort(),
  )
}

/** The asset with one unlinked root node beside the subgraph host. */
function workflowWithSource(): typeof subgraphWorkflow {
  const workflow = structuredClone(subgraphWorkflow)
  const root = workflow.nodes[0]
  workflow.nodes.push({
    ...structuredClone(root),
    id: AGENT_SUBGRAPH_CLIP_SOURCE_ID,
    type: 'AgentClipSource',
    title: 'Clip Source',
    pos: [40, 40],
    inputs: [],
    outputs: [{ name: 'CLIP', type: 'CLIP', links: [] }],
    widgets_values: [],
    properties: {},
  } as unknown as (typeof workflow.nodes)[number])
  workflow.last_node_id = AGENT_SUBGRAPH_CLIP_SOURCE_ID
  return workflow
}

/** Boots the agent app on `seed` and binds it to the host socket. */
async function openBoundWorkflow(
  page: Page,
  agentFlagEnabled: boolean,
  socket: AgentFollowerHostSocket,
  seed: typeof subgraphWorkflow,
) {
  await page.setViewportSize({ width: 1920, height: 1280 })
  await bootAgentApp(page, agentFlagEnabled, {
    onboardingCompleted: true,
    settings: { 'Comfy.VueNodes.Enabled': true },
    objectInfo: agentSubgraphNodeDefs,
    beforeNavigate: async (page) => {
      await mockAgentTurnApi(page, {
        message_id: '26084655-0000-4000-8000-000000000001',
        thread_id: '26084655-0000-4000-8000-000000000002',
        workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID,
      })
      await mockWorkflowPersistence(page, AGENT_SUBGRAPH_WORKFLOW_ID)
    },
  })
  await loadSeedIntoActiveTab(page, seed)
  const agentPanel = new AgentPanel(page)
  await agentPanel.open()
  await agentPanel.sendMessage('Delete the subgraph')
  await socket.waitForSubscribe()
}

/** Opens a second, input-disabled view inside the definition of the host at
 * `hostPath`, root first, whose every attempt to leave it throws. The main
 * canvas stays where it is. */
function openStuckView(page: Page, hostPath: readonly string[] = [HOST_ID]) {
  return page.evaluate((hostPath) => {
    const win = window as ViewWindow
    const root = window.app!.graph
    const element = document.createElement('canvas')
    element.width = 800
    element.height = 600
    element.style.cssText =
      'position:fixed;bottom:0;right:0;width:320px;pointer-events:none'
    document.body.append(element)
    const view = new window.LGraphCanvas!(element, root, { skip_events: true })
    for (const hostId of hostPath) {
      const host = view.graph?.nodes.find((node) => String(node.id) === hostId)
      if (!host?.isSubgraphNode()) throw new Error('Missing subgraph host')
      view.openSubgraph(host.subgraph, host)
      if (view.graph !== host.subgraph) throw new Error('View did not enter')
    }
    win.__leaveAttempts = 0
    view.setGraph = () => {
      win.__leaveAttempts = (win.__leaveAttempts ?? 0) + 1
      throw new Error('Cannot leave')
    }
    win.__stuckView = view
  }, hostPath)
}

/** Closes the second view the way a disposed canvas does. */
function closeStuckView(page: Page) {
  return page.evaluate(() => {
    const win = window as ViewWindow
    const view = win.__stuckView!
    delete (view as Partial<LGraphCanvas>).setGraph
    view.stopRendering()
    view.unbindEvents()
    view.graph?.detachCanvas(view)
    view.canvas.remove()
    delete win.__stuckView
  })
}

test.describe(
  'Agent delete refused by an open subgraph view',
  { tag: ['@cloud', '@agent', '@subgraph', '@vue-nodes'] },
  () => {
    test('the deletion is replayed when the view that refused it closes', async ({
      page,
      agentFlagEnabled,
    }) => {
      const host = agentSubgraphHostDoc()
      const socket = new AgentFollowerHostSocket(
        page,
        AGENT_SUBGRAPH_WORKFLOW_ID,
        host,
        'hold',
      )
      await socket.install()
      const nodes = new VueNodeHelpers(page)

      await test.step('open the bound workflow', async () => {
        await openBoundWorkflow(
          page,
          agentFlagEnabled,
          socket,
          subgraphWorkflow,
        )
        await expect(nodes.getNodeLocator(HOST_ID)).toBeVisible()
      })

      await test.step('a second view inside the definition refuses the agent delete', async () => {
        await openStuckView(page)
        socket.send(host.apply([deleteNode(AGENT_SUBGRAPH_HOST_ID)]))
        await expect
          .poll(() =>
            page.evaluate(() => (window as ViewWindow).__leaveAttempts),
          )
          .toBe(2)
        await expect(nodes.getNodeLocator(HOST_ID)).toBeVisible()
      })

      await test.step('closing that view replays the deletion', async () => {
        await closeStuckView(page)
        await expect(nodes.getNodeLocator(HOST_ID)).toBeHidden()
        await expect(nodes.nodes).toHaveCount(0)
      })
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26084#discussion_r5061155886
    // The refused frame also renamed another node. The user renames it again
    // while the deletion waits; the replay must not put the agent's title
    // back over a rename the host has not answered yet.
    test('replaying the deletion keeps a rename the host has not answered', async ({
      page,
      agentFlagEnabled,
    }) => {
      const seed = workflowWithSource()
      const host = agentSubgraphHostDocFor(seed)
      const socket = new AgentFollowerHostSocket(
        page,
        AGENT_SUBGRAPH_WORKFLOW_ID,
        host,
        'hold',
      )
      await socket.install()
      const nodes = new VueNodeHelpers(page)
      const source = nodes.getNodeLocator(SOURCE_ID)
      const sourceTitle = source.getByTestId('node-title')

      await test.step('open the bound workflow', async () => {
        await openBoundWorkflow(page, agentFlagEnabled, socket, seed)
        await expect(nodes.getNodeLocator(HOST_ID)).toBeVisible()
        await expect(sourceTitle).toHaveText('Clip Source')
      })

      await test.step('a frame renames the source and its delete is refused', async () => {
        await openStuckView(page)
        socket.send(
          host.apply([
            setNodeTitle(AGENT_SUBGRAPH_CLIP_SOURCE_ID, 'Agent Title'),
            deleteNode(AGENT_SUBGRAPH_HOST_ID),
          ]),
        )
        await expect(sourceTitle).toHaveText('Agent Title')
        await expect
          .poll(() =>
            page.evaluate(() => (window as ViewWindow).__leaveAttempts),
          )
          .toBe(2)
        await expect(nodes.getNodeLocator(HOST_ID)).toBeVisible()
      })

      await test.step('the user renames the source while the host holds it', async () => {
        await nodes.renameNode(SOURCE_ID, 'My Title')
        await expect(sourceTitle).toHaveText('My Title')
        await expect
          .poll(() => socket.heldClientOps().map((op) => op.op))
          .toEqual(['set_node_field'])
      })

      await test.step('the replayed deletion keeps the rename', async () => {
        await closeStuckView(page)
        await expect(nodes.getNodeLocator(HOST_ID)).toBeHidden()
        await expect(nodes.nodes).toHaveCount(1)
        await expect(sourceTitle).toHaveText('My Title')
      })

      await test.step('the host takes the rename and the title stays', async () => {
        expect(socket.releaseHeldClientOps().map((op) => op.op)).toEqual([
          'set_node_field',
        ])
        await expect
          .poll(() => socket.humanOpOutcomes().map(({ outcome }) => outcome))
          .toEqual(['applied'])
        await expect(sourceTitle).toHaveText('My Title')
      })
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26084#discussion_r5061155880
    // The document deletes a nested host, the only instance of its
    // definition, from the outer definition. A view inside that definition
    // refuses the removal, so the host stays until that view closes.
    test('a refused nested host deletion is replayed when the view closes', async ({
      page,
      agentFlagEnabled,
    }) => {
      const seed = {
        ...structuredClone(subgraphWorkflow),
        ...agentNestedHostWorkflow(),
      } as typeof subgraphWorkflow
      const host = agentSubgraphHostDocFor(seed)
      const socket = new AgentFollowerHostSocket(
        page,
        AGENT_SUBGRAPH_WORKFLOW_ID,
        host,
        'hold',
      )
      await socket.install()
      const nodes = new VueNodeHelpers(page)
      const innerHost = nodes.getNodeLocator(String(AGENT_INNER_HOST_ID))

      await test.step('open the outer definition of the bound workflow', async () => {
        await openBoundWorkflow(page, agentFlagEnabled, socket, seed)
        await page.evaluate((hostId) => {
          const { graph, canvas } = window.app!
          const outer = graph.nodes.find((node) => String(node.id) === hostId)
          if (!outer?.isSubgraphNode()) throw new Error('Missing outer host')
          canvas.openSubgraph(outer.subgraph, outer)
        }, HOST_ID)
        await expect(innerHost).toBeVisible()
      })

      await test.step('a view inside the nested definition refuses the delete', async () => {
        await openStuckView(page, [HOST_ID, String(AGENT_INNER_HOST_ID)])
        socket.send(
          host.deleteInteriorNode(AGENT_OUTER_SUBGRAPH_ID, AGENT_INNER_HOST_ID),
        )
        await expect
          .poll(() =>
            page.evaluate(() => (window as ViewWindow).__leaveAttempts),
          )
          .toBe(2)
        await expect(innerHost).toBeVisible()
      })

      await test.step('closing that view replays the deletion', async () => {
        await closeStuckView(page)
        await expect(innerHost).toBeHidden()
        await expect(nodes.nodes).toHaveCount(0)
      })
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26084#discussion_r5061456041
    // A new document lineage no longer holds the subgraph host, and a view
    // inside its definition refuses the removal. The user pastes a node the
    // host has not answered yet. Closing the view must remove only the host:
    // the paste is not something the replacement set out to remove.
    test('replaying a refused replacement keeps a node added since', async ({
      page,
      agentFlagEnabled,
    }) => {
      const seed = workflowWithSource()
      const host = agentSubgraphHostDocFor(seed)
      const nextLineage = agentSubgraphHostDocFor(withoutHost(seed), 2)
      const socket = new AgentFollowerHostSocket(
        page,
        AGENT_SUBGRAPH_WORKFLOW_ID,
        host,
        'hold',
      )
      let reset = false
      socket.answerSubscribesWith((stateVector, current) =>
        reset
          ? [nextLineage.subscribed(), nextLineage.catchUp(stateVector)]
          : [current.subscribed(), current.catchUp(stateVector)],
      )
      await socket.install()
      const nodes = new VueNodeHelpers(page)

      await test.step('open the bound workflow', async () => {
        await openBoundWorkflow(page, agentFlagEnabled, socket, seed)
        await expect(nodes.getNodeLocator(HOST_ID)).toBeVisible()
        await expect(nodes.getNodeLocator(SOURCE_ID)).toBeVisible()
      })

      await test.step('a view inside the definition refuses the new lineage', async () => {
        await openStuckView(page)
        const subscribes = socket.subscribeCount()
        reset = true
        socket.addWorkflow(AGENT_SUBGRAPH_WORKFLOW_ID, nextLineage)
        socket.send({
          type: 'doc_reset',
          data: {
            v: 1,
            workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID,
            seq: 1,
            lineage_seq: 2,
            actor: 'system:mint',
          },
        } satisfies DocResetFrame)
        await expect
          .poll(() => socket.subscribeCount())
          .toBeGreaterThan(subscribes)
        await expect
          .poll(() =>
            page.evaluate(() => (window as ViewWindow).__leaveAttempts),
          )
          .toBe(2)
        await expect(nodes.getNodeLocator(HOST_ID)).toBeVisible()
      })

      const pastedId =
        await test.step('the user pastes a copy the host holds', async () => {
          const before = await rootNodeIds(page)
          await nodes.selectNode(SOURCE_ID)
          await page.keyboard.press('ControlOrMeta+c')
          await page.locator('#graph-canvas').hover({
            position: { x: 900, y: 700 },
          })
          await page.keyboard.press('ControlOrMeta+v')
          await expect(nodes.nodes).toHaveCount(3)
          const pasted = (await rootNodeIds(page)).find(
            (id) => !before.includes(id),
          )
          assert(pasted, 'paste did not add a node')
          await expect
            .poll(() => socket.heldClientOps().map((op) => op.op))
            .toContain('add_node')
          return pasted
        })

      await test.step('closing the view removes only the host', async () => {
        await closeStuckView(page)
        await expect(nodes.getNodeLocator(HOST_ID)).toBeHidden()
        await expect(nodes.getNodeLocator(pastedId)).toBeVisible()
        await expect(nodes.getNodeLocator(SOURCE_ID)).toBeVisible()
        await expect(nodes.nodes).toHaveCount(2)
      })
    })
  },
)
