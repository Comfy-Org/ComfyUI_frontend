import assert from 'node:assert/strict'

import type { WorkflowJSON } from '@comfyorg/comfy-multi-player'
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
import { Topbar } from '@e2e/fixtures/components/Topbar'
import {
  deleteNode,
  setNodeTitle,
} from '@e2e/fixtures/data/agent/agentRemoteApply'
import {
  AGENT_SUBGRAPH_CLIP_SOURCE_ID,
  AGENT_SUBGRAPH_HOST_ID,
  AGENT_SUBGRAPH_WORKFLOW_ID,
  agentSubgraphHostDoc,
  agentSubgraphHostDocFor,
  agentSubgraphNodeDefs,
  agentSubgraphWorkflowWithSource,
} from '@e2e/fixtures/data/agent/agentSubgraphFollower'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import type { Locator, Page } from '@playwright/test'
import { expect } from '@playwright/test'

import type { LGraph } from '@/lib/litegraph/src/LGraph'
import type { LGraphCanvas } from '@/lib/litegraph/src/LGraphCanvas'
import enMessages from '@/locales/en/main.json' with { type: 'json' }

type ViewWindow = Window & {
  __stuckView?: LGraphCanvas
  __boundRoot?: LGraph
  __leaveAttempts?: number
}

const HOST_ID = String(AGENT_SUBGRAPH_HOST_ID)
const SOURCE_ID = String(AGENT_SUBGRAPH_CLIP_SOURCE_ID)
const THREAD_ID = '26084888-0000-4000-8000-000000000002'
const MESSAGE_ID = '26084888-0000-4000-8000-000000000001'

function withoutHost<T extends WorkflowJSON>(workflow: T): T {
  const next = structuredClone(workflow)
  next.nodes = next.nodes.filter((node) => node.id !== AGENT_SUBGRAPH_HOST_ID)
  return next
}

function rootNodeIds(page: Page) {
  return page.evaluate(() =>
    window.app!.rootGraph.nodes.map((node) => String(node.id)).sort(),
  )
}

async function openBoundWorkflow(
  page: Page,
  agentFlagEnabled: boolean,
  socket: AgentFollowerHostSocket,
  seed: WorkflowJSON = subgraphWorkflow,
) {
  await page.setViewportSize({ width: 1920, height: 1280 })
  await bootAgentApp(page, agentFlagEnabled, {
    onboardingCompleted: true,
    settings: { 'Comfy.VueNodes.Enabled': true },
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
  await loadSeedIntoActiveTab(page, seed)
  const agentPanel = new AgentPanel(page)
  await agentPanel.open()
  await agentPanel.sendMessage('Delete the subgraph')
  await socket.waitForSubscribe()
}

function openStuckView(page: Page) {
  return page.evaluate((hostId) => {
    const win = window as ViewWindow
    const root = window.app!.graph
    win.__boundRoot = root
    const element = document.createElement('canvas')
    element.width = 800
    element.height = 600
    element.style.cssText =
      'position:fixed;bottom:0;right:0;width:320px;pointer-events:none'
    document.body.append(element)
    const view = new window.LGraphCanvas!(element, root, { skip_events: true })
    const host = root.nodes.find((node) => String(node.id) === hostId)
    if (!host?.isSubgraphNode()) throw new Error('Missing subgraph host')
    view.openSubgraph(host.subgraph, host)
    if (view.graph !== host.subgraph) throw new Error('View did not enter')
    win.__leaveAttempts = 0
    view.setGraph = () => {
      win.__leaveAttempts = (win.__leaveAttempts ?? 0) + 1
      throw new Error('Cannot leave')
    }
    win.__stuckView = view
  }, HOST_ID)
}

function detachSideView(page: Page) {
  return page.evaluate(() => {
    const root = (window as ViewWindow).__boundRoot!
    const element = document.createElement('canvas')
    const view = new window.LGraphCanvas!(element, root, { skip_events: true })
    view.stopRendering()
    view.unbindEvents()
    root.detachCanvas(view)
  })
}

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

const leaveAttempts = (page: Page) =>
  page.evaluate(() => (window as ViewWindow).__leaveAttempts ?? 0)

async function runTwoBackgroundDetachCycles(
  page: Page,
  socket: AgentFollowerHostSocket,
  hostNode: Locator,
) {
  const topbar = new Topbar(page)
  const detachInBackgroundAndReturn = async () => {
    await expect(topbar.getTab(1).and(topbar.getActiveTab())).toBeVisible()
    const attemptsBefore = await leaveAttempts(page)
    const subscribesBefore = socket.subscribeCount()
    await detachSideView(page)
    await topbar.getTab(0).click()
    await expect(topbar.getTab(0).and(topbar.getActiveTab())).toBeVisible()
    await expect
      .poll(() => socket.subscribeCount())
      .toBeGreaterThan(subscribesBefore)
    await expect.poll(() => leaveAttempts(page)).toBeGreaterThan(attemptsBefore)
    await expect(hostNode).toBeVisible()
  }

  await test.step('cycle 1: open another tab, detach a view there, return', async () => {
    await topbar.newWorkflowButton.click()
    await expect(topbar.tabs).toHaveCount(2)
    await detachInBackgroundAndReturn()
  })

  await test.step('cycle 2: switch away again, detach a view, return', async () => {
    await topbar.getTab(1).click()
    await detachInBackgroundAndReturn()
  })
}

/**
 * A successful agent delete reported while a view inside the definition still
 * refuses it. The turn has not finished yet.
 */
async function holdRefusedDelete(page: Page, agentFlagEnabled: boolean) {
  const host = agentSubgraphHostDoc()
  const socket = new AgentFollowerHostSocket(
    page,
    AGENT_SUBGRAPH_WORKFLOW_ID,
    host,
    'hold',
  )
  await socket.install()
  const nodes = new VueNodeHelpers(page)
  const hostNode = nodes.getNodeLocator(HOST_ID)
  const panel = page.locator('#agent-panel-root')
  const notConfirmed = panel.getByRole('button', {
    name: enMessages.agent.workedNotConfirmedOnCanvas,
    exact: true,
  })
  const worked = panel.getByRole('button', {
    name: new RegExp(`^${enMessages.agent.worked}(?: for .+)?$`),
  })

  await openBoundWorkflow(page, agentFlagEnabled, socket)
  await expect(hostNode).toBeVisible()
  await openStuckView(page)

  const deletion = host.apply([deleteNode(AGENT_SUBGRAPH_HOST_ID)])
  const opIds = deletion.data.op_ids
  assert(
    Array.isArray(opIds) && opIds.length > 0,
    'delete frame carried no op_ids',
  )
  socket.send(deletion)
  await expect.poll(() => leaveAttempts(page)).toBe(2)
  await expect(hostNode).toBeVisible()

  socket.send({
    type: 'agent_tool_call',
    data: {
      tool_call_id: 'call-delete-host',
      tool_name: 'delete_node',
      status: 'success',
      duration_ms: 90,
      workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID,
      op_ids: opIds,
      thread_id: THREAD_ID,
      message_id: MESSAGE_ID,
    },
  })
  const finishTurn = async () => {
    socket.send({
      type: 'agent_message_done',
      data: { thread_id: THREAD_ID, message_id: MESSAGE_ID, usage: null },
    })
    await socket.waitForDelivery()
  }
  return { nodes, hostNode, notConfirmed, worked, finishTurn }
}

/**
 * A successful agent delete whose turn has finished while a view inside the
 * definition still refuses it, so the panel shows it as not yet confirmed.
 */
async function holdUnconfirmedDelete(page: Page, agentFlagEnabled: boolean) {
  const held = await holdRefusedDelete(page, agentFlagEnabled)
  await held.finishTurn()
  await expect(held.notConfirmed).toBeVisible()
  return held
}

test.describe(
  'Agent delete refused by a view, with a detach while the workflow is inactive',
  { tag: ['@cloud', '@agent', '@subgraph', '@vue-nodes'] },
  () => {
    test('closing the refusing view after two background detaches replays the deletion', async ({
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
      const nodes = new VueNodeHelpers(page)
      const hostNode = nodes.getNodeLocator(HOST_ID)

      await test.step('open the bound workflow', async () => {
        await openBoundWorkflow(page, agentFlagEnabled, socket)
        await expect(hostNode).toBeVisible()
      })

      await test.step('a view inside the definition refuses the agent delete', async () => {
        await openStuckView(page)
        socket.send(host.apply([deleteNode(AGENT_SUBGRAPH_HOST_ID)]))
        await expect.poll(() => leaveAttempts(page)).toBe(2)
        await expect(hostNode).toBeVisible()
      })

      await runTwoBackgroundDetachCycles(page, socket, hostNode)

      await test.step('closing the refusing view replays the deletion', async () => {
        await closeStuckView(page)
        await expect(hostNode).toBeHidden()
        await expect(nodes.nodes).toHaveCount(0)
      })
    })

    test('the delete tool call settles as confirmed once the replayed deletion lands', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120_000)
      const held = await holdUnconfirmedDelete(page, agentFlagEnabled)

      await closeStuckView(page)
      await expect(held.hostNode).toBeHidden()
      await expect(held.worked).toBeVisible({ timeout: 10_000 })
      await expect(held.notConfirmed).toHaveCount(0)
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26084
    test('the delete tool call settles as confirmed after returning to the original tab', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120_000)
      const held = await holdUnconfirmedDelete(page, agentFlagEnabled)
      const topbar = new Topbar(page)

      await test.step('open another workflow and return while the view still refuses', async () => {
        await topbar.newWorkflowButton.click()
        await expect(topbar.getTab(1).and(topbar.getActiveTab())).toBeVisible()
        const attempts = await leaveAttempts(page)
        await topbar.getTab(0).click()
        await expect(topbar.getTab(0).and(topbar.getActiveTab())).toBeVisible()
        await expect.poll(() => leaveAttempts(page)).toBeGreaterThan(attempts)
        await expect(held.hostNode).toBeVisible()
        await expect(held.notConfirmed).toBeVisible()
      })

      await test.step('closing the refusing view confirms the deletion', async () => {
        await closeStuckView(page)
        await expect(held.hostNode).toBeHidden()
        await expect(held.nodes.nodes).toHaveCount(0)
        await expect(held.worked).toBeVisible({ timeout: 10_000 })
        await expect(held.notConfirmed).toHaveCount(0)
      })
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26118
    test('the delete tool call settles as confirmed when its turn finished on another tab', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120_000)
      const held = await holdRefusedDelete(page, agentFlagEnabled)
      const topbar = new Topbar(page)

      // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26118#discussion_r5064725173
      // The page must have handled the end of the turn before the user goes
      // back, or this repeats the foreground case.
      await test.step('the turn finishes while another workflow is open', async () => {
        await topbar.newWorkflowButton.click()
        await expect(topbar.getTab(1).and(topbar.getActiveTab())).toBeVisible()
        await held.finishTurn()
      })

      await test.step('returning shows the deletion still waiting for the canvas', async () => {
        const attempts = await leaveAttempts(page)
        await topbar.getTab(0).click()
        await expect(topbar.getTab(0).and(topbar.getActiveTab())).toBeVisible()
        await expect.poll(() => leaveAttempts(page)).toBeGreaterThan(attempts)
        await expect(held.hostNode).toBeVisible()
        await expect(held.notConfirmed).toBeVisible()
        await expect(new AgentPanel(page).stopButton).toHaveCount(0)
      })

      await test.step('closing the refusing view confirms the deletion', async () => {
        await closeStuckView(page)
        await expect(held.hostNode).toBeHidden()
        await expect(held.nodes.nodes).toHaveCount(0)
        await expect(held.worked).toBeVisible({ timeout: 10_000 })
        await expect(held.notConfirmed).toHaveCount(0)
      })
    })

    test('two background detaches keep a node pasted while a replacement waits', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120_000)
      const seed = agentSubgraphWorkflowWithSource()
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
      const hostNode = nodes.getNodeLocator(HOST_ID)

      await test.step('open the bound workflow', async () => {
        await openBoundWorkflow(page, agentFlagEnabled, socket, seed)
        await expect(hostNode).toBeVisible()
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
        await expect.poll(() => leaveAttempts(page)).toBe(2)
        await expect(hostNode).toBeVisible()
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

      await runTwoBackgroundDetachCycles(page, socket, hostNode)

      await test.step('closing the view removes only the host', async () => {
        await expect(nodes.getNodeLocator(pastedId)).toBeVisible()
        await closeStuckView(page)
        await expect(hostNode).toBeHidden()
        await expect(nodes.getNodeLocator(pastedId)).toBeVisible()
        await expect(nodes.getNodeLocator(SOURCE_ID)).toBeVisible()
        await expect(nodes.nodes).toHaveCount(2)
      })
    })

    test('two background detaches keep a rename the host has not answered', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120_000)
      const seed = agentSubgraphWorkflowWithSource()
      const host = agentSubgraphHostDocFor(seed)
      const socket = new AgentFollowerHostSocket(
        page,
        AGENT_SUBGRAPH_WORKFLOW_ID,
        host,
        'hold',
      )
      await socket.install()
      const nodes = new VueNodeHelpers(page)
      const hostNode = nodes.getNodeLocator(HOST_ID)
      const sourceTitle = nodes
        .getNodeLocator(SOURCE_ID)
        .getByTestId('node-title')

      await test.step('open the bound workflow', async () => {
        await openBoundWorkflow(page, agentFlagEnabled, socket, seed)
        await expect(hostNode).toBeVisible()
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
        await expect.poll(() => leaveAttempts(page)).toBe(2)
        await expect(hostNode).toBeVisible()
      })

      await test.step('the user renames the source while the host holds it', async () => {
        await nodes.renameNode(SOURCE_ID, 'My Title')
        await expect(sourceTitle).toHaveText('My Title')
        await expect
          .poll(() => socket.heldClientOps().map((op) => op.op))
          .toEqual(['set_node_field'])
      })

      await runTwoBackgroundDetachCycles(page, socket, hostNode)

      await test.step('the replayed deletion keeps the rename', async () => {
        await expect(sourceTitle).toHaveText('My Title')
        await closeStuckView(page)
        await expect(hostNode).toBeHidden()
        await expect(nodes.nodes).toHaveCount(1)
        await expect(sourceTitle).toHaveText('My Title')
      })

      await test.step('the host takes the rename and the title stays', async () => {
        expect(socket.releaseHeldClientOps().map((op) => op.op)).toEqual([
          'set_node_field',
        ])
        expect(socket.heldClientOps()).toEqual([])
        await expect
          .poll(() => socket.humanOpOutcomes().map(({ outcome }) => outcome))
          .toEqual(['applied'])
        await expect(sourceTitle).toHaveText('My Title')
      })
    })
  },
)

test.describe(
  'Agent title after the document takes a pending rename',
  { tag: ['@cloud', '@agent', '@subgraph', '@vue-nodes'] },
  () => {
    test('a later agent rename lands before the host answers the rename', async ({
      page,
      agentFlagEnabled,
    }) => {
      const seed = agentSubgraphWorkflowWithSource()
      const host = agentSubgraphHostDocFor(seed)
      const socket = new AgentFollowerHostSocket(
        page,
        AGENT_SUBGRAPH_WORKFLOW_ID,
        host,
        'hold',
      )
      await socket.install()
      const nodes = new VueNodeHelpers(page)
      const sourceTitle = nodes
        .getNodeLocator(SOURCE_ID)
        .getByTestId('node-title')
      const hostTitle = nodes.getNodeLocator(HOST_ID).getByTestId('node-title')

      await test.step('open the bound workflow', async () => {
        await openBoundWorkflow(page, agentFlagEnabled, socket, seed)
        await expect(sourceTitle).toHaveText('Clip Source')
      })

      await test.step('the user renames the source while the host holds it', async () => {
        await nodes.renameNode(SOURCE_ID, 'My Title')
        await expect(sourceTitle).toHaveText('My Title')
        await expect
          .poll(() => socket.heldClientOps().map((op) => op.op))
          .toEqual(['set_node_field'])
      })

      await test.step('the host folds the rename into its own frame', async () => {
        socket.send(
          socket.judgeHeldClientOpsDeferringResults([
            setNodeTitle(AGENT_SUBGRAPH_HOST_ID, 'Folded Host'),
          ]),
        )
        await expect(hostTitle).toHaveText('Folded Host')
        await expect(sourceTitle).toHaveText('My Title')
      })

      await test.step('a later agent rename lands while the answer is out', async () => {
        socket.send(
          host.apply([
            setNodeTitle(AGENT_SUBGRAPH_CLIP_SOURCE_ID, 'Agent Title'),
          ]),
        )
        await expect(sourceTitle).toHaveText('Agent Title')
      })

      await test.step('the answer arrives and the agent title stays', async () => {
        expect(socket.sendDeferredResults()).toBe(1)
        await expect(sourceTitle).toHaveText('Agent Title')
      })
    })
  },
)
