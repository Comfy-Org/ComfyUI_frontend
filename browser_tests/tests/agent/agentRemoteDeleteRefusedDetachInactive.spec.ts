import assert from 'node:assert/strict'

import type { WorkflowJSON } from '@comfyorg/comfy-multi-player'
import type {
  AgentMessage,
  DocResetFrame,
  WorkflowResponse,
} from '@comfyorg/ingest-types'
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
import {
  agentThreadPage,
  agentThreadSummary,
} from '@e2e/fixtures/data/agent/agentThreadList'
import { WEB_SESSION } from '@e2e/fixtures/data/webSession'
import { agentStorageScope } from '@e2e/fixtures/utils/agentStorageScope'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import type { Locator, Page } from '@playwright/test'
import { expect } from '@playwright/test'

import type { LGraph } from '@/lib/litegraph/src/LGraph'
import type { LGraphCanvas } from '@/lib/litegraph/src/LGraphCanvas'
import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'
import { STALE_AFTER_MS } from '@/workbench/extensions/agent/crdt/lifecycleTiming'

type ViewWindow = Window & {
  __stuckView?: LGraphCanvas
  __boundRoot?: LGraph
  __leaveAttempts?: number
}

// Mirrors LATE_CANVAS_CONFIRMATION_MS in agentEventTransport.ts.
const LATE_CANVAS_CONFIRMATION_MS = 10 * 60_000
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

interface TurnIds {
  threadId: string
  messageId: string
}

const BOUND_TURN: TurnIds = { threadId: THREAD_ID, messageId: MESSAGE_ID }

async function openBoundWorkflow(
  page: Page,
  agentFlagEnabled: boolean,
  socket: AgentFollowerHostSocket,
  seed: WorkflowJSON = subgraphWorkflow,
  ids: TurnIds = BOUND_TURN,
  routeHistory?: (page: Page) => Promise<void>,
) {
  await page.setViewportSize({ width: 1920, height: 1280 })
  await bootAgentApp(page, agentFlagEnabled, {
    onboardingCompleted: true,
    settings: { 'Comfy.VueNodes.Enabled': true },
    objectInfo: agentSubgraphNodeDefs,
    beforeNavigate: async (page) => {
      await mockAgentTurnApi(page, {
        message_id: ids.messageId,
        thread_id: ids.threadId,
        workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID,
      })
      await routeHistory?.(page)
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

/** An unrelated host edit: an unlinked root node the agent did not touch. */
function addUnrelatedSource(held: {
  socket: AgentFollowerHostSocket
  host: ReturnType<typeof agentSubgraphHostDoc>
}) {
  held.socket.send(
    held.host.apply([
      {
        op: 'add_node',
        node_id: AGENT_SUBGRAPH_CLIP_SOURCE_ID,
        class_type: 'AgentClipSource',
        pos: [40, 300],
        node: {
          id: AGENT_SUBGRAPH_CLIP_SOURCE_ID,
          type: 'AgentClipSource',
          pos: [40, 300],
          size: [180, 80],
          inputs: [],
          outputs: [{ name: 'CLIP', type: 'CLIP', links: [] }],
        },
      },
    ]),
  )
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

/** The visible "confirmed on your canvas" line in the expanded trace. */
function canvasConfirmation(page: Page) {
  return page
    .getByTestId('agent-activity-trace')
    .getByText(enMessages.agent.canvasConfirmed, { exact: true })
}

/**
 * A successful agent delete reported while a view inside the definition still
 * refuses it. The turn has not finished yet.
 */
async function holdRefusedDelete(
  page: Page,
  agentFlagEnabled: boolean,
  ids: TurnIds = BOUND_TURN,
  routeHistory?: (page: Page) => Promise<void>,
  beforeToolCall?: () => Promise<void>,
  wrongOperation = false,
) {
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

  await openBoundWorkflow(
    page,
    agentFlagEnabled,
    socket,
    subgraphWorkflow,
    ids,
    routeHistory,
  )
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
  await beforeToolCall?.()

  socket.send({
    type: 'agent_tool_call',
    data: {
      tool_call_id: 'call-delete-host',
      tool_name: 'delete_node',
      status: 'success',
      duration_ms: 90,
      workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID,
      op_ids: wrongOperation ? ['11111111111111111111111111111111'] : opIds,
      thread_id: ids.threadId,
      message_id: ids.messageId,
    },
  })
  const finishTurn = async () => {
    socket.send({
      type: 'agent_message_done',
      data: { thread_id: ids.threadId, message_id: ids.messageId, usage: null },
    })
    await socket.waitForDelivery()
  }
  return { nodes, hostNode, notConfirmed, worked, finishTurn, socket, host }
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

/**
 * A finished turn's delete is refused by a view while its canvas wait goes
 * stale in the foreground, then an unrelated host edit lands first.
 */
async function staleDeleteAfterUnrelatedUpdate(
  page: Page,
  agentFlagEnabled: boolean,
) {
  // Installed once the app is up: a fake clock during boot stalls the
  // fixture, and the canvas wait's timer starts with the tool call.
  const held = await holdRefusedDelete(
    page,
    agentFlagEnabled,
    BOUND_TURN,
    undefined,
    () => page.clock.install(),
  )
  const source = held.nodes.getNodeLocator(SOURCE_ID)

  await test.step('the turn finishes and the wait goes stale in the foreground', async () => {
    await held.finishTurn()
    await page.clock.fastForward(STALE_AFTER_MS + 1)
    await expect(held.notConfirmed).toBeVisible()
    await expect(held.hostNode).toBeVisible()
  })

  await test.step('an unrelated update from the host lands first', async () => {
    addUnrelatedSource(held)
    await expect(source).toBeVisible()
    await expect(held.hostNode).toBeVisible()
    await expect(held.notConfirmed).toBeVisible()
  })

  return { ...held, source }
}

async function expectDeletionLandsAsWorked(
  page: Page,
  held: Awaited<ReturnType<typeof staleDeleteAfterUnrelatedUpdate>>,
) {
  await test.step('closing the view lands the deletion and clears the warning', async () => {
    await closeStuckView(page)
    await expect(held.hostNode).toBeHidden()
    await expect(held.source).toBeVisible()
    await expect(held.nodes.nodes).toHaveCount(1)
    await expect(held.worked).toBeVisible({ timeout: 10_000 })
    await expect(held.notConfirmed).toHaveCount(0)
  })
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

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26118#discussion_r5066672938
    test('a deletion after an unrelated update, once the wait went stale, reads as worked', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120_000)
      const held = await staleDeleteAfterUnrelatedUpdate(page, agentFlagEnabled)

      await expectDeletionLandsAsWorked(page, held)
    })

    test('a deletion after an unrelated update and a tab switch, once the wait went stale, reads as worked', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120_000)
      const held = await staleDeleteAfterUnrelatedUpdate(page, agentFlagEnabled)
      const topbar = new Topbar(page)

      await test.step('open another workflow and return', async () => {
        await topbar.newWorkflowButton.click()
        await expect(topbar.getTab(1).and(topbar.getActiveTab())).toBeVisible()
        const attempts = await leaveAttempts(page)
        await topbar.getTab(0).click()
        await expect(topbar.getTab(0).and(topbar.getActiveTab())).toBeVisible()
        await expect.poll(() => leaveAttempts(page)).toBeGreaterThan(attempts)
        await expect(held.hostNode).toBeVisible()
        await expect(held.notConfirmed).toBeVisible()
      })

      await expectDeletionLandsAsWorked(page, held)
    })

    test('a deletion after the late confirmation window stays not confirmed', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120_000)
      const held = await holdRefusedDelete(
        page,
        agentFlagEnabled,
        BOUND_TURN,
        undefined,
        () => page.clock.install(),
      )

      await held.finishTurn()
      await page.clock.fastForward(STALE_AFTER_MS + 1)
      addUnrelatedSource(held)
      await expect(held.nodes.getNodeLocator(SOURCE_ID)).toBeVisible()
      await page.clock.fastForward(LATE_CANVAS_CONFIRMATION_MS)

      await closeStuckView(page)
      await expect(held.hostNode).toBeHidden()
      await expect(held.nodes.nodes).toHaveCount(1)
      await expect(held.notConfirmed).toBeVisible()
      await expect(held.worked).toHaveCount(0)
    })

    // Regression for https://github.com/Comfy-Org/ComfyUI_frontend/pull/26084
    test('returning with the refusing view still open, then closing it, replays the deletion', async ({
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
      const topbar = new Topbar(page)

      await test.step('a view inside the definition refuses the agent delete', async () => {
        await openBoundWorkflow(page, agentFlagEnabled, socket)
        await expect(hostNode).toBeVisible()
        await openStuckView(page)
        socket.send(host.apply([deleteNode(AGENT_SUBGRAPH_HOST_ID)]))
        await expect.poll(() => leaveAttempts(page)).toBe(2)
        await expect(hostNode).toBeVisible()
      })

      await test.step('switching away and back retries while the view still refuses', async () => {
        await topbar.newWorkflowButton.click()
        await expect(topbar.tabs).toHaveCount(2)
        await expect(topbar.getTab(1).and(topbar.getActiveTab())).toBeVisible()
        const attemptsBefore = await leaveAttempts(page)
        const subscribesBefore = socket.subscribeCount()
        await topbar.getTab(0).click()
        await expect(topbar.getTab(0).and(topbar.getActiveTab())).toBeVisible()
        await expect
          .poll(() => socket.subscribeCount())
          .toBeGreaterThan(subscribesBefore)
        await expect
          .poll(() => leaveAttempts(page))
          .toBeGreaterThan(attemptsBefore)
        await expect(hostNode).toBeVisible()
      })

      await test.step('closing the view replays the deletion', async () => {
        await closeStuckView(page)
        await expect(hostNode).toBeHidden()
        await expect(nodes.nodes).toHaveCount(0)
      })
    })

    test('two background detaches keep a node pasted while a replacement waits', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120_000)
      const seed = agentSubgraphWorkflowWithSource()
      const host = agentSubgraphHostDocFor(seed)
      const nextLineage = agentSubgraphHostDocFor(withoutHost(seed), {
        lineageSeq: 2,
      })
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

// The server's turn id differs from the message id the send returned, and
// the user row has its own id, so the reopened row is keyed differently from
// the live turn that recorded the verdict.
const PRUNED_TURN: TurnIds = {
  threadId: '26118636-0000-4000-8000-000000000002',
  messageId: '26118636-0000-4000-8000-00000000a001',
}
const PRUNED_SERVER_TURN_ID = '26118636-0000-4000-8000-00000000b002'
const PRUNED_USER_ROW_ID = '26118636-0000-4000-8000-00000000c003'
const PRUNED_CHAT_TITLE = 'Delete the subgraph'

function prunedTurnHistory(): AgentMessage[] {
  const base = {
    thread_id: PRUNED_TURN.threadId,
    turn_id: PRUNED_SERVER_TURN_ID,
    status: 'complete',
    workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID,
  } as const
  return [
    {
      ...base,
      id: PRUNED_USER_ROW_ID,
      seq: 1,
      role: 'user',
      content: { text: PRUNED_CHAT_TITLE },
    },
    {
      ...base,
      id: PRUNED_TURN.messageId,
      seq: 2,
      role: 'assistant',
      content: {
        text: 'Deleted the subgraph.',
        tool_calls: [
          {
            id: 'call-delete-host',
            tool_call_id: 'call-delete-host',
            tool_name: 'delete_node',
            status: 'success',
          },
        ],
      },
    },
  ]
}

/** Serves the finished turn from the server once `served` is set. */
function serverHistoryRoute() {
  const state = { served: false }
  const route = async (page: Page) => {
    // History checks the draft by id. A 404 here marks the target unavailable
    // and detaches the follower before the refusing view can close.
    const workflow: WorkflowResponse = {
      id: AGENT_SUBGRAPH_WORKFLOW_ID,
      name: 'Unsaved Workflow',
      created_at: '2026-09-01T00:00:00Z',
      updated_at: '2026-09-01T00:00:00Z',
      created_by: 'test-user-e2e',
      latest_version: 1,
    }
    await page.route(`**/api/workflows/${workflow.id}`, (r) =>
      r.fulfill(jsonRoute(workflow)),
    )
    await page.route('**/api/agent/threads?*', (r) =>
      r.fulfill(
        jsonRoute(
          agentThreadPage(
            state.served
              ? [
                  agentThreadSummary(PRUNED_TURN.threadId, PRUNED_CHAT_TITLE, {
                    message_count: 2,
                    workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID,
                  }),
                ]
              : [],
          ),
        ),
      ),
    )
    await page.route(
      `**/api/agent/threads/${PRUNED_TURN.threadId}/messages`,
      async (r) => {
        if (r.request().method() !== 'GET' || !state.served) return r.fallback()
        await r.fulfill(jsonRoute(prunedTurnHistory()))
      },
    )
  }
  return { state, route }
}

function knownChatHasLocalTurns(page: Page, threadId: string) {
  return page.evaluate((id) => {
    const stores =
      document.getElementById('vue-app')?.__vue_app__?.config.globalProperties
        .$pinia._s
    const conversation = stores?.get('agentConversation')
    if (!conversation) throw new Error('Missing agent conversation store')
    return conversation.recallKnownChat(id)?.hasLocalTurns ?? null
  }, threadId)
}

function accountResets(page: Page) {
  return page.evaluate(
    () =>
      (window as Window & { __accountResets?: number }).__accountResets ?? 0,
  )
}

function countAccountResets(page: Page) {
  return page.evaluate(() => {
    const stores =
      document.getElementById('vue-app')?.__vue_app__?.config.globalProperties
        .$pinia._s
    const conversation = stores?.get('agentConversation')
    if (!conversation) throw new Error('Missing agent conversation store')
    const win = window as Window & { __accountResets?: number }
    win.__accountResets = 0
    conversation.$onAction(({ name }: { name: string }) => {
      if (name === 'resetForAccountChange')
        win.__accountResets = (win.__accountResets ?? 0) + 1
    })
  })
}

async function switchAccount(page: Page) {
  await page.route('**/api/agent/identity', (route) =>
    route.fulfill(
      jsonRoute({ workspace_id: 'ws-personal', user_id: 'account-b' }),
    ),
  )
  await page.evaluate(
    ({ session, accountBCoachSeenKey }) => {
      const stores =
        document.getElementById('vue-app')?.__vue_app__?.config.globalProperties
          .$pinia._s
      const auth = stores?.get('auth')
      const web = stores?.get('cloudWebSession')
      if (!auth || !web) throw new Error('Missing Cloud auth stores')
      localStorage.setItem(accountBCoachSeenKey, 'true')
      auth.currentUser = null
      web.state = { phase: 'signed_out' }
      web.state = { phase: 'signed_in', session }
    },
    {
      session: {
        ...WEB_SESSION,
        user: { ...WEB_SESSION.user, id: 'account-b' },
      },
      accountBCoachSeenKey: StorageKeys.agentOnboarded(
        agentStorageScope('personal', 'account-b'),
      ),
    },
  )
}

/**
 * The turn finishes while a view still refuses its delete, then the user
 * starts a new chat. Reading the left chat back from the server replaces its
 * local turn before the canvas has answered.
 */
async function pruneHeldTurn(
  page: Page,
  agentFlagEnabled: boolean,
  leaveBy: 'new-chat' | 'other-tab',
  beforeToolCall?: () => Promise<void>,
) {
  const history = serverHistoryRoute()
  const held = await holdRefusedDelete(
    page,
    agentFlagEnabled,
    PRUNED_TURN,
    history.route,
    beforeToolCall,
  )
  const agentPanel = new AgentPanel(page)
  await held.finishTurn()
  await expect(held.notConfirmed).toBeVisible()

  history.state.served = true
  const warmed = page.waitForResponse(
    (response) =>
      response.request().method() === 'GET' &&
      response
        .url()
        .includes(`/api/agent/threads/${PRUNED_TURN.threadId}/messages`),
  )
  if (leaveBy === 'new-chat') await agentPanel.newChatButton.click()
  else {
    const topbar = new Topbar(page)
    await topbar.newWorkflowButton.click()
    await expect(topbar.getTab(1).and(topbar.getActiveTab())).toBeVisible()
  }
  await warmed
  await expect
    .poll(() => knownChatHasLocalTurns(page, PRUNED_TURN.threadId))
    .toBe(false)
  await expect(held.notConfirmed).toHaveCount(0)
  if (leaveBy === 'new-chat') await expect(held.hostNode).toBeVisible()
  return { ...held, agentPanel }
}

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26118#discussion_r5064725177
test.describe(
  'Agent canvas verdict that lands after server history replaced the turn',
  { tag: ['@cloud', '@agent', '@subgraph', '@vue-nodes'] },
  () => {
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26118#discussion_r5067169992
    for (const operation of [
      { name: 'matching', wrong: false, verdict: 'worked', confirmations: 1 },
      { name: 'wrong', wrong: true, verdict: 'notConfirmed', confirmations: 0 },
    ] as const) {
      test(`missed socket event, late delete with ${operation.name} operation`, async ({
        page,
        agentFlagEnabled,
      }) => {
        test.setTimeout(120_000)
        const history = serverHistoryRoute()
        const held = await holdRefusedDelete(
          page,
          agentFlagEnabled,
          PRUNED_TURN,
          history.route,
          () => page.clock.install(),
          operation.wrong,
        )
        const panel = new AgentPanel(page)
        await held.socket.waitForDelivery()
        const count = held.socket.connectionCount()
        await held.socket.disconnect()
        await expect
          .poll(() => held.socket.connectionCount(), { timeout: 15000 })
          .toBeGreaterThan(count)
        history.state.served = true
        await held.finishTurn()
        await expect(held.notConfirmed).toBeVisible()
        await page.clock.fastForward(STALE_AFTER_MS + 1)
        const recovered = panel.root.getByText('Deleted the subgraph.', {
          exact: true,
        })
        await expect(recovered).toBeVisible()
        await expect(held.hostNode).toBeVisible()
        await closeStuckView(page)
        await expect(held.hostNode).toBeHidden()
        const verdict = held[operation.verdict]
        await expect(verdict).toBeVisible()
        await expect(recovered).toBeVisible()
        await panel.newChatButton.click()
        await expect(recovered).toHaveCount(0)
        await panel.openChatFromHistory(PRUNED_CHAT_TITLE)
        await expect(recovered).toBeVisible()
        await expect(verdict).toBeVisible()
        // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26118#discussion_r5066221704
        // Keyboard only: the confirmation must be visible text in the trace,
        // not a hover tooltip.
        await verdict.press('Enter')
        const trace = page.getByTestId('agent-activity-trace')
        await expect(trace).toBeVisible()
        await expect(
          trace.getByRole('listitem').filter({
            has: page.getByText(enMessages.agent.canvasConfirmed, {
              exact: true,
            }),
          }),
        ).toHaveCount(operation.confirmations)
        await expect(
          canvasConfirmation(page).filter({ visible: true }),
        ).toHaveCount(operation.confirmations)
        await expect(verdict).toBeVisible()
      })
    }

    test('a deletion confirmed after the turn was replaced reads as worked on reopening', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120_000)
      // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26118#discussion_r5065566959
      const held = await pruneHeldTurn(
        page,
        agentFlagEnabled,
        'other-tab',
        () => page.clock.install(),
      )
      const topbar = new Topbar(page)

      await test.step('back on the workflow, the refusing view closes and the deletion lands', async () => {
        const attempts = await leaveAttempts(page)
        await topbar.getTab(0).click()
        await expect(topbar.getTab(0).and(topbar.getActiveTab())).toBeVisible()
        await expect.poll(() => leaveAttempts(page)).toBeGreaterThan(attempts)
        await closeStuckView(page)
        await expect(held.hostNode).toBeHidden()
        await expect(held.nodes.nodes).toHaveCount(0)
      })

      await test.step('reopening the chat from history shows the deletion as worked', async () => {
        await held.agentPanel.newChatButton.click()
        await expect(held.worked).toHaveCount(0)
        await held.agentPanel.openChatFromHistory(PRUNED_CHAT_TITLE)
        await expect(held.worked).toBeVisible({ timeout: 10_000 })
        await expect(held.notConfirmed).toHaveCount(0)
      })

      await test.step('the worked verdict outlasts the canvas wait going stale', async () => {
        await page.clock.fastForward(STALE_AFTER_MS + 1)
        await expect(held.worked).toBeVisible()
        await expect(held.notConfirmed).toHaveCount(0)
      })

      await test.step('a second history reopen retains the canvas confirmation', async () => {
        await held.agentPanel.newChatButton.click()
        await expect(held.worked).toHaveCount(0)
        await held.agentPanel.openChatFromHistory(PRUNED_CHAT_TITLE)
        await held.worked.click()
        await expect(canvasConfirmation(page)).toBeVisible()
      })
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26118#discussion_r5065380547
    test('a reopened deletion with no canvas verdict yet reads as worked until the wait goes stale', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120_000)
      const held = await pruneHeldTurn(
        page,
        agentFlagEnabled,
        'other-tab',
        () => page.clock.install(),
      )
      const topbar = new Topbar(page)

      await test.step('back on the workflow, the view still refuses the deletion', async () => {
        const attempts = await leaveAttempts(page)
        await topbar.getTab(0).click()
        await expect(topbar.getTab(0).and(topbar.getActiveTab())).toBeVisible()
        await expect.poll(() => leaveAttempts(page)).toBeGreaterThan(attempts)
        await expect(held.hostNode).toBeVisible()
      })

      await test.step('reopening the chat shows the server copy as worked', async () => {
        await held.agentPanel.newChatButton.click()
        await expect(held.worked).toHaveCount(0)
        await held.agentPanel.openChatFromHistory(PRUNED_CHAT_TITLE)
        await expect(held.worked).toBeVisible({ timeout: 10_000 })
        await expect(held.notConfirmed).toHaveCount(0)
      })

      await held.worked.click()
      const trace = page.getByTestId('agent-activity-trace')
      await expect(trace).toBeVisible()
      await expect(
        canvasConfirmation(page).filter({ visible: true }),
      ).toHaveCount(0)

      await test.step('once the wait goes stale the same row reads not confirmed', async () => {
        await page.clock.fastForward(STALE_AFTER_MS + 1)
        await expect(held.notConfirmed).toBeVisible()
        await expect(held.worked).toHaveCount(0)
        await expect(held.hostNode).toBeVisible()
      })
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26118#discussion_r5066221694
    test('a deletion that lands after the canvas wait went stale reads as worked, also on reopening', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120_000)
      const held = await pruneHeldTurn(
        page,
        agentFlagEnabled,
        'other-tab',
        () => page.clock.install(),
      )
      const topbar = new Topbar(page)

      await test.step('back on the workflow, the reopened chat waits on the refusing view', async () => {
        const attempts = await leaveAttempts(page)
        await topbar.getTab(0).click()
        await expect(topbar.getTab(0).and(topbar.getActiveTab())).toBeVisible()
        await expect.poll(() => leaveAttempts(page)).toBeGreaterThan(attempts)
        await held.agentPanel.newChatButton.click()
        await held.agentPanel.openChatFromHistory(PRUNED_CHAT_TITLE)
        await expect(held.worked).toBeVisible({ timeout: 10_000 })
        await expect(
          page.getByText(enMessages.agent.targetWorkflowUnavailable),
        ).toBeHidden()
      })

      await test.step('the wait goes stale while the view still refuses', async () => {
        await page.clock.fastForward(STALE_AFTER_MS + 1)
        await expect(held.notConfirmed).toBeVisible()
        await expect(held.hostNode).toBeVisible()
      })

      await test.step('closing the view lands the deletion and clears the warning', async () => {
        await closeStuckView(page)
        await expect(held.hostNode).toBeHidden()
        await expect(held.nodes.nodes).toHaveCount(0)
        await expect(held.worked).toBeVisible()
        await expect(held.notConfirmed).toHaveCount(0)
      })

      await test.step('reopening the chat from history keeps the canvas confirmation', async () => {
        await held.agentPanel.newChatButton.click()
        await expect(held.worked).toHaveCount(0)
        await held.agentPanel.openChatFromHistory(PRUNED_CHAT_TITLE)
        await expect(held.worked).toBeVisible({ timeout: 10_000 })
        await expect(held.notConfirmed).toHaveCount(0)
        await held.worked.click()
        await expect(canvasConfirmation(page)).toBeVisible()
      })
    })

    test('a deletion the canvas never took stays not confirmed on reopening, until the account changes', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120_000)
      // Installed once the app is up: the canvas wait's timer starts with
      // the tool call, and a fake clock during boot stalls the fixture.
      const held = await pruneHeldTurn(page, agentFlagEnabled, 'new-chat', () =>
        page.clock.install(),
      )

      await test.step('the canvas wait goes stale while the view still refuses', async () => {
        await page.clock.fastForward(STALE_AFTER_MS + 1)
        await expect(held.hostNode).toBeVisible()
      })

      await test.step('reopening the chat shows the deletion as not confirmed', async () => {
        await held.agentPanel.openChatFromHistory(PRUNED_CHAT_TITLE)
        await expect(held.notConfirmed).toBeVisible({ timeout: 10_000 })
      })

      // The chat is left first: an account change while it is open already
      // discards it with the open conversation.
      await test.step('after an account change the chat shows only the server copy', async () => {
        await held.agentPanel.newChatButton.click()
        await expect(held.notConfirmed).toHaveCount(0)
        await countAccountResets(page)
        await switchAccount(page)
        await expect.poll(() => accountResets(page)).toBeGreaterThan(0)
        await expect(held.notConfirmed).toHaveCount(0)
        await held.agentPanel.openChatFromHistory(PRUNED_CHAT_TITLE)
        await expect(held.worked).toBeVisible({ timeout: 10_000 })
        await expect(held.notConfirmed).toHaveCount(0)
      })
    })
  },
)
