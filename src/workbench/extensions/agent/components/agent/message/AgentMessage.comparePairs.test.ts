import { render, screen } from '@testing-library/vue'
import { assert, describe, expect, it, vi } from 'vitest'
import { nextTick, reactive } from 'vue'

import { i18n } from '@/i18n'
import {
  toTurnId,
  zAgentMessages,
  zAgentWsEvent
} from '@/workbench/extensions/agent/schemas/agentApiSchema'
import { createAgentEventTransport } from '@/workbench/extensions/agent/services/agent/agentEventTransport'
import type { AssistantMessage } from '@/workbench/extensions/agent/services/agent/agentMessageParts'
import { createAssistantMessage } from '@/workbench/extensions/agent/services/agent/agentMessageParts'
import { normalizeAgentTranscript } from '@/workbench/extensions/agent/services/agent/agentTranscript'
import type { ComparePair } from '@/workbench/extensions/agent/types/comparePair'

import AgentMessage from './AgentMessage.vue'

vi.mock(import('@/platform/auth/composables/useCurrentUser'))
vi.mock(import('@/platform/distribution/types'), () => ({ isCloud: true }))
vi.mock(import('@/platform/assets/utils/assetPreviewUtil'), () => ({
  findOutputAsset: vi.fn(async () => undefined),
  findServerPreviewUrl: vi.fn(async () => null),
  isAssetPreviewSupported: () => false
}))

const pair: ComparePair = {
  v: 1,
  kind: 'upscale',
  before: { filename: 'photo.png', subfolder: '', type: 'input' },
  after: { node_id: '9', filename: 'up.png', subfolder: '', type: 'output' },
  align: 'exact',
  job_id: 'job-1',
  job_started_at: '2026-12-04T10:00:00Z'
}

const reply = '![up.png](/api/view?filename=up.png&subfolder=&type=output)'

function liveTurn() {
  const message = reactive(createAssistantMessage(toTurnId('t1')))
  const transport = createAgentEventTransport(message, () => {})
  const ids = { message_id: 't1', thread_id: 'thread-1' }
  function send(type: string, data: object = {}) {
    const event = zAgentWsEvent.parse({ type, data: { ...ids, ...data } })
    assert(
      event.type === 'agent_tool_call' ||
        event.type === 'agent_message_delta' ||
        event.type === 'agent_message_done'
    )
    transport.ingest(event)
  }
  return {
    message,
    sendReply: () => send('agent_message_delta', { delta: reply }),
    sendPairs: (comparePairs: unknown) =>
      send('agent_tool_call', {
        tool_call_id: 'c1',
        tool_name: 'wait_for_job',
        status: 'success',
        compare_pairs: comparePairs
      }),
    finish: () => send('agent_message_done')
  }
}

function liveMessage(comparePairs: unknown): AssistantMessage {
  const turn = liveTurn()
  turn.sendPairs(comparePairs)
  turn.sendReply()
  turn.finish()
  return turn.message
}

function restoredMessage(comparePairs: unknown): AssistantMessage {
  const rows = zAgentMessages.parse([
    {
      id: 'row-1',
      thread_id: 'thread-1',
      seq: 1,
      role: 'assistant',
      status: 'complete',
      turn_id: 't1',
      content: {
        text: reply,
        tool_calls: [
          {
            id: 'c1',
            tool_call_id: 'c1',
            tool_name: 'wait_for_job',
            status: 'success',
            compare_pairs: comparePairs
          }
        ]
      }
    }
  ])
  const [message] = normalizeAgentTranscript(rows).messages
  assert(message)
  return message
}

describe('AgentMessage compare pairs while a reply streams', () => {
  it('turns the mounted reply image into a slider when its pair arrives', async () => {
    const turn = liveTurn()
    turn.sendReply()
    render(AgentMessage, {
      props: { message: turn.message },
      global: { plugins: [i18n] }
    })
    expect(
      await screen.findByRole('img', { name: 'up.png' })
    ).toBeInTheDocument()
    expect(screen.queryByTestId('reply-compare-asset')).toBeNull()

    turn.sendPairs([pair])

    expect(await screen.findByTestId('reply-compare-asset')).toBeInTheDocument()
    turn.finish()
    await nextTick()
    expect(screen.getByTestId('reply-compare-asset')).toBeInTheDocument()
  })
})

it('shows the slider on the reply image the restored tool call paired', () => {
  render(AgentMessage, {
    props: { message: restoredMessage([pair]) },
    global: { plugins: [i18n] }
  })

  expect(screen.getByTestId('reply-compare-asset')).toBeInTheDocument()
})

describe.for([
  ['a live turn', liveMessage],
  ['a reloaded turn', restoredMessage]
] as const)('AgentMessage compare pairs on %s', ([, build]) => {
  it('keeps the plain image and the tool call when the pairs are malformed', () => {
    const message = build([{ v: 2 }])
    render(AgentMessage, {
      props: { message },
      global: { plugins: [i18n] }
    })

    expect(message.parts.some((part) => part.type === 'tool')).toBe(true)
    expect(screen.queryByTestId('reply-compare-asset')).toBeNull()
    expect(screen.getByTestId('reply-image-preview')).toBeInTheDocument()
  })
})
