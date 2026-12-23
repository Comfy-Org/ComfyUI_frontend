import type {
  AgentMessage,
  AgentRunMode,
  AgentThreadListResponse,
} from '@comfyorg/ingest-types'

export const LABELED_ASSETS_THREAD_ID = '7a6f3d12-8b9c-4e5a-a1b2-c3d4e5f60718'
const TURN_ID = '4c5d6e7f-8a9b-4c0d-9e1f-2a3b4c5d6e7f'
const SAVED_AT = '2026-11-01T12:00:00Z'

export const LABELED_VIDEO_FILENAME = 'generated_clip.mp4'
export const LABELED_IMAGE_FILENAME = 'generated_frame.png'
export const PROSE_IMAGE_FILENAME = 'reference_frame.png'

const CLOUD_VIEW_BASE = 'https://cloud.comfy.org/api/view'
const viewUrl = (filename: string) =>
  `${CLOUD_VIEW_BASE}?filename=${filename}&subfolder=agent%2Foutputs&type=output`

export const LABELED_ASSETS_INTRO = 'Here are your generated assets:'
export const SINGLE_NEWLINE_INTRO = 'Here are your outputs:'
const LABELED_ASSETS_USER_PROMPT =
  'Generate a short video clip and preview frame.'

export const LABELED_ASSETS_RUN_MODE: AgentRunMode = {
  mode: 'ask_approval',
  credit_limit: null,
}

function buildThreadMessages(assistantText: string): AgentMessage[] {
  return [
    {
      id: 'labeled-assets-user',
      thread_id: LABELED_ASSETS_THREAD_ID,
      turn_id: TURN_ID,
      seq: 1,
      role: 'user',
      status: 'complete',
      content: { text: LABELED_ASSETS_USER_PROMPT },
    },
    {
      id: TURN_ID,
      thread_id: LABELED_ASSETS_THREAD_ID,
      turn_id: TURN_ID,
      seq: 2,
      role: 'assistant',
      status: 'complete',
      content: { text: assistantText },
    },
  ]
}

export const LABELED_ASSETS_MESSAGES: AgentMessage[] = buildThreadMessages(
  [
    LABELED_ASSETS_INTRO,
    '',
    `Video: ${viewUrl(LABELED_VIDEO_FILENAME)}`,
    '',
    `Image: ${viewUrl(LABELED_IMAGE_FILENAME)}`,
    '',
    `See the result here: ${viewUrl(PROSE_IMAGE_FILENAME)} and tell me what you think.`,
  ].join('\n'),
)

export const SINGLE_NEWLINE_ASSETS_MESSAGES: AgentMessage[] =
  buildThreadMessages(
    [
      `${SINGLE_NEWLINE_INTRO}\nVideo: ${viewUrl(LABELED_VIDEO_FILENAME)}`,
      '',
      `Reference image:\n${viewUrl(PROSE_IMAGE_FILENAME)}`,
    ].join('\n'),
  )

export const LABELED_ASSETS_THREADS: AgentThreadListResponse = {
  threads: [
    {
      id: LABELED_ASSETS_THREAD_ID,
      title: 'Labeled asset previews',
      preview: LABELED_ASSETS_USER_PROMPT,
      workflow_id: '',
      status: 'active',
      message_count: LABELED_ASSETS_MESSAGES.length,
      created_at: SAVED_AT,
      updated_at: SAVED_AT,
      last_message_at: SAVED_AT,
    },
  ],
  pagination: { offset: 0, limit: 100, total: 1, has_more: false },
}
