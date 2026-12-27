import type {
  AgentMessage,
  AgentThreadListResponse,
} from '@comfyorg/ingest-types'

export const COMPARE_THREAD_ID = '7a1c2f64-0d0b-4c53-9a2e-2f4d9a0b6c11'
const REPLY =
  '![upscaled.png](/api/view?filename=upscaled.png&subfolder=&type=output)\n\n' +
  '![controlled.png](/api/view?filename=controlled.png&subfolder=&type=output)'

export const compareMessages: AgentMessage[] = [
  {
    id: 'compare-reply',
    thread_id: COMPARE_THREAD_ID,
    turn_id: 'compare-turn',
    seq: 1,
    role: 'assistant',
    status: 'complete',
    content: {
      text: REPLY,
      tool_calls: [
        {
          id: 'call-1',
          tool_call_id: 'call-1',
          tool_name: 'wait_for_job',
          status: 'success',
          compare_pairs: [
            {
              v: 1,
              kind: 'upscale',
              before: { filename: 'photo.png', subfolder: '', type: 'input' },
              after: {
                node_id: '9',
                filename: 'upscaled.png',
                subfolder: '',
                type: 'output',
              },
              align: 'exact',
              job_id: 'job-1',
              job_started_at: '2026-12-04T10:00:00Z',
            },
          ],
        },
      ],
    },
  },
]

export const compareThreads: AgentThreadListResponse = {
  threads: [
    {
      created_at: '2026-12-04T10:00:00Z',
      id: COMPARE_THREAD_ID,
      last_message_at: '2026-12-04T10:00:00Z',
      message_count: compareMessages.length,
      preview: 'Upscale',
      status: 'active',
      title: 'Upscale',
      updated_at: '2026-12-04T10:00:00Z',
      workflow_id: '',
    },
  ],
  pagination: { has_more: false, limit: 100, offset: 0, total: 1 },
}
