import type { WidgetCatalog, WorkflowJSON } from '@comfyorg/comfy-multi-player'
import type { WorkflowListResponse } from '@comfyorg/ingest-types'
import type { HostFrame } from '@e2e/fixtures/agentConversationHostDoc'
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
import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

// BE-28327: cloud main keeps the accepted prefix of a refused script batch,
// broadcasts it as an ordinary doc_update, then sends one terminal run_script
// frame with error_code edits_partial and the prefix's op_ids.
const WORKFLOW_ID = '5d0b3a2e-7c41-4f8e-9a6d-2e1f0c9b8a71'
const THREAD_ID = '8a1c2e3d-4b5f-4061-8273-94a5b6c7d8e9'
const MESSAGE_ID = '3f2e1d0c-9b8a-4776-8655-44332211f0e9'
const KEPT_NODE_ID = 5101
const KEPT_TEXT = 'kept edit from the partly applied script'

const CATALOG: WidgetCatalog = {
  types: { MarkdownNote: { widget_order: ['text'] } },
}
const SEED: WorkflowJSON = { nodes: [], links: [] }

function opIdsOf(frame: HostFrame): string[] {
  const opIds = frame.data.op_ids
  if (
    !Array.isArray(opIds) ||
    !opIds.every((opId): opId is string => typeof opId === 'string')
  )
    throw new Error('host update did not carry string op_ids')
  return opIds
}

test.describe(
  'partial script edits on the canvas (BE-28327)',
  { tag: ['@cloud', '@agent'] },
  () => {
    test.describe.configure({ timeout: 60_000 })

    test('shows the kept edit on the canvas without reloading the page', async ({
      page,
    }) => {
      const host = new HostDoc(WORKFLOW_ID, SEED, CATALOG)
      const hostSocket = new AgentFollowerHostSocket(page, WORKFLOW_ID, host)
      const vueNodes = new VueNodeHelpers(page)
      const panel = page.locator('#agent-panel-root')

      await test.step('open the agent on an unsaved workflow', async () => {
        await page.route('**/api/agent/threads?*', (route) =>
          route.fulfill(jsonRoute(emptyAgentThreadList())),
        )
        await page.route('**/api/agent/threads/*/messages', (route) =>
          route.request().method() === 'POST'
            ? route.fulfill({
                status: 202,
                contentType: 'application/json',
                body: JSON.stringify({
                  thread_id: THREAD_ID,
                  message_id: MESSAGE_ID,
                  workflow_id: WORKFLOW_ID,
                }),
              })
            : route.fulfill(jsonRoute([])),
        )
        await page.route('**/api/workflows?*', (route) => {
          const empty: WorkflowListResponse = {
            data: [],
            pagination: { has_more: false, limit: 100, offset: 0, total: 0 },
          }
          return route.fulfill(jsonRoute(empty))
        })
        await hostSocket.install()
        await bootAgentApp(page, true, {
          settings: {
            'Comfy.VueNodes.Enabled': true,
            'Comfy.Graph.CanvasInfo': false,
          },
        })
        await new AgentPanel(page).open(30_000)
      })

      await test.step('request the script edits', async () => {
        await sendUnsavedWorkflowPromptAndWaitForSubscribe(
          panel,
          hostSocket,
          'Add two notes.',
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
        await page.evaluate(() => {
          Object.assign(window, { __partialScriptPageMarker: true })
        })
      })

      await test.step('receive the kept edit and the partial result', async () => {
        const kept = host.apply([
          {
            op: 'add_node',
            pos: [0, 0],
            node: {
              id: KEPT_NODE_ID,
              pos: [0, 0],
              mode: 0,
              size: [200, 100],
              type: 'MarkdownNote',
              flags: {},
              order: 0,
              inputs: [],
              outputs: [],
              properties: {},
              widgets_values: [KEPT_TEXT],
            },
            node_id: KEPT_NODE_ID,
            class_type: 'MarkdownNote',
          },
        ])
        hostSocket.send(kept)
        hostSocket.send({
          type: 'agent_tool_call',
          data: {
            tool_call_id: 'call-run-script',
            tool_name: 'run_script',
            status: 'error',
            error_code: 'edits_partial',
            duration_ms: 120,
            workflow_id: WORKFLOW_ID,
            op_ids: opIdsOf(kept),
            thread_id: THREAD_ID,
            message_id: MESSAGE_ID,
          },
        })
        hostSocket.send({
          type: 'agent_message_done',
          data: { thread_id: THREAD_ID, message_id: MESSAGE_ID, usage: null },
        })
        await expect(
          panel.getByRole('button', { name: enMessages.agent.send }),
        ).toBeVisible()
      })

      await test.step('see the kept edit and the partial row', async () => {
        const keptNode = vueNodes.getNodeLocator(String(KEPT_NODE_ID))
        await expect(keptNode).toBeVisible()
        await expect(keptNode).toContainText(KEPT_TEXT)
        const agentPanel = new AgentPanel(page)
        await agentPanel.openWorkSummary()
        await expect(agentPanel.activityRows).toHaveText([
          enMessages.agent.toolPartialScriptUncounted,
        ])
        expect(
          await page.evaluate(() => '__partialScriptPageMarker' in window),
        ).toBe(true)
        expect(hostSocket.connectionCount()).toBe(1)
      })
    })
  },
)
