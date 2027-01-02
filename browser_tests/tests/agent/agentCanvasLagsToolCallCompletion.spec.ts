import type { UserDataFullInfo } from '@comfyorg/api-client/types'
import type { WidgetCatalog, WorkflowJSON } from '@comfyorg/comfy-multi-player'
import type { WorkflowListResponse } from '@comfyorg/ingest-types'
import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest as test,
  bootAgentApp,
  sendUnsavedWorkflowPromptAndWaitForSubscribe,
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { emptyAgentThreadList } from '@e2e/fixtures/data/agent/agentThreadList'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

const WORKFLOW_ID = 'c1d2e3f4-5a6b-4c7d-8e9f-0a1b2c3d4e5f'
const THREAD_ID = 'f0e1d2c3-b4a5-4968-8172-6354a3b2c1d0'
const MESSAGE_ID = '1e2d3c4b-5a69-4788-9061-52f3e4d5c6b7'
const ADDED_NODE_ID = 4242
const UNRELATED_NODE_ID = 4241
const SECOND_NODE_ID = 4243
const NODE_TEXT = 'added while the doc broadcast lags'

const CATALOG: WidgetCatalog = {
  types: { MarkdownNote: { widget_order: ['text'] } },
}
const SEED: WorkflowJSON = { nodes: [], links: [] }

const SEND_LABEL = enMessages.agent.send

async function driveThroughToolCallDone(
  page: Page,
  order:
    | 'toolCallBeforeDocUpdate'
    | 'docUpdateBeforeToolCall' = 'toolCallBeforeDocUpdate',
  includeUnrelatedUpdate = false,
  includeSecondOpUpdate = false,
): Promise<{
  vueNodes: VueNodeHelpers
  sendUnrelatedDocUpdate: () => void
  sendDelayedDocUpdate: () => void
  sendSecondOpDocUpdate: () => void
}> {
  const host = new HostDoc(WORKFLOW_ID, SEED, CATALOG)
  const vueNodes = new VueNodeHelpers(page)

  const hostSocket = new AgentFollowerHostSocket(page, WORKFLOW_ID, host)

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
  await hostSocket.install()

  await bootAgentApp(page, true, {
    settings: {
      'Comfy.VueNodes.Enabled': true,
      'Comfy.Graph.CanvasInfo': false,
    },
  })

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

  await sendUnsavedWorkflowPromptAndWaitForSubscribe(
    panel,
    hostSocket,
    'Add a note to the canvas.',
  )

  hostSocket.send({
    type: 'agent_active_tab',
    data: {
      workflow_id: WORKFLOW_ID,
      name: 'Unsaved Workflow',
      thread_id: THREAD_ID,
      message_id: MESSAGE_ID,
    },
  })

  const unrelatedUpdate = includeUnrelatedUpdate
    ? host.apply([
        {
          op: 'add_node',
          pos: [250, 0],
          node: {
            id: UNRELATED_NODE_ID,
            pos: [250, 0],
            mode: 0,
            size: [200, 100],
            type: 'MarkdownNote',
            flags: {},
            order: 0,
            inputs: [],
            outputs: [],
            properties: {},
            widgets_values: ['unrelated document operation'],
          },
          node_id: UNRELATED_NODE_ID,
          class_type: 'MarkdownNote',
        },
      ])
    : null
  const update = host.apply([
    {
      op: 'add_node',
      pos: [0, 0],
      node: {
        id: ADDED_NODE_ID,
        pos: [0, 0],
        mode: 0,
        size: [200, 100],
        type: 'MarkdownNote',
        flags: {},
        order: 0,
        inputs: [],
        outputs: [],
        properties: {},
        widgets_values: [NODE_TEXT],
      },
      node_id: ADDED_NODE_ID,
      class_type: 'MarkdownNote',
    },
  ])
  const secondOpUpdate = includeSecondOpUpdate
    ? host.apply([
        {
          op: 'add_node',
          pos: [0, 250],
          node: {
            id: SECOND_NODE_ID,
            pos: [0, 250],
            mode: 0,
            size: [200, 100],
            type: 'MarkdownNote',
            flags: {},
            order: 0,
            inputs: [],
            outputs: [],
            properties: {},
            widgets_values: ['second operation of the same tool call'],
          },
          node_id: SECOND_NODE_ID,
          class_type: 'MarkdownNote',
        },
      ])
    : null
  expect(Object.keys(host.graph().nodes)).toContain(String(ADDED_NODE_ID))
  const matchingOpIds = [update, secondOpUpdate].flatMap((hostUpdate) => {
    if (hostUpdate === null) return []
    const opIds = hostUpdate.data.op_ids
    if (
      !Array.isArray(opIds) ||
      !opIds.every((opId): opId is string => typeof opId === 'string')
    ) {
      throw new Error('host update did not carry string op_ids')
    }
    return opIds
  })

  if (order === 'docUpdateBeforeToolCall') hostSocket.send(update)
  hostSocket.send({
    type: 'agent_tool_call',
    data: {
      tool_call_id: 'call-add-node',
      tool_name: 'add_node',
      status: 'success',
      duration_ms: 90,
      workflow_id: WORKFLOW_ID,
      op_ids: matchingOpIds,
      thread_id: THREAD_ID,
      message_id: MESSAGE_ID,
    },
  })
  hostSocket.send({
    type: 'agent_message_delta',
    data: {
      delta: 'Added a note to the canvas.',
      thread_id: THREAD_ID,
      message_id: MESSAGE_ID,
    },
  })
  hostSocket.send({
    type: 'agent_message_done',
    data: { thread_id: THREAD_ID, message_id: MESSAGE_ID, usage: null },
  })

  await expect(panel.getByRole('button', { name: SEND_LABEL })).toBeVisible()
  await expect(
    panel.getByRole('button', {
      name:
        order === 'docUpdateBeforeToolCall'
          ? new RegExp(`^${enMessages.agent.worked}(?: for .+)?$`)
          : enMessages.agent.workedNotConfirmedOnCanvas,
      exact: order !== 'docUpdateBeforeToolCall',
    }),
  ).toBeVisible()

  return {
    vueNodes,
    sendUnrelatedDocUpdate: () => {
      if (unrelatedUpdate) hostSocket.send(unrelatedUpdate)
    },
    sendDelayedDocUpdate: () => {
      if (order !== 'docUpdateBeforeToolCall') hostSocket.send(update)
    },
    sendSecondOpDocUpdate: () => {
      if (secondOpUpdate) hostSocket.send(secondOpUpdate)
    },
  }
}

test.describe(
  'Agent canvas lags every tool-call completion by the doc broadcast delay',
  { tag: ['@cloud', '@agent'] },
  () => {
    test.describe.configure({ timeout: 60_000 })

    test('the tool call stays visibly syncing -- not done -- until the canvas actually catches up', async ({
      page,
    }) => {
      const { vueNodes, sendDelayedDocUpdate } =
        await driveThroughToolCallDone(page)

      const panel = page.locator('#agent-panel-root')
      const workSummary = panel.getByRole('button', {
        name: enMessages.agent.workedNotConfirmedOnCanvas,
        exact: true,
      })
      await workSummary.click()
      await expect(workSummary).toHaveAttribute('aria-expanded', 'true')

      const addNodeRow = panel
        .getByRole('listitem')
        .filter({ hasText: 'Add node' })
      await expect(addNodeRow).toBeVisible()

      await expect(
        addNodeRow.locator('[class*="loader-circle"]'),
        'a success frame alone does not settle the row; it keeps the running spinner until the canvas catches up',
      ).toBeVisible()
      await expect(vueNodes.getNodeLocator(String(ADDED_NODE_ID))).toHaveCount(
        0,
      )

      sendDelayedDocUpdate()
      await expect(
        addNodeRow.locator('[class*="loader-circle"]'),
        'the row settles once the delayed update has landed its node',
      ).toHaveCount(0)
      await expect(vueNodes.getNodeLocator(String(ADDED_NODE_ID))).toBeVisible()
      await expect(
        panel.getByRole('button', {
          name: new RegExp(`^${enMessages.agent.worked}(?: for .+)?$`),
        }),
      ).toBeVisible()
    })

    test('an unrelated doc_update does not settle the correlated tool call', async ({
      page,
    }) => {
      const { vueNodes, sendUnrelatedDocUpdate, sendDelayedDocUpdate } =
        await driveThroughToolCallDone(page, 'toolCallBeforeDocUpdate', true)

      const panel = page.locator('#agent-panel-root')
      const workSummary = panel.getByRole('button', {
        name: enMessages.agent.workedNotConfirmedOnCanvas,
        exact: true,
      })
      await workSummary.click()
      await expect(workSummary).toHaveAttribute('aria-expanded', 'true')

      const addNodeRow = panel
        .getByRole('listitem')
        .filter({ hasText: 'Add node' })
      await expect(addNodeRow.locator('[class*="loader-circle"]')).toBeVisible()

      sendUnrelatedDocUpdate()
      await expect(
        vueNodes.getNodeLocator(String(UNRELATED_NODE_ID)),
      ).toBeVisible()
      await expect(addNodeRow.locator('[class*="loader-circle"]')).toBeVisible()
      await expect(vueNodes.getNodeLocator(String(ADDED_NODE_ID))).toHaveCount(
        0,
      )

      sendDelayedDocUpdate()
      await expect(addNodeRow.locator('[class*="loader-circle"]')).toHaveCount(
        0,
      )
      await expect(vueNodes.getNodeLocator(String(ADDED_NODE_ID))).toBeVisible()
    })

    test('a multi-op tool call stays syncing until its final op reaches the canvas', async ({
      page,
    }) => {
      const { vueNodes, sendDelayedDocUpdate, sendSecondOpDocUpdate } =
        await driveThroughToolCallDone(
          page,
          'toolCallBeforeDocUpdate',
          false,
          true,
        )

      const panel = page.locator('#agent-panel-root')
      const workSummary = panel.getByRole('button', {
        name: enMessages.agent.workedNotConfirmedOnCanvas,
        exact: true,
      })
      await workSummary.click()
      await expect(workSummary).toHaveAttribute('aria-expanded', 'true')

      const addNodeRow = panel
        .getByRole('listitem')
        .filter({ hasText: 'Add node' })
      await expect(addNodeRow.locator('[class*="loader-circle"]')).toBeVisible()

      sendDelayedDocUpdate()
      await expect(vueNodes.getNodeLocator(String(ADDED_NODE_ID))).toBeVisible()
      await expect(addNodeRow.locator('[class*="loader-circle"]')).toBeVisible()
      await expect(vueNodes.getNodeLocator(String(SECOND_NODE_ID))).toHaveCount(
        0,
      )

      sendSecondOpDocUpdate()
      await expect(
        vueNodes.getNodeLocator(String(SECOND_NODE_ID)),
      ).toBeVisible()
      await expect(addNodeRow.locator('[class*="loader-circle"]')).toHaveCount(
        0,
      )
    })

    test('the node does eventually land once the delayed doc_update actually arrives', async ({
      page,
    }) => {
      const { vueNodes, sendDelayedDocUpdate } =
        await driveThroughToolCallDone(page)

      await expect(vueNodes.getNodeLocator(String(ADDED_NODE_ID))).toHaveCount(
        0,
      )
      sendDelayedDocUpdate()
      await expect(vueNodes.getNodeLocator(String(ADDED_NODE_ID))).toBeVisible()
    })

    test('settles immediately when the doc_update lands before the tool call reports done', async ({
      page,
    }) => {
      const { vueNodes } = await driveThroughToolCallDone(
        page,
        'docUpdateBeforeToolCall',
      )

      const panel = page.locator('#agent-panel-root')
      const workSummary = panel.getByRole('button', {
        name: new RegExp(`^${enMessages.agent.worked}(?: for .+)?$`),
      })
      await workSummary.click()
      await expect(workSummary).toHaveAttribute('aria-expanded', 'true')

      const addNodeRow = panel
        .getByRole('listitem')
        .filter({ hasText: 'Add node' })
      await expect(addNodeRow).toBeVisible()
      await expect(addNodeRow.locator('[class*="loader-circle"]')).toHaveCount(
        0,
      )
      await expect(vueNodes.getNodeLocator(String(ADDED_NODE_ID))).toBeVisible()
    })
  },
)
