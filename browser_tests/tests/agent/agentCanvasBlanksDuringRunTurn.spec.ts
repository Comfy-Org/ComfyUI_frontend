import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

import type { WidgetCatalog, WorkflowJSON } from '@comfyorg/comfy-multi-player'
import type {
  DocResetFrame,
  WorkflowListResponse,
} from '@comfyorg/ingest-types'
import type { UserDataFullInfo } from '@comfyorg/api-client/types'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import type { AgentWsEvent } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import {
  STALE_AFTER_MS,
  SUBSCRIBE_CATCHUP_GRACE_MS,
} from '@/workbench/extensions/agent/crdt/lifecycleTiming'

import {
  agentTest as test,
  bootAgentApp,
} from '@e2e/fixtures/agentPanelFixture'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import type { HostFrame } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import { emptyAgentThreadList } from '@e2e/fixtures/data/agent/agentThreadList'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { AGENT_COMPOSER_LABEL } from '@e2e/fixtures/utils/agentComposerLabel'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'

const WORKFLOW_ID = 'b7e2f1a4-9c3d-4e5f-8a6b-1d2c3e4f5a6b'
const THREAD_ID = 'd4c5b6a7-8e9f-4a1b-9c2d-3e4f5a6b7c8d'
const MESSAGE_ID = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5e'

const CATALOG: WidgetCatalog = {
  types: { MarkdownNote: { widget_order: ['text'] } },
}
const RESET_LINEAGE_NODE_ID = 3
const SEED: WorkflowJSON = {
  nodes: [
    {
      id: 1,
      pos: [0, 0],
      mode: 0,
      size: [200, 100],
      type: 'MarkdownNote',
      flags: {},
      order: 0,
      inputs: [],
      outputs: [],
      properties: {},
      widgets_values: ['first node'],
    },
    {
      id: 2,
      pos: [300, 0],
      mode: 0,
      size: [200, 100],
      type: 'MarkdownNote',
      flags: {},
      order: 1,
      inputs: [],
      outputs: [],
      properties: {},
      widgets_values: ['second node'],
    },
  ],
  links: [],
}

const SEND_LABEL = enMessages.agent.send
const REPORTED_RUN_DURATION_MS = 15_386

async function expectNodeSurvivedReset(page: Page): Promise<void> {
  await expect(
    page.locator('[data-node-id="1"][data-identity-probe="before-reset"]'),
    'the reset alone kept the stamped element; only a fresh element loses the unmanaged probe attribute',
  ).toBeVisible()
}

async function expectNodeSurvivedReplacement(page: Page): Promise<void> {
  await expect(
    page.locator('[data-node-id="1"][data-identity-probe="before-reset"]'),
  ).toBeVisible()
}

async function driveThroughDocReset(
  page: Page,
  dropCatchUpAfterReset: (resubscribeCountAfterReset: number) => boolean,
): Promise<{
  vueNodes: VueNodeHelpers
  send: (frame: AgentWsEvent | HostFrame) => void
}> {
  const host = new HostDoc(WORKFLOW_ID, SEED, CATALOG)
  const vueNodes = new VueNodeHelpers(page)

  let resetSent = false
  let resubscribeCountAfterReset = 0

  const hostSocket = new AgentFollowerHostSocket(page, WORKFLOW_ID, host)
  hostSocket.answerSubscribesWith((stateVector) => {
    if (!resetSent) return [host.subscribed(), host.catchUp(stateVector)]
    resubscribeCountAfterReset += 1
    return dropCatchUpAfterReset(resubscribeCountAfterReset)
      ? [host.subscribed()]
      : [host.subscribed(), host.catchUp(stateVector)]
  })
  const send = (frame: AgentWsEvent | HostFrame): void => hostSocket.send(frame)

  await page.route('**/api/agent/threads?*', (route) =>
    route.fulfill(jsonRoute(emptyAgentThreadList())),
  )
  await page.route('**/api/agent/threads/*/messages', (route) => {
    if (route.request().method() === 'POST') {
      return route.fulfill({
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({
          thread_id: THREAD_ID,
          message_id: MESSAGE_ID,
          workflow_id: WORKFLOW_ID,
        }),
      })
    }
    return route.fulfill(jsonRoute([]))
  })
  await page.route('**/api/agent/threads/*/asks/*/answer', (route) =>
    route.fulfill(jsonRoute({ ok: true })),
  )
  await hostSocket.install()

  await bootAgentApp(page, true, {
    settings: {
      'Comfy.VueNodes.Enabled': true,
      'Comfy.Graph.CanvasInfo': false,
    },
  })
  await loadSeedIntoActiveTab(page, SEED)

  const panel = page.locator('#agent-panel-root')
  await new AgentPanel(page).open(30_000)

  let savedName: string | undefined
  await page.route('**/api/userdata/*', (route) => {
    const request = route.request()
    const path = decodeURIComponent(
      new URL(request.url()).pathname.split('/userdata/')[1],
    )
    if (request.method() !== 'POST' || !path.startsWith('workflows/'))
      return route.fallback()
    savedName = path.slice('workflows/'.length, -'.json'.length)
    const saved: UserDataFullInfo = {
      path,
      modified: Date.now(),
      size: request.postDataBuffer()?.length ?? 0,
    }
    return route.fulfill(jsonRoute(saved))
  })
  await page.route('**/api/workflows?*', (route) => {
    const workflows: WorkflowListResponse = {
      data:
        savedName === undefined
          ? []
          : [
              {
                id: WORKFLOW_ID,
                name: savedName,
                created_at: '2026-09-01T00:00:00Z',
                updated_at: '2026-09-01T00:00:00Z',
                created_by: 'test-user-e2e',
                latest_version: 1,
              },
            ],
      pagination: {
        has_more: false,
        limit: 100,
        offset: 0,
        total: savedName === undefined ? 0 : 1,
      },
    }
    return route.fulfill(jsonRoute(workflows))
  })

  await expect.poll(() => hostSocket.connectionCount()).toBeGreaterThan(0)

  const composer = panel.getByRole('textbox', { name: AGENT_COMPOSER_LABEL })
  await composer.fill('Run the workflow.')
  await panel.getByRole('button', { name: SEND_LABEL }).click()
  await expect(panel.getByText('Run the workflow.').first()).toBeVisible()

  send({
    type: 'agent_active_tab',
    data: {
      workflow_id: WORKFLOW_ID,
      name: 'Unsaved Workflow',
      thread_id: THREAD_ID,
      message_id: MESSAGE_ID,
    },
  })

  await expect(vueNodes.getNodeLocator('1')).toBeVisible()
  await expect(vueNodes.getNodeLocator('2')).toBeVisible()

  send({
    type: 'agent_tool_call',
    data: {
      tool_call_id: 'call-print',
      tool_name: 'print_workflow',
      status: 'success',
      duration_ms: 40,
      thread_id: THREAD_ID,
      message_id: MESSAGE_ID,
    },
  })
  send({
    type: 'agent_tool_call',
    data: {
      tool_call_id: 'call-validate',
      tool_name: 'validate',
      status: 'success',
      duration_ms: 220,
      thread_id: THREAD_ID,
      message_id: MESSAGE_ID,
    },
  })

  await page.evaluate((nodeId) => {
    const el = document.querySelector(`[data-node-id="${nodeId}"]`)
    if (el instanceof HTMLElement) el.dataset.identityProbe = 'before-reset'
  }, '1')

  resetSent = true
  send({
    type: 'doc_reset',
    data: {
      v: 1,
      workflow_id: WORKFLOW_ID,
      seq: 2,
      lineage_seq: 2,
      actor: 'system:mint',
    },
  } satisfies DocResetFrame)
  host.apply([
    {
      op: 'add_node',
      pos: [600, 0],
      node: {
        id: RESET_LINEAGE_NODE_ID,
        pos: [600, 0],
        mode: 0,
        size: [200, 100],
        type: 'MarkdownNote',
        flags: {},
        order: 2,
        inputs: [],
        outputs: [],
        properties: {},
        widgets_values: ['added after the reset'],
      },
      node_id: RESET_LINEAGE_NODE_ID,
      class_type: 'MarkdownNote',
    },
  ])

  await expect(vueNodes.getNodeLocator('1')).toBeVisible()
  await expect(vueNodes.getNodeLocator('2')).toBeVisible()

  await expectNodeSurvivedReset(page)

  return { vueNodes, send }
}

async function driveRunTurnDroppingEveryCatchUpAfterReset(page: Page): Promise<{
  vueNodes: VueNodeHelpers
  setDropCatchUp: (value: boolean) => void
}> {
  let dropCatchUp = true
  const { vueNodes, send } = await driveThroughDocReset(page, () => dropCatchUp)

  send({
    type: 'agent_tool_call',
    data: {
      tool_call_id: 'call-run',
      tool_name: 'run',
      status: 'success',
      duration_ms: 180,
      thread_id: THREAD_ID,
      message_id: MESSAGE_ID,
    },
  })

  await page.clock.install()
  await page.clock.fastForward(REPORTED_RUN_DURATION_MS)
  send({
    type: 'agent_tool_call',
    data: {
      tool_call_id: 'call-wait',
      tool_name: 'wait_for_job',
      status: 'success',
      duration_ms: REPORTED_RUN_DURATION_MS,
      thread_id: THREAD_ID,
      message_id: MESSAGE_ID,
    },
  })
  send({
    type: 'agent_tool_call',
    data: {
      tool_call_id: 'call-output',
      tool_name: 'get_output',
      status: 'success',
      duration_ms: 90,
      thread_id: THREAD_ID,
      message_id: MESSAGE_ID,
    },
  })
  send({
    type: 'agent_message_delta',
    data: { delta: 'Done.', thread_id: THREAD_ID, message_id: MESSAGE_ID },
  })
  send({
    type: 'agent_message_done',
    data: { thread_id: THREAD_ID, message_id: MESSAGE_ID, usage: null },
  })

  const panel = page.locator('#agent-panel-root')
  await expect(panel.getByRole('button', { name: /^Worked/ })).toBeVisible()

  return {
    vueNodes,
    setDropCatchUp: (value: boolean) => {
      dropCatchUp = value
    },
  }
}

async function driveRunTurnThroughTransientCatchUpDrop(page: Page): Promise<{
  vueNodes: VueNodeHelpers
}> {
  const { vueNodes } = await driveThroughDocReset(
    page,
    (resubscribeCountAfterReset) => resubscribeCountAfterReset === 1,
  )
  return { vueNodes }
}

test.describe(
  'Agent canvas survives a mid-turn doc reset for the length of a run',
  { tag: ['@cloud', '@agent'] },
  () => {
    test.describe.configure({ timeout: 60_000 })

    test('keeps the two-node canvas through a run whose post-reset catch-up never arrives', async ({
      page,
    }) => {
      const { vueNodes } =
        await driveRunTurnDroppingEveryCatchUpAfterReset(page)

      await expect(vueNodes.getNodeLocator('1')).toBeVisible()
      await expect(vueNodes.getNodeLocator('2')).toBeVisible()
      await expect(
        vueNodes.getNodeLocator(String(RESET_LINEAGE_NODE_ID)),
      ).toHaveCount(0)
    })

    test('recovers once the passive stale-probe forces a real resubscribe', async ({
      page,
    }) => {
      const { vueNodes, setDropCatchUp } =
        await driveRunTurnDroppingEveryCatchUpAfterReset(page)

      setDropCatchUp(false)
      await page.clock.fastForward(
        STALE_AFTER_MS - REPORTED_RUN_DURATION_MS + 1_000,
      )
      await expect(
        vueNodes.getNodeLocator(String(RESET_LINEAGE_NODE_ID)),
      ).toBeVisible()
      await expect(vueNodes.getNodeLocator('1')).toBeVisible()
      await expect(vueNodes.getNodeLocator('2')).toBeVisible()
      await expectNodeSurvivedReplacement(page)
    })

    test('PM-1406 fix: a one-off dropped catch-up recovers via the active probe, well before the run completes', async ({
      page,
    }) => {
      const { vueNodes } = await driveRunTurnThroughTransientCatchUpDrop(page)

      await test.step('advance only past the catch-up grace window, far short of the stale-probe budget', async () => {
        await page.clock.install()
        await page.clock.fastForward(SUBSCRIBE_CATCHUP_GRACE_MS + 1_000)
      })

      await expect(
        vueNodes.getNodeLocator(String(RESET_LINEAGE_NODE_ID)),
      ).toBeVisible()
      await expect(vueNodes.getNodeLocator('1')).toBeVisible()
      await expect(vueNodes.getNodeLocator('2')).toBeVisible()
      await expectNodeSurvivedReplacement(page)
    })
  },
)
