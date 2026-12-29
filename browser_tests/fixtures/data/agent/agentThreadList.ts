import type {
  AgentMessage,
  AgentThreadListResponse,
  AgentThreadSummary,
} from '@comfyorg/ingest-types'
import type { z } from 'zod'

import type { zCloudWorkflowIndex } from '@/workbench/extensions/agent/schemas/agentApiSchema'

const LISTED_AT = '2026-10-01T00:00:00Z'

export function agentThreadPage(
  threads: AgentThreadSummary[],
  nextCursor?: string,
): AgentThreadListResponse {
  return {
    threads,
    pagination: {
      has_more: nextCursor !== undefined,
      ...(nextCursor !== undefined && { next_cursor: nextCursor }),
      limit: 100,
      offset: 0,
      total: 0,
    },
  }
}

export function agentThreadSummary(
  id: string,
  title: string,
  overrides: Partial<AgentThreadSummary> = {},
): AgentThreadSummary {
  return {
    id,
    title,
    preview: title,
    status: 'active',
    message_count: 1,
    created_at: LISTED_AT,
    updated_at: LISTED_AT,
    last_message_at: LISTED_AT,
    workflow_id: '',
    ...overrides,
  }
}

const SEARCHABLE_WORKFLOW_ID = 'wf-studio-copy'
export const SEARCHABLE_WORKFLOW_NAME = 'Studio layout final (copy 2)'

export const searchableWorkflowList = {
  data: [
    {
      id: SEARCHABLE_WORKFLOW_ID,
      name: SEARCHABLE_WORKFLOW_NAME,
    },
  ],
  pagination: {
    has_more: false,
    limit: 100,
    offset: 0,
    total: 1,
  },
} satisfies z.infer<typeof zCloudWorkflowIndex>

export const WIDE_CLIPPED_TITLE = `${'W'.repeat(36)} prism`
const WIDE_CLIPPED_PREVIEW = `${'W'.repeat(36)} prism`

export const searchableAgentThreads: AgentThreadSummary[] = [
  agentThreadSummary('t-plan', 'Weekly plan', {
    preview: 'Help me plan the week around the product launch',
  }),
  agentThreadSummary('t-portrait', 'Portrait upscale', {
    preview:
      'Upscale this portrait to 4K, sharpen the hair and fix the studio lighting',
  }),
  agentThreadSummary('t-animate', 'Animate image', {
    preview: 'Animate this image with a slow push in',
    workflow_id: SEARCHABLE_WORKFLOW_ID,
  }),
  agentThreadSummary('t-wide-title', WIDE_CLIPPED_TITLE, {
    preview: 'Short summary',
  }),
  agentThreadSummary('t-wide-preview', 'Wide preview chat', {
    preview: WIDE_CLIPPED_PREVIEW,
  }),
]

export function agentUserTranscript(
  threadId: string,
  workflowId: string,
  text: string,
): AgentMessage[] {
  return [
    {
      id: `${threadId}-user`,
      thread_id: threadId,
      turn_id: `${threadId}-turn`,
      seq: 1,
      role: 'user',
      status: 'complete',
      workflow_id: workflowId,
      content: { text },
    },
  ]
}

export function emptyAgentThreadList(): AgentThreadListResponse {
  return agentThreadPage([])
}

const thirtyAgentThreads = Array.from({ length: 30 }, (_, index) =>
  agentThreadSummary(`thread-${index + 1}`, `Chat ${index + 1}`),
)

export const thirtyAgentThreadPages = {
  first: agentThreadPage(thirtyAgentThreads.slice(0, 20), 'thread-page-2'),
  second: agentThreadPage(thirtyAgentThreads.slice(20)),
}
