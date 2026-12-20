import { expect } from '@playwright/test'

import type { WidgetCatalog, WorkflowJSON } from '@comfyorg/comfy-multi-player'
import type { WorkflowListResponse } from '@comfyorg/ingest-types'
import type { UserDataFullInfo } from '@comfyorg/api-client/types'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import {
  agentTest as test,
  bootAgentApp,
  sendUnsavedWorkflowPromptAndWaitForSubscribe,
} from '@e2e/fixtures/agentPanelFixture'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import { emptyAgentThreadList } from '@e2e/fixtures/data/agent/agentThreadList'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'

const WORKFLOW_ID = 'a3f6a3d2-7e3b-4b8a-9c1e-6e2a1c9f0a12'
const THREAD_ID = 'c9b6a9c0-9b1a-4b9b-8f0e-1a2b3c4d5e70'
const MESSAGE_ID = '0c5b1e77-2d4a-4f9e-8b63-1a2c3d4e5002'
const ADDED_NODE_ID = 9002
const NODE_TEXT = 'added after the schema gate tripped'

const CATALOG: WidgetCatalog = {
  types: { MarkdownNote: { widget_order: ['text'] } },
}
const SEED: WorkflowJSON = { nodes: [], links: [] }

const SEND_LABEL = enMessages.agent.send
const STOP_LABEL = enMessages.agent.stop

test.describe(
  'Agent canvas recovers after an unreadable doc schema is repaired',
  { tag: ['@cloud', '@agent'] },
  () => {
    test('a node the agent reports adding reaches the canvas once the schema repair un-latches the gate', async ({
      page,
    }) => {
      test.setTimeout(60_000)
      const host = new HostDoc(WORKFLOW_ID, SEED, CATALOG)
      const vueNodes = new VueNodeHelpers(page)

      const hostSocket = new AgentFollowerHostSocket(page, WORKFLOW_ID, host)
      hostSocket.answerSubscribesWith((stateVector) => {
        host.corruptSchemaVersion()
        return [
          host.subscribed(),
          host.catchUp(stateVector),
          host.repairSchemaVersion(),
        ]
      })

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
      const topbarActions = page.getByTestId('integrated-tab-bar-actions')
      await expect(topbarActions).toHaveAttribute(
        'data-agent-gate-settled',
        'true',
        { timeout: 8_000 },
      )
      await new AgentPanel(page).open()
      await expect(panel).toBeVisible({ timeout: 30_000 })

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
      hostSocket.send({
        type: 'agent_tool_call',
        data: {
          tool_call_id: 'call-1',
          tool_name: 'add_node',
          status: 'success',
          duration_ms: 120,
          thread_id: THREAD_ID,
          message_id: MESSAGE_ID,
        },
      })

      hostSocket.send(
        host.apply([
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
        ]),
      )
      expect(Object.keys(host.graph().nodes)).toContain(String(ADDED_NODE_ID))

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

      await expect(
        panel.getByRole('button', { name: SEND_LABEL }),
      ).toBeVisible()
      await expect(panel.getByRole('button', { name: STOP_LABEL })).toHaveCount(
        0,
      )
      await expect(
        panel.getByRole('button', {
          name: enMessages.agent.workedNotConfirmedOnCanvas,
          exact: true,
        }),
      ).toBeVisible()

      await expect(vueNodes.getNodeLocator(String(ADDED_NODE_ID))).toBeVisible()
    })
  },
)
