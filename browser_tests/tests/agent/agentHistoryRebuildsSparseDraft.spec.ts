import type {
  AgentDraftSnapshot,
  AgentMessage,
  AgentThreadListResponse,
  WorkflowListResponse,
  WorkflowResponse,
} from '@comfyorg/ingest-types'
import type { ComfyNodeDef } from '@comfyorg/object-info-parser'
import {
  agentTest as test,
  bootAgentApp,
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

const THREAD_ID = '3b7e2d1c-9a4f-4e6b-8c2d-1f0e9d8c7b6a'
const TURN_ID = '6c5b4a39-2817-4f6e-9d5c-4b3a29180716'
const WORKFLOW_ID = '0e1f2a3b-4c5d-4e6f-8a9b-0c1d2e3f4a5b'
const THREAD_TITLE = 'Lantern chat'
const USER_REQUEST = 'Add a lantern rig to my scene'
const ASSISTANT_REPLY = 'The lantern rig is on the canvas.'
const WORKFLOW_NAME = 'Lantern Scene'
const SAVED_AT = '2026-12-09T10:00:00Z'
const MARKER_NODE_TYPE = 'LanternLightingRig'
const MARKER_TITLE = 'Agent lantern rig'

const NODE_DEFINITIONS: Record<string, ComfyNodeDef> = {
  [MARKER_NODE_TYPE]: {
    name: MARKER_NODE_TYPE,
    display_name: 'Lantern Lighting Rig',
    description: '',
    category: 'testing',
    python_module: 'testing',
    output_node: false,
    input: { required: {} },
    output: ['IMAGE'],
    output_is_list: [false],
    output_name: ['IMAGE'],
  },
}

const MARKER_NODE = {
  id: 1,
  type: MARKER_NODE_TYPE,
  title: MARKER_TITLE,
  pos: [360, 240],
  size: [260, 60],
}

function agentDraft(
  node: Record<string, unknown>,
  extra: Record<string, unknown> = {},
): AgentDraftSnapshot {
  return {
    version: 3,
    content: {
      version: 0.4,
      last_node_id: 1,
      last_link_id: 0,
      nodes: [node],
      links: [],
      ...extra,
    },
  }
}

function lanternSubgraph(extra: Record<string, unknown> = {}) {
  return {
    id: '5d4c3b2a-1f0e-4d9c-8b7a-6f5e4d3c2b1a',
    revision: 0,
    name: 'Lantern glow',
    version: 1,
    state: {
      lastGroupId: 0,
      lastNodeId: 0,
      lastLinkId: 0,
      lastRerouteId: 0,
    },
    inputNode: { id: -10, bounding: [0, 0, 10, 10] },
    outputNode: { id: -20, bounding: [400, 0, 10, 10] },
    inputs: [{ id: 'input_0', name: 'image', type: 'IMAGE' }],
    outputs: [{ id: 'output_0', name: 'IMAGE', type: 'IMAGE' }],
    nodes: [],
    links: [],
    ...extra,
  }
}

const AGENT_DRAFTS = [
  { shape: 'sparse node fields', draft: agentDraft(MARKER_NODE) },
  {
    shape: 'a null output slot index',
    draft: agentDraft({
      ...MARKER_NODE,
      outputs: [{ name: 'IMAGE', type: 'IMAGE', links: [], slot_index: null }],
    }),
  },
  {
    shape: 'a declared model without a url beside a downloadable one',
    draft: agentDraft({
      ...MARKER_NODE,
      properties: {
        models: [
          {
            name: 'lantern.safetensors',
            url: 'https://huggingface.co/comfy/lantern/resolve/main/lantern.safetensors',
            directory: 'checkpoints',
          },
          { name: 'lantern_glow.safetensors', directory: 'loras' },
        ],
      },
    }),
  },
  {
    shape: 'subgraph slot ids that are not GUIDs',
    draft: agentDraft(MARKER_NODE, {
      definitions: { subgraphs: [lanternSubgraph()] },
    }),
  },
  {
    shape: 'group ids and subgraph counters stored as strings',
    draft: agentDraft(MARKER_NODE, {
      groups: [{ id: '1', title: 'Lantern', bounding: [300, 180, 400, 200] }],
      definitions: {
        subgraphs: [
          lanternSubgraph({
            state: {
              lastGroupId: '0',
              lastNodeId: '0',
              lastLinkId: 0,
              lastRerouteId: 0,
            },
          }),
        ],
      },
    }),
  },
  {
    shape: 'a graph id that is not a GUID',
    draft: agentDraft(MARKER_NODE, { id: 'lantern-scene' }),
  },
  {
    shape: 'a link with no fields set',
    draft: agentDraft(MARKER_NODE, {
      links: [[null, null, null, null, null, null]],
    }),
  },
]

test.describe(
  'Agent history rebuilds a chat workflow from a sparse Agent draft',
  {
    tag: ['@cloud', '@agent', '@vue-nodes'],
    annotation: {
      type: 'issue',
      description:
        'https://linear.app/comfyorg/issue/FRONT-5181/agent-chat-calls-its-workflow-unavailable-when-the-agents-draft-lacks',
    },
  },
  () => {
    for (const { shape, draft } of AGENT_DRAFTS)
      test(`opens the agent-built workflow with ${shape} instead of calling it unavailable`, async ({
        page,
        agentFlagEnabled,
      }) => {
        let draftRequests = 0

        const threads: AgentThreadListResponse = {
          threads: [
            {
              id: THREAD_ID,
              title: THREAD_TITLE,
              preview: USER_REQUEST,
              workflow_id: WORKFLOW_ID,
              status: 'active',
              message_count: 2,
              created_at: SAVED_AT,
              updated_at: SAVED_AT,
              last_message_at: SAVED_AT,
            },
          ],
          pagination: { offset: 0, limit: 100, total: 1, has_more: false },
        }
        const transcript: AgentMessage[] = [
          {
            id: 'lantern-user',
            thread_id: THREAD_ID,
            turn_id: TURN_ID,
            seq: 1,
            role: 'user',
            status: 'complete',
            workflow_id: WORKFLOW_ID,
            content: { text: USER_REQUEST },
          },
          {
            id: TURN_ID,
            thread_id: THREAD_ID,
            turn_id: TURN_ID,
            seq: 2,
            role: 'assistant',
            status: 'complete',
            workflow_id: WORKFLOW_ID,
            content: { text: ASSISTANT_REPLY },
          },
        ]
        const row: WorkflowResponse = {
          id: WORKFLOW_ID,
          name: WORKFLOW_NAME,
          created_at: SAVED_AT,
          updated_at: SAVED_AT,
          created_by: 'test-user-e2e',
          latest_version: 1,
        }
        const cloudWorkflows: WorkflowListResponse = {
          data: [row],
          pagination: { offset: 0, limit: 100, total: 1, has_more: false },
        }

        await bootAgentApp(page, agentFlagEnabled, {
          objectInfo: NODE_DEFINITIONS,
          beforeNavigate: async (page) => {
            await page.route('**/api/agent/threads?*', (route) =>
              route.fulfill(jsonRoute(threads)),
            )
            await page.route('**/api/agent/threads/*/messages', (route) => {
              if (route.request().method() !== 'GET') return route.fallback()
              return route.fulfill(jsonRoute(transcript))
            })
            await page.route('**/api/workflows?*', (route) =>
              route.fulfill(jsonRoute(cloudWorkflows)),
            )
            await page.route(`**/api/workflows/${WORKFLOW_ID}`, (route) =>
              route.fulfill(jsonRoute(row)),
            )
            await page.route(
              `**/api/workflows/${WORKFLOW_ID}/sidebar-file`,
              (route) =>
                route.fulfill({
                  status: 409,
                  contentType: 'application/json',
                  body: JSON.stringify({
                    code: 'WORKFLOW_OUT_OF_SYNC',
                    message: 'workflow out of sync',
                    details: { reason: 'file_missing' },
                  }),
                }),
            )
            await page.route('**/api/agent/draft?*', (route) => {
              const workflowId = new URL(
                route.request().url(),
              ).searchParams.get('workflow_id')
              if (
                route.request().method() !== 'GET' ||
                workflowId !== WORKFLOW_ID
              )
                return route.fallback()
              draftRequests++
              return route.fulfill(jsonRoute(draft))
            })
          },
        })

        const topbar = new Topbar(page)
        const markerNode = new VueNodeHelpers(page).getNodeByTitle(MARKER_TITLE)
        const agentPanel = new AgentPanel(page)
        const panel = agentPanel.root
        const unavailableNotice = panel.getByText(
          enMessages.agent.targetWorkflowUnavailable,
          { exact: true },
        )

        await test.step('the chat workflow starts closed', async () => {
          await expect(topbar.tabs).toHaveCount(1)
          await expect(markerNode).toHaveCount(0)
        })

        await test.step('the user selects the chat from history', async () => {
          await agentPanel.open()
          await agentPanel.openChatFromHistory(THREAD_TITLE)
        })

        await test.step('the agent-built workflow opens with the conversation', async () => {
          await expect(
            panel.getByText(ASSISTANT_REPLY, { exact: true }),
          ).toBeVisible()
          await expect.poll(() => draftRequests).toBeGreaterThan(0)
          await expect(markerNode).toBeVisible()
          await expect(topbar.getActiveTab()).toContainText(WORKFLOW_NAME)
          await expect(unavailableNotice).toBeHidden()
        })
      })
  },
)
