import fs from 'fs'

import type {
  AgentAskResolvedData,
  AgentPendingAskUser,
} from '@comfyorg/ingest-types'
import { reportError } from '@comfyorg/telemetry/reportError'
import { assert, describe, expect, it, vi } from 'vitest'

import { STALE_AFTER_MS } from '@/workbench/extensions/agent/crdt/lifecycleTiming'
import type { AgentMessages } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import {
  toTurnId,
  zAgentWsEvent,
} from '@/workbench/extensions/agent/schemas/agentApiSchema'

import type { AgentChatEvent, CanvasSyncEvidence } from './agentEventTransport'
import {
  createAgentEventTransport,
  LATE_CANVAS_CONFIRMATION_MS,
} from './agentEventTransport'
import type {
  AssistantMessage,
  TextPart,
  ThinkingPart,
  ToolPart,
} from './agentMessageParts'
import { createAssistantMessage } from './agentMessageParts'
import { normalizeAgentTranscript } from './agentTranscript'
import { createUndeliverableAskReporter } from './undeliverableAskReporter'

const fixtureText = import.meta.glob(
  '../../schemas/__fixtures__/agent/*.jsonl',
  { query: '?raw', import: 'default', eager: true },
)

function fixtureFor(name: string): string {
  const path = Object.keys(fixtureText).find((p) => p.endsWith(`/${name}`))
  if (!path) throw new Error(`fixture not found: ${name}`)
  return fixtureText[path]
}

interface WsLine {
  frame: unknown
}

function chatEventsFor(fixture: string, messageId: string): AgentChatEvent[] {
  const events: AgentChatEvent[] = []
  for (const line of fixtureFor(fixture).split('\n')) {
    if (!line.trim()) continue
    const { frame } = JSON.parse(line) as WsLine
    const parsed = zAgentWsEvent.safeParse(frame)
    if (!parsed.success) continue
    const event = parsed.data
    if (event.data.message_id !== messageId) continue
    events.push(event)
  }
  return events
}

const T = toTurnId('t1')
const WORKFLOW_ID = 'f2b4c6d8-1a3e-4b5c-9d7e-0f1a2b3c4d5e'

function drive(events: AgentChatEvent[]): AssistantMessage {
  const message = createAssistantMessage(T)
  const emit = vi.fn<(m: AssistantMessage) => void>()
  const transport = createAgentEventTransport(message, emit)
  for (const event of events) transport.ingest(event)
  return emit.mock.calls.at(-1)?.[0] ?? message
}

function driveInFreshTurnsSharingOneReporter(events: AgentChatEvent[]): void {
  const { report } = createUndeliverableAskReporter()
  for (const event of events)
    createAgentEventTransport(
      createAssistantMessage(T),
      vi.fn(),
      undefined,
      undefined,
      report,
    ).ingest(event)
}

function thinking(delta: string, tool_call_id?: string): AgentChatEvent {
  return {
    type: 'agent_thinking',
    data: {
      delta,
      message_id: 'm',
      thread_id: 't',
      ...(tool_call_id !== undefined && { tool_call_id }),
    },
  }
}

function thinkingDraft(text: string): AgentChatEvent {
  return {
    type: 'agent_thinking_draft',
    data: { text, message_id: 'm', thread_id: 't' },
  }
}

function toolCallDraft(
  tool_name: string,
  tool_call_id: string,
): AgentChatEvent {
  return {
    type: 'agent_tool_call_draft',
    data: { tool_call_id, tool_name, message_id: 'm', thread_id: 't' },
  }
}

function thinkingTexts(message: AssistantMessage): string[] {
  return message.parts.flatMap((part) =>
    part.type === 'thinking' ? [part.text] : [],
  )
}

function toolCall(
  tool_name: string,
  status: 'running' | 'success' | 'error',
  tool_call_id = `call-${tool_name}`,
  skill?: string,
  correlation?: { workflow_id: string; op_ids: string[] },
): AgentChatEvent {
  return {
    type: 'agent_tool_call',
    data: {
      tool_call_id,
      tool_name,
      status,
      skill,
      ...correlation,
      message_id: 'm',
      thread_id: 't',
    },
  }
}

function delta(text: string): AgentChatEvent {
  return {
    type: 'agent_message_delta',
    data: { delta: text, message_id: 'm', thread_id: 't' },
  }
}

function draft(text: string): AgentChatEvent {
  return zAgentWsEvent.parse({
    type: 'agent_message_draft',
    data: { text, message_id: 'm', thread_id: 't' },
  })
}

function activeTab(
  workflow_id: string,
  name?: string,
  node_locator_id?: string,
): AgentChatEvent {
  return {
    type: 'agent_active_tab',
    data: {
      workflow_id,
      name,
      node_locator_id,
      message_id: 'm',
      thread_id: 't',
    },
  }
}

function liveCanvasEvidence(
  workflowId: string,
  opIds: readonly string[] = [],
): CanvasSyncEvidence {
  return { workflowId, opIds, isLive: true }
}

function runApproval(
  askId = 'turn-1:call-1',
  kind = 'run_approval',
): AgentChatEvent {
  return zAgentWsEvent.parse({
    type: 'agent_ask',
    data: {
      thread_id: 't',
      message_id: 'm',
      ask_id: askId,
      kind,
      context: {
        workflow_id: 'workflow-1',
        workflow_name: 'Portrait workflow',
      },
      prompt: 'Run workflow “Portrait workflow”?',
      options: [
        { id: 'run', label: 'Run' },
        { id: 'cancel', label: 'Cancel' },
      ],
      min_selections: 1,
      max_selections: 1,
      allow_other: false,
    },
  })
}

function askResolved(
  askId = 'turn-1:call-1',
  selected: AgentAskResolvedData['selected'] = ['run'],
  status: AgentAskResolvedData['status'] = 'answered',
): AgentChatEvent {
  return zAgentWsEvent.parse({
    type: 'agent_ask_resolved',
    data: {
      thread_id: 't',
      message_id: 'm',
      ask_id: askId,
      status,
      selected,
    },
  })
}

function askUser(
  askId = 'ask-1',
  overrides: Partial<AgentPendingAskUser> = {},
): AgentChatEvent {
  return zAgentWsEvent.parse({
    type: 'agent_ask',
    data: {
      thread_id: 't',
      message_id: 'm',
      ask_id: askId,
      kind: 'ask_user',
      prompt: 'Which style?',
      options: [
        { id: 'oil', label: 'Oil painting', description: 'Thick strokes' },
        { id: 'ink', label: 'Ink sketch' },
      ],
      min_selections: 1,
      max_selections: 1,
      allow_other: true,
      ...overrides,
    },
  })
}

const parts = (m: AssistantMessage) => m.parts
const toolParts = (m: AssistantMessage): ToolPart[] =>
  m.parts.filter((p): p is ToolPart => p.type === 'tool')
const textParts = (m: AssistantMessage): TextPart[] =>
  m.parts.filter((p): p is TextPart => p.type === 'text')
const thinkingParts = (m: AssistantMessage): ThinkingPart[] =>
  m.parts.filter((p): p is ThinkingPart => p.type === 'thinking')

describe('agentEventTransport fixture replay', () => {
  it('ws-turn-edit: four settled tools then the reply text', () => {
    const events = chatEventsFor(
      'ws-turn-edit.jsonl',
      '172a6ede-7ab7-4b01-83b6-5b15f66dee4b',
    )
    const replyText = events
      .filter((e) => e.type === 'agent_message_delta')
      .map((e) => e.data.delta)
      .join('')

    const message = drive(events)

    expect(
      toolParts(message).map((p) => ({
        name: p.name,
        ok: p.ok,
        state: p.state,
      })),
    ).toEqual([
      { name: 'list_slots', ok: true, state: 'done' },
      { name: 'ls_nodes', ok: true, state: 'done' },
      { name: 'set_widget', ok: true, state: 'done' },
      { name: 'set_widget', ok: true, state: 'done' },
    ])
    const texts = textParts(message)
    expect(texts).toHaveLength(1)
    expect(texts[0]).toMatchObject({ text: replyText, state: 'done' })
    expect(parts(message).at(-1)).toBe(texts[0])
    expect(message.streaming).toBe(false)
    expect(message.thinking).toBe(false)
  })

  it('ws-turn-cancelled: one reply text part, settled', () => {
    const events = chatEventsFor(
      'ws-turn-cancelled.jsonl',
      '5d7c81a9-31f5-42f8-81c0-7525473da046',
    )
    const message = drive(events)

    const texts = textParts(message)
    expect(texts).toHaveLength(1)
    expect(texts[0]).toMatchObject({
      text: 'Stopped at your request.',
      state: 'done',
    })
    expect(toolParts(message)).toHaveLength(0)
    expect(message.streaming).toBe(false)
  })
})

describe('agentEventTransport reply draft replay', () => {
  // Recorded on a preview environment (Comfy-Org/cloud#10351): one narration
  // round, then the resumed wait_for_job and the reply streaming as drafts.
  const events = chatEventsFor(
    'ws-turn-reply-drafts.jsonl',
    '3d3cdb02-8d48-4fdc-8ab1-d8c18b07772e',
  )
  const drafts = events.filter(
    (e): e is Extract<AgentChatEvent, { type: 'agent_message_draft' }> =>
      e.type === 'agent_message_draft',
  )
  const finals = events.filter(
    (e): e is Extract<AgentChatEvent, { type: 'agent_message_delta' }> =>
      e.type === 'agent_message_delta',
  )

  it('shows the reply as it streams, with the narration draft already gone', () => {
    const lastDraft = drafts.at(-1)
    assert.exists(lastDraft, 'the recording holds no drafts')
    const message = drive(events.slice(0, events.indexOf(lastDraft) + 1))

    expect(drafts.length).toBeGreaterThan(1)
    expect(textParts(message).map((p) => p.text)).toEqual([lastDraft.data.text])
    // What streamed is the start of the answer the turn delivered.
    expect(finals[0].data.delta.startsWith(lastDraft.data.text)).toBe(true)
  })

  it('settles on the final answer alone', () => {
    const message = drive(events)

    expect(finals).toHaveLength(1)
    expect(textParts(message).map((p) => p.text)).toEqual([
      finals[0].data.delta,
    ])
    expect(message.streaming).toBe(false)
  })
})

describe('agentEventTransport credit usage', () => {
  it('keeps the server-reported turn charge on the settled message', () => {
    const message = drive([
      {
        type: 'agent_message_done',
        data: {
          message_id: 'm',
          thread_id: 't',
          usage: { charge_micro_usd: 6038 },
        },
      },
    ])

    expect(message.streaming).toBe(false)
    expect(message.creditsUsed).toBeCloseTo(1.274)
  })
})

describe('agentEventTransport model refusal', () => {
  function refusedTurn(refusal: {
    kind: string
    can_add_credit: boolean
  }): AssistantMessage {
    return drive([
      delta('You are out of credits.'),
      {
        type: 'agent_message_done',
        data: { message_id: 'm', thread_id: 't', usage: null, refusal },
      },
    ])
  }

  it('ends a turn refused for credit with a paywall under the refusal text', () => {
    const message = refusedTurn({ kind: 'no_funds', can_add_credit: true })

    expect(message.streaming).toBe(false)
    expect(message.parts).toEqual([
      { type: 'text', text: 'You are out of credits.', state: 'done' },
      { type: 'paywall' },
    ])
  })

  it.for([
    'manual_block',
    'payment_required',
    'auth',
    'rate_limit',
    'new_kind',
  ])(
    'shows only the text for a %s refusal, which credit does not clear',
    (kind) => {
      const message = refusedTurn({ kind, can_add_credit: false })

      expect(message.parts.map(({ type }) => type)).toEqual(['text'])
    },
  )
})

describe('agentEventTransport thinking chip', () => {
  it('thinking before any text opens a retained activity part', () => {
    const message = drive([thinking('planning')])
    expect(message.thinking).toBe(true)
    expect(thinkingParts(message)).toEqual([
      { type: 'thinking', text: 'planning', state: 'streaming' },
    ])
  })

  it('thinking after prior text and tools reopens the status', () => {
    const message = drive([
      delta('before'),
      toolCall('run', 'success'),
      delta('after'),
      thinking('Planning the next step'),
    ])

    expect(message.parts.map((part) => part.type)).toEqual([
      'text',
      'tool',
      'text',
      'thinking',
    ])
    expect(message.thinking).toBe(true)
    expect(message.thinkingText).toBe('Planning the next step')
  })
})

describe('agentEventTransport thinking narration', () => {
  it('thinking deltas accumulate into thinkingText on the snapshot', () => {
    const message = drive([thinking('Reading '), thinking('the graph')])
    expect(message.thinkingText).toBe('Reading the graph')
    expect(thinkingParts(message)).toEqual([
      { type: 'thinking', text: 'Reading the graph', state: 'streaming' },
    ])
  })

  it('a tool call clears the live narration but retains the completed step', () => {
    vi.spyOn(Date, 'now').mockReturnValueOnce(1000).mockReturnValueOnce(2300)
    const message = drive([
      thinking('Adding a node'),
      toolCall('add_node', 'success'),
    ])
    expect(message.thinkingText).toBeUndefined()
    expect(thinkingParts(message)).toEqual([
      {
        type: 'thinking',
        text: 'Adding a node',
        state: 'done',
        durationMs: 1300,
      },
    ])
  })

  it('a tool call after thinking clears the thinking status', () => {
    const message = drive([
      thinking('Adding a node'),
      toolCall('add_node', 'success'),
    ])
    expect(message.thinking).toBe(false)
  })

  it('the first text delta clears the live narration but retains the step', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1000)
    const message = drive([thinking('Writing a reply'), delta('Here')])
    expect(message.thinkingText).toBeUndefined()
    expect(thinkingParts(message)).toEqual([
      { type: 'thinking', text: 'Writing a reply', state: 'done' },
    ])
  })

  it('settle clears the live narration but retains the completed step', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit)
    vi.spyOn(Date, 'now').mockReturnValue(1000)
    transport.ingest(thinking('Wrapping up'))
    transport.settle()
    const final = emit.mock.calls.at(-1)?.[0] ?? message
    expect(final.thinkingText).toBeUndefined()
    expect(thinkingParts(final)).toEqual([
      { type: 'thinking', text: 'Wrapping up', state: 'done' },
    ])
  })

  it('each emit is a distinct snapshot whose parts array ignores later events', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit)

    transport.ingest(thinking('First'))
    const first = emit.mock.calls.at(-1)![0]
    const firstPartsLength = first.parts.length
    transport.ingest(toolCall('add_node', 'success'))
    const second = emit.mock.calls.at(-1)![0]

    expect(second).not.toBe(first)
    expect(second.parts).not.toBe(first.parts)
    expect(first.parts).toHaveLength(firstPartsLength)
    expect(first.parts[0]).toEqual({
      type: 'thinking',
      text: 'First',
      state: 'streaming',
    })
  })

  it('retains alternating reasoning and tool events in transcript order', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1000)
    const message = drive([
      thinking('Inspecting the graph'),
      toolCall('list_slots', 'success'),
      thinking('Applying the edit'),
      toolCall('set_widget', 'success'),
    ])
    expect(message.parts).toEqual([
      {
        type: 'thinking',
        text: 'Inspecting the graph',
        state: 'done',
      },
      expect.objectContaining({ type: 'tool', name: 'list_slots' }),
      { type: 'thinking', text: 'Applying the edit', state: 'done' },
      expect.objectContaining({ type: 'tool', name: 'set_widget' }),
    ])
  })
})

describe('agentEventTransport rounds restored by a reload (FRONT-3723)', () => {
  function reloadedMidTurn(): AssistantMessage {
    const streamingRow: AgentMessages[number] = {
      id: 'row-1',
      thread_id: 'thread-1',
      seq: 1,
      role: 'assistant',
      status: 'streaming',
      turn_id: 't1',
      content: {
        text: '',
        thinking: [{ text: 'Round one.', tool_call_id: 'call-1' }],
        tool_calls: [
          {
            id: 'audit-row-uuid-1',
            tool_call_id: 'call-1',
            tool_name: 'add_node',
            status: 'success',
          },
        ],
      },
    }
    return normalizeAgentTranscript([streamingRow]).messages[0]
  }

  it('drops the live frames of a round the stored row already restored', () => {
    const message = reloadedMidTurn()
    const transport = createAgentEventTransport(message, vi.fn())

    transport.ingest(thinkingDraft('Round on'))
    transport.ingest(thinking('Round one.', 'call-1'))
    transport.ingest(toolCall('add_node', 'success', 'call-1'))
    transport.ingest(thinking('Round two.', 'call-2'))

    expect(thinkingTexts(message)).toEqual(['Round one.', 'Round two.'])
    expect(message.thinkingText).toBe('Round two.')
  })

  it('withdraws the draft of a restored round instead of leaving it streaming', () => {
    const message = reloadedMidTurn()
    const transport = createAgentEventTransport(message, vi.fn())

    transport.ingest(thinkingDraft('Round on'))
    transport.ingest(thinking('Round one.', 'call-1'))

    expect(thinkingTexts(message)).toEqual(['Round one.'])
    expect(message.thinking).toBe(false)
    expect(message.thinkingText).toBeUndefined()
  })

  it('keeps every frame of a round that was not restored', () => {
    const message = reloadedMidTurn()
    const transport = createAgentEventTransport(message, vi.fn())

    transport.ingest(thinking('Reading ', 'call-2'))
    transport.ingest(thinking('the graph', 'call-2'))
    transport.ingest(thinking(' and more'))

    expect(thinkingTexts(message)).toEqual([
      'Round one.',
      'Reading the graph and more',
    ])
  })
})

describe('agentEventTransport text and tool parts', () => {
  it('two deltas append into one text part', () => {
    const message = drive([delta('foo '), delta('bar')])
    const texts = textParts(message)
    expect(texts).toHaveLength(1)
    expect(texts[0].text).toBe('foo bar')
  })

  it('a delta with no prior thinking opens a text part directly', () => {
    const message = drive([delta('hi')])
    expect(textParts(message)).toHaveLength(1)
    expect(textParts(message)[0].text).toBe('hi')
  })

  it('delta -> tool -> delta yields text, tool, text as three parts', () => {
    const message = drive([
      delta('before'),
      toolCall('run', 'success'),
      delta('after'),
    ])
    expect(parts(message).map((p) => p.type)).toEqual(['text', 'tool', 'text'])
    expect(textParts(message).map((p) => p.text)).toEqual(['before', 'after'])
  })

  it('a tool with status error settles ok false, state done', () => {
    const message = drive([toolCall('run', 'error')])
    expect(toolParts(message)[0]).toMatchObject({
      state: 'done',
      ok: false,
    })
  })

  it('folds running and success frames into one tool lifecycle', () => {
    const message = drive([
      toolCall('run', 'running', 'call-1'),
      toolCall('run', 'success', 'call-1'),
    ])

    expect(toolParts(message)).toEqual([
      {
        type: 'tool',
        callId: 'call-1',
        name: 'run',
        skill: undefined,
        state: 'done',
        ok: true,
        durationMs: undefined,
        startedAtMs: expect.any(Number),
      },
    ])
  })

  it('updates an already-restored tool part in place instead of duplicating it', () => {
    const restored: ToolPart = {
      type: 'tool',
      callId: 'call-1',
      name: 'run',
      state: 'streaming',
    }
    const message = createAssistantMessage(T)
    message.parts = [restored]
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit)

    transport.ingest(toolCall('run', 'success', 'call-1'))

    expect(toolParts(message)).toEqual([
      {
        type: 'tool',
        callId: 'call-1',
        name: 'run',
        state: 'done',
        ok: true,
        durationMs: undefined,
      },
    ])
  })

  it('updates a persisted-then-restored tool part in place when a live frame carries a different id than the audit row', () => {
    // The audit row's own id and the provider tool_call_id it was recorded
    // under are deliberately DIFFERENT here (unlike 'call-1' reused for
    // both elsewhere in this file) so this test actually exercises the
    // mismatch: a live agent_tool_call frame keys on tool_call_id, not the
    // audit row's id, so callId must be derived from tool_call_id or the
    // restored part and the live update never match.
    const persistedRow: AgentMessages[number] = {
      id: 'row-1',
      thread_id: 'thread-1',
      seq: 1,
      role: 'assistant',
      status: 'complete',
      turn_id: 't1',
      content: {
        text: '',
        tool_calls: [
          {
            id: 'audit-row-uuid-1',
            tool_call_id: 'call-1',
            tool_name: 'run',
            status: 'error',
          },
        ],
      },
    }
    const { messages } = normalizeAgentTranscript([persistedRow])
    const message = messages[0]
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit)

    transport.ingest(toolCall('run', 'success', 'call-1'))

    expect(toolParts(message)).toEqual([
      {
        type: 'tool',
        callId: 'call-1',
        name: 'run',
        state: 'done',
        ok: true,
        durationMs: undefined,
      },
    ])
  })

  it('preserves the skill name across the load lifecycle', () => {
    const message = drive([
      toolCall('load_skill', 'running', 'call-1', 'comfy-director'),
      toolCall('load_skill', 'success', 'call-1'),
    ])

    expect(toolParts(message)[0]).toMatchObject({
      name: 'load_skill',
      skill: 'comfy-director',
      state: 'done',
    })
  })

  it.for([null, ''] as const)(
    'preserves the running skill when completion carries %j',
    (skill) => {
      const running = zAgentWsEvent.parse({
        type: 'agent_tool_call',
        data: {
          tool_call_id: 'call-1',
          tool_name: 'load_skill',
          status: 'running',
          skill: 'comfy-director',
          message_id: 'm',
          thread_id: 't',
        },
      })
      const completed = zAgentWsEvent.parse({
        type: 'agent_tool_call',
        data: {
          tool_call_id: 'call-1',
          tool_name: 'load_skill',
          status: 'success',
          skill,
          message_id: 'm',
          thread_id: 't',
        },
      })

      const message = drive([running, completed])

      expect(toolParts(message)[0]).toMatchObject({
        skill: 'comfy-director',
        state: 'done',
        ok: true,
      })
    },
  )

  it('keeps the download file name from the running frame through completion', () => {
    const running = zAgentWsEvent.parse({
      type: 'agent_tool_call',
      data: {
        tool_call_id: 'call-1',
        tool_name: 'bash',
        status: 'running',
        download: 'flux1-dev.safetensors',
        message_id: 'm',
        thread_id: 't',
      },
    })
    const completed = zAgentWsEvent.parse({
      type: 'agent_tool_call',
      data: {
        tool_call_id: 'call-1',
        tool_name: 'bash',
        status: 'success',
        message_id: 'm',
        thread_id: 't',
      },
    })

    const message = drive([running, completed])

    expect(toolParts(message)[0]).toMatchObject({
      name: 'bash',
      download: 'flux1-dev.safetensors',
      state: 'done',
      ok: true,
    })
  })

  it('carries download progress from re-sent running frames and drops it at the end', () => {
    const frame = (data: Record<string, unknown>) =>
      zAgentWsEvent.parse({
        type: 'agent_tool_call',
        data: {
          tool_call_id: 'call-1',
          tool_name: 'bash',
          download: 'flux1-dev.safetensors',
          message_id: 'm',
          thread_id: 't',
          ...data,
        },
      })
    const message = createAssistantMessage(T)
    const transport = createAgentEventTransport(message, vi.fn())

    transport.ingest(frame({ status: 'running' }))
    expect(toolParts(message)[0].downloadBytes).toBeUndefined()

    transport.ingest(frame({ status: 'running', download_bytes: 1024 }))
    expect(toolParts(message)[0]).toMatchObject({ downloadBytes: 1024 })
    expect(toolParts(message)[0].downloadTotalBytes).toBeUndefined()

    transport.ingest(
      frame({
        status: 'running',
        download_bytes: 2048,
        download_total_bytes: 4096,
      }),
    )
    expect(toolParts(message)[0]).toMatchObject({
      downloadBytes: 2048,
      downloadTotalBytes: 4096,
    })

    transport.ingest(frame({ status: 'success' }))
    expect(toolParts(message)[0]).toMatchObject({ state: 'done', ok: true })
    expect(toolParts(message)[0].downloadBytes).toBeUndefined()
    expect(toolParts(message)[0].downloadTotalBytes).toBeUndefined()
  })

  it('publishes snapshots when re-sent running frames update only download progress', () => {
    const frame = (data: Record<string, unknown>) =>
      zAgentWsEvent.parse({
        type: 'agent_tool_call',
        data: {
          tool_call_id: 'call-1',
          tool_name: 'bash',
          download: 'flux1-dev.safetensors',
          status: 'running',
          message_id: 'm',
          thread_id: 't',
          ...data,
        },
      })
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit)

    transport.ingest(frame({}))
    expect(emit).toHaveBeenCalledTimes(1)

    transport.ingest(frame({ download_bytes: 1024 }))
    expect(emit).toHaveBeenCalledTimes(2)
    expect(toolParts(emit.mock.calls[1][0])[0]).toMatchObject({
      downloadBytes: 1024,
    })
    expect(
      toolParts(emit.mock.calls[1][0])[0].downloadTotalBytes,
    ).toBeUndefined()

    transport.ingest(
      frame({ download_bytes: 1024, download_total_bytes: 4096 }),
    )
    expect(emit).toHaveBeenCalledTimes(3)
    expect(toolParts(emit.mock.calls[2][0])[0]).toMatchObject({
      downloadBytes: 1024,
      downloadTotalBytes: 4096,
    })

    transport.ingest(
      frame({ download_bytes: 1024, download_total_bytes: 4096 }),
    )
    expect(emit).toHaveBeenCalledTimes(3)
  })

  it('keeps a size-only frame until progress reports that the size is unknown', () => {
    const frame = (data: Record<string, unknown>) =>
      zAgentWsEvent.parse({
        type: 'agent_tool_call',
        data: {
          tool_call_id: 'call-1',
          tool_name: 'bash',
          status: 'running',
          message_id: 'm',
          thread_id: 't',
          ...data,
        },
      })
    const message = createAssistantMessage(T)
    const transport = createAgentEventTransport(message, vi.fn())

    transport.ingest(frame({ download_total_bytes: 4096 }))
    expect(toolParts(message)[0]).toMatchObject({ downloadTotalBytes: 4096 })
    expect(toolParts(message)[0].downloadBytes).toBeUndefined()

    transport.ingest(
      frame({ download_bytes: 1024, download_total_bytes: 4096 }),
    )
    transport.ingest(frame({ download: 'a.safetensors' }))
    expect(toolParts(message)[0]).toMatchObject({
      downloadBytes: 1024,
      downloadTotalBytes: 4096,
    })

    transport.ingest(frame({ download_bytes: 2048 }))
    expect(toolParts(message)[0]).toMatchObject({ downloadBytes: 2048 })
    expect(toolParts(message)[0].downloadTotalBytes).toBeUndefined()

    transport.ingest(frame({ download_total_bytes: 4096 }))
    expect(toolParts(message)[0]).toMatchObject({
      downloadBytes: 2048,
      downloadTotalBytes: 4096,
    })

    transport.ingest(frame({ download: 'a.safetensors', download_bytes: 1 }))
    expect(toolParts(message)[0]).toMatchObject({ downloadBytes: 1 })
    expect(toolParts(message)[0].downloadTotalBytes).toBeUndefined()

    transport.ingest(frame({ download_total_bytes: 4096 }))
    expect(toolParts(message)[0]).toMatchObject({
      downloadBytes: 1,
      downloadTotalBytes: 4096,
    })

    transport.ingest(frame({ download: 'b.safetensors' }))
    expect(toolParts(message)[0]).toMatchObject({ download: 'b.safetensors' })
    expect(toolParts(message)[0].downloadBytes).toBeUndefined()
    expect(toolParts(message)[0].downloadTotalBytes).toBeUndefined()

    transport.ingest(
      frame({
        download: 'c.safetensors',
        download_bytes: 512,
        download_total_bytes: 2048,
      }),
    )
    expect(toolParts(message)[0]).toMatchObject({
      download: 'c.safetensors',
      downloadBytes: 512,
      downloadTotalBytes: 2048,
    })
  })

  it('ignores a malformed download size instead of dropping the frame', () => {
    const event = zAgentWsEvent.parse({
      type: 'agent_tool_call',
      data: {
        tool_call_id: 'call-1',
        tool_name: 'bash',
        status: 'running',
        download: 'flux1-dev.safetensors',
        download_bytes: -5,
        download_total_bytes: 0,
        message_id: 'm',
        thread_id: 't',
      },
    })

    const message = drive([event])

    expect(toolParts(message)[0]).toMatchObject({
      download: 'flux1-dev.safetensors',
      state: 'streaming',
    })
    expect(toolParts(message)[0].downloadBytes).toBeUndefined()
  })

  it('stamps a tool part with the client clock of its first frame only', () => {
    const message = createAssistantMessage(T)
    const transport = createAgentEventTransport(message, vi.fn())

    vi.setSystemTime(1_000)
    transport.ingest(toolCall('run', 'running', 'call-1'))
    vi.setSystemTime(3_000)
    transport.ingest(toolCall('run', 'running', 'call-1'))
    vi.setSystemTime(5_000)
    transport.ingest(toolCall('run', 'success', 'call-1'))

    expect(toolParts(message)[0]).toMatchObject({ startedAtMs: 1_000 })
  })

  it('leaves the start time unset when the first frame seen is terminal', () => {
    const message = drive([toolCall('run', 'success', 'call-1')])

    expect(toolParts(message)[0].startedAtMs).toBeUndefined()
  })

  it('preserves a parsed running frame skill through an unnamed completion', () => {
    const running = zAgentWsEvent.parse({
      type: 'agent_tool_call',
      data: {
        tool_call_id: 'call-1',
        tool_name: 'load_skill',
        status: 'running',
        skill: 'comfy-director',
        message_id: 'm',
        thread_id: 't',
      },
    })
    const completed = zAgentWsEvent.parse({
      type: 'agent_tool_call',
      data: {
        tool_call_id: 'call-1',
        tool_name: 'load_skill',
        status: 'success',
        message_id: 'm',
        thread_id: 't',
      },
    })

    const message = drive([running, completed])

    expect(toolParts(message)[0]).toMatchObject({
      name: 'load_skill',
      skill: 'comfy-director',
      state: 'done',
      ok: true,
    })
  })
})

describe('agentEventTransport run approval', () => {
  it('places the approval card at the decision point in transcript order', () => {
    const message = drive([
      delta('before'),
      runApproval(),
      delta('after the decision'),
    ])

    expect(message.parts).toEqual([
      { type: 'text', text: 'before', state: 'done' },
      {
        type: 'runApproval',
        askId: 'turn-1:call-1',
        workflowId: 'workflow-1',
        workflowName: 'Portrait workflow',
      },
      { type: 'text', text: 'after the decision', state: 'streaming' },
    ])
  })

  it('leaves open transcript parts unchanged for a duplicate approval frame', () => {
    const message = drive([
      runApproval(),
      delta('before the delayed frame'),
      runApproval(),
    ])

    expect(message.parts).toEqual([
      {
        type: 'runApproval',
        askId: 'turn-1:call-1',
        workflowId: 'workflow-1',
        workflowName: 'Portrait workflow',
      },
      { type: 'text', text: 'before the delayed frame', state: 'streaming' },
    ])
  })

  it('removes only the matching approval when the ask resolves', () => {
    const message = drive([
      runApproval('ask-1'),
      runApproval('ask-2'),
      askResolved('ask-1'),
    ])

    expect(
      message.parts.flatMap((part) =>
        (part as { type: string }).type === 'runApproval'
          ? [(part as { askId: string }).askId]
          : [],
      ),
    ).toEqual(['ask-2'])
    expect(message.streaming).toBe(true)
  })

  it('reports an ask_user with nothing to choose as unrendered and says so', () => {
    const message = drive([
      askUser('ask-user-1', { options: [], allow_other: false }),
    ])

    expect(message.parts).toEqual([
      { type: 'askUnavailable', askId: 'ask-user-1' },
    ])
    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        tags: expect.objectContaining({
          reason: 'unrendered-kind',
          ask_kind: 'ask_user',
        }),
      }),
    )
  })

  it('reports a contract kind this panel has no card for as unrendered', () => {
    const message = drive([runApproval('paused-1', 'paused')])

    expect(message.parts).toEqual([
      { type: 'askUnavailable', askId: 'paused-1' },
    ])
    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        tags: expect.objectContaining({
          reason: 'unrendered-kind',
          ask_kind: 'paused',
        }),
      }),
    )
  })

  it('reports an ask kind outside the contract once, as unknown', () => {
    const message = drive([
      runApproval('unknown-1', 'some_new_kind'),
      runApproval('unknown-1', 'some_new_kind'),
    ])

    expect(message.parts).toEqual([
      { type: 'askUnavailable', askId: 'unknown-1' },
    ])
    expect(reportError).toHaveBeenCalledTimes(1)
    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        tags: {
          reason: 'unknown-kind',
          ask_kind: 'unknown',
        },
      }),
    )
  })

  it('reports an unrenderable ask first shown from history when its frame is replayed', () => {
    const message = createAssistantMessage(T)
    message.parts.push({ type: 'askUnavailable', askId: 'unknown-1' })
    const transport = createAgentEventTransport(message, vi.fn())

    transport.ingest(runApproval('unknown-1', 'some_new_kind'))

    expect(message.parts).toEqual([
      { type: 'askUnavailable', askId: 'unknown-1' },
    ])
    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        tags: expect.objectContaining({ reason: 'unknown-kind' }),
      }),
    )
  })

  it('bounds reported ask identities and evicts the oldest', () => {
    const asks = Array.from({ length: 33 }, (_, index) =>
      runApproval(`unknown-${index}`, 'unsupported'),
    )
    driveInFreshTurnsSharingOneReporter([...asks, asks[0]])

    expect(reportError).toHaveBeenCalledTimes(34)
  })

  it('drops the notice standing in for an unrenderable ask once it resolves', () => {
    const message = drive([
      runApproval('unknown-1', 'unsupported'),
      askResolved('unknown-1', null, 'cancelled'),
    ])

    expect(message.parts).toEqual([])
  })
})

describe('agentEventTransport ask_user', () => {
  it('renders the question at the decision point', () => {
    const message = drive([delta('before'), askUser()])

    expect(message.parts).toEqual([
      { type: 'text', text: 'before', state: 'done' },
      expect.objectContaining({ type: 'askUser', askId: 'ask-1' }),
    ])
    expect(reportError).not.toHaveBeenCalled()
  })

  it('keeps a single card when the same ask is delivered twice', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit)

    transport.ingest(askUser('ask-1'))
    transport.ingest(askUser('ask-1', { prompt: 'A replayed copy' }))

    expect(
      emit.mock.lastCall?.[0].parts.filter((part) => part.type === 'askUser'),
    ).toEqual([
      expect.objectContaining({ askId: 'ask-1', prompt: 'Which style?' }),
    ])
  })

  it.for([
    {
      name: 'answered',
      event: askResolved('ask-1', ['ink'], 'answered'),
      resolution: { status: 'answered', selected: ['ink'] },
    },
    {
      name: 'cancelled',
      event: askResolved('ask-1', null, 'cancelled'),
      resolution: { status: 'closed' },
    },
  ])(
    'keeps the card read-only with its resolution when $name',
    ({ event, resolution }) => {
      const message = drive([askUser('ask-1'), askUser('ask-2'), event])

      expect(message.parts).toMatchObject([
        { askId: 'ask-1', resolution },
        { askId: 'ask-2' },
      ])
      expect(message.parts[1]).not.toHaveProperty('resolution')
    },
  )

  it('keeps a named resolution when a later frame names nothing', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit)
    transport.ingest(askUser('ask-1'))

    transport.retireAskPart('ask-1', {
      status: 'answered',
      selected: [],
      otherText: 'watercolor',
    })
    transport.ingest(askResolved('ask-1', [], 'answered'))

    expect(emit.mock.lastCall?.[0].parts).toEqual([
      expect.objectContaining({
        type: 'askUser',
        resolution: {
          status: 'answered',
          selected: [],
          otherText: 'watercolor',
        },
      }),
    ])
  })
})

describe('agentEventTransport settle lifecycle', () => {
  it('settle mid-stream closes the open text part and clears streaming', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit)
    transport.ingest(delta('partial'))
    transport.settle()
    const final = emit.mock.calls.at(-1)?.[0] ?? message
    expect(textParts(final)[0]).toMatchObject({
      text: 'partial',
      state: 'done',
    })
    expect(final.streaming).toBe(false)
    expect(final.thinking).toBe(false)
  })

  it('a second settle is a no-op after the first', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit)
    transport.settle()
    const callsAfterFirst = emit.mock.calls.length
    transport.settle()
    expect(emit.mock.calls.length).toBe(callsAfterFirst)
  })

  it('events arriving after settle are ignored', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit)
    transport.ingest(delta('final'))
    transport.settle()
    const callsAfterSettle = emit.mock.calls.length

    transport.ingest(delta(' late'))
    transport.ingest(toolCall('late_tool', 'success'))

    expect(emit.mock.calls.length).toBe(callsAfterSettle)
    expect(textParts(message)[0]).toMatchObject({
      text: 'final',
      state: 'done',
    })
    expect(toolParts(message)).toHaveLength(0)
  })

  it('reports a late approval ask once after settle', () => {
    const message = createAssistantMessage(T)
    const transport = createAgentEventTransport(message, vi.fn())
    transport.settle()

    transport.ingest(runApproval('late-ask'))
    transport.ingest(runApproval('late-ask'))

    expect(reportError).toHaveBeenCalledTimes(1)
    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        tags: expect.objectContaining({ reason: 'settled-turn' }),
      }),
    )
  })

  it('records an explicitly targeted node link when the agent switches workflow tabs', () => {
    const message = drive([
      delta('opening it now'),
      activeTab('wf-1', 'Portrait upscale', 'root-a:42'),
      delta('and here it is'),
    ])

    // The link closes the open text part, so prose streamed after it starts a
    // new part below the card instead of being absorbed by the one above.
    expect(parts(message).map((part) => part.type)).toEqual([
      'text',
      'tabLink',
      'text',
    ])
    expect(parts(message)[1]).toEqual({
      type: 'tabLink',
      workflowId: 'wf-1',
      locatorId: 'root-a:42',
      name: 'Portrait upscale',
    })
  })

  it('closes thinking before recording a tab switch', () => {
    const message = drive([
      thinking('opening the workflow'),
      activeTab('wf-1', 'Portrait upscale'),
      thinking('checking its nodes'),
    ])

    expect(parts(message).map((part) => part.type)).toEqual([
      'thinking',
      'tabLink',
      'thinking',
    ])
    expect(thinkingParts(message)).toEqual([
      {
        type: 'thinking',
        text: 'opening the workflow',
        state: 'done',
      },
      {
        type: 'thinking',
        text: 'checking its nodes',
        state: 'streaming',
      },
    ])
    expect(message.thinkingText).toBe('checking its nodes')
  })

  it('links a tab once even when the agent keeps working between announcements', () => {
    const message = drive([
      activeTab('wf-1', 'First'),
      delta('adding the nodes'),
      toolCall('add_node', 'success'),
      activeTab('wf-1', 'First'),
    ])

    expect(
      parts(message).flatMap((part) =>
        part.type === 'tabLink' ? [part.workflowId] : [],
      ),
    ).toEqual(['wf-1'])
  })

  it('links distinct node targets within the same workflow', () => {
    const message = drive([
      activeTab('wf-1', 'First node', 'root-a:1'),
      activeTab('wf-1', 'Second node', 'root-a:2'),
      activeTab('wf-1', 'Second node', 'root-a:2'),
    ])

    expect(
      parts(message).flatMap((part) =>
        part.type === 'tabLink' ? [part.locatorId] : [],
      ),
    ).toEqual(['root-a:1', 'root-a:2'])
  })

  it('links a tab again when the agent returns to it after switching away', () => {
    const message = drive([
      activeTab('wf-1', 'First'),
      activeTab('wf-1', 'First'),
      activeTab('wf-2', 'Second'),
      activeTab('wf-1', 'First'),
    ])

    expect(
      parts(message).flatMap((part) =>
        part.type === 'tabLink' ? [part.workflowId] : [],
      ),
    ).toEqual(['wf-1', 'wf-2', 'wf-1'])
  })
})

describe('agentEventTransport tool call drafts', () => {
  it('shows a running row for a tool call the model is still writing', () => {
    const message = drive([
      thinkingDraft('Wiring the sampler'),
      toolCallDraft('run_script', 'call-1'),
    ])

    expect(message.parts.map((part) => part.type)).toEqual(['thinking', 'tool'])
    expect(message.parts[1]).toMatchObject({
      callId: 'call-1',
      name: 'run_script',
      state: 'streaming',
    })
  })

  it("keeps the round's thinking above the call once the round returns", () => {
    const message = drive([
      thinkingDraft('Wiring the sampler'),
      toolCallDraft('run_script', 'call-1'),
      thinking('Wiring the sampler now.'),
      toolCall('run_script', 'running', 'call-1'),
      toolCall('run_script', 'success', 'call-1'),
    ])

    expect(message.parts.map((part) => part.type)).toEqual(['thinking', 'tool'])
    expect(thinkingTexts(message)).toEqual(['Wiring the sampler now.'])
    expect(message.parts[1]).toMatchObject({
      callId: 'call-1',
      state: 'done',
      ok: true,
    })
  })

  it('takes the row back when the attempt is withdrawn', () => {
    const message = drive([
      toolCallDraft('run_script', 'call-1'),
      toolCallDraft('find_nodes', 'call-2'),
      toolCallDraft('', ''),
    ])

    expect(message.parts).toEqual([])
  })

  it('does not leave a draft row behind as a finished call when the turn ends', () => {
    const message = drive([
      toolCallDraft('run_script', 'call-1'),
      { type: 'agent_message_done', data: { message_id: 'm', thread_id: 't' } },
    ])

    expect(message.parts).toEqual([])
    expect(message.streaming).toBe(false)
  })

  it('ignores a draft for a call that is already running', () => {
    const message = drive([
      toolCall('run_script', 'running', 'call-1'),
      toolCallDraft('run_script', 'call-1'),
    ])

    expect(message.parts).toHaveLength(1)
  })

  it('emits the draft removal when the next active tab is unchanged', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit)

    transport.ingest(activeTab('wf-1', 'First'))
    transport.ingest(toolCallDraft('run_script', 'call-1'))
    transport.ingest(activeTab('wf-1', 'First'))

    expect(emit).toHaveBeenCalledTimes(3)
    expect(emit.mock.lastCall?.[0].parts).toEqual([
      {
        type: 'tabLink',
        workflowId: 'wf-1',
        locatorId: undefined,
        name: 'First',
      },
    ])
  })

  it('does not emit a repeated active tab when there is no draft to remove', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit)

    transport.ingest(activeTab('wf-1', 'First'))
    transport.ingest(activeTab('wf-1', 'First'))

    expect(emit).toHaveBeenCalledOnce()
  })

  it('removes the draft before showing an extension change', () => {
    const message = drive([
      toolCallDraft('install_pack', 'call-1'),
      zAgentWsEvent.parse({
        type: 'agent_extension_changed',
        data: {
          action: 'enabled',
          pack: 'comfy-cushions',
          agent_created: false,
          restart_required: true,
          message_id: 'm',
          thread_id: 't',
        },
      }),
    ])

    expect(message.parts).toEqual([
      {
        type: 'extensionChange',
        action: 'enabled',
        pack: 'comfy-cushions',
        agentCreated: false,
        restartRequired: true,
      },
    ])
  })

  it('keeps one real call through duplicate and late draft frames', () => {
    const message = drive([
      toolCallDraft('run_script', 'call-1'),
      thinking('Running the script.'),
      toolCall('run_script', 'running', 'call-1'),
      toolCallDraft('run_script', 'call-1'),
      toolCall('run_script', 'success', 'call-1'),
      toolCallDraft('run_script', 'call-1'),
    ])

    expect(toolParts(message)).toEqual([
      expect.objectContaining({
        callId: 'call-1',
        name: 'run_script',
        state: 'done',
        ok: true,
      }),
    ])
  })

  it('publishes nothing for a draft frame that changes nothing', () => {
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(createAssistantMessage(T), emit)
    const ingestAndCount = (event: AgentChatEvent) => {
      emit.mockClear()
      transport.ingest(event)
      return emit.mock.calls.length
    }

    expect({
      firstDraft: ingestAndCount(toolCallDraft('run_script', 'call-1')),
      repeatedDraft: ingestAndCount(toolCallDraft('run_script', 'call-1')),
      running: ingestAndCount(toolCall('run_script', 'running', 'call-1')),
      lateDraft: ingestAndCount(toolCallDraft('run_script', 'call-1')),
      withdrawalWithNoDraft: ingestAndCount(toolCallDraft('', '')),
    }).toEqual({
      firstDraft: 1,
      repeatedDraft: 0,
      running: 1,
      lateDraft: 0,
      withdrawalWithNoDraft: 0,
    })
  })
})

describe('agentEventTransport thinking drafts', () => {
  it('shows the thinking while the model is still writing it', () => {
    const message = drive([
      thinkingDraft('The user wants'),
      thinkingDraft('The user wants a looping video'),
    ])

    expect(thinkingTexts(message)).toEqual(['The user wants a looping video'])
    expect(message.thinking).toBe(true)
    expect(message.thinkingText).toBe('The user wants a looping video')
    expect(message.parts[0]).toMatchObject({ state: 'streaming' })
  })

  it("replaces the draft with the round's thinking instead of adding to it", () => {
    const message = drive([
      thinkingDraft('The user wants a looping'),
      thinking('The user wants a looping video.'),
    ])

    expect(thinkingTexts(message)).toEqual(['The user wants a looping video.'])
  })

  it('appends every block and the narration of the round after the draft', () => {
    const message = drive([
      thinkingDraft('First thought'),
      thinking('First thought.'),
      thinking(' Second thought.'),
      thinkingDraft(''),
    ])

    expect(thinkingTexts(message)).toEqual(['First thought. Second thought.'])
  })

  it('keeps thinking above the answer draft that followed it', () => {
    const message = drive([
      thinkingDraft('Thinking it over'),
      draft('Here is your'),
      thinking('Thinking it over fully.'),
    ])

    expect(message.parts.map((part) => part.type)).toEqual(['thinking', 'text'])
    expect(thinkingTexts(message)).toEqual(['Thinking it over fully.'])
  })

  it('starts a new row for the next round, keeping the last round', () => {
    const message = drive([
      thinkingDraft('Round one'),
      thinking('Round one.'),
      toolCall('search', 'running'),
      toolCall('search', 'success'),
      thinkingDraft('Round two'),
    ])

    expect(thinkingTexts(message)).toEqual(['Round one.', 'Round two'])
  })

  it('takes the draft back on an empty one, as a retried round sends', () => {
    const message = drive([
      thinkingDraft('half a thought'),
      thinkingDraft(''),
      thinkingDraft('a whole'),
    ])

    expect(thinkingTexts(message)).toEqual(['a whole'])
  })

  it('stops showing thinking when a failed round withdraws its draft', () => {
    const message = drive([thinkingDraft('half a thought'), thinkingDraft('')])

    expect(message.parts).toEqual([])
    expect(message.thinking).toBe(false)
    expect(message.thinkingText).toBeUndefined()
  })

  it('ignores a withdrawal when nothing is drafted', () => {
    const message = drive([thinking('Settled.'), thinkingDraft('')])

    expect(thinkingTexts(message)).toEqual(['Settled.'])
    expect(message.thinking).toBe(true)
  })

  it('does not merge a draft into thinking already on screen', () => {
    const message = drive([thinking('Earlier.'), thinkingDraft('Later')])

    expect(thinkingTexts(message)).toEqual(['Earlier.', 'Later'])
  })

  it.for([
    { name: 'a tool call', next: toolCall('search', 'running') },
    { name: 'the answer', next: delta('The answer') },
    {
      name: 'an active tab change',
      next: {
        type: 'agent_active_tab',
        data: { workflow_id: 'wf-1', message_id: 'm', thread_id: 't' },
      } satisfies AgentChatEvent,
    },
  ])('drops an unconfirmed draft at $name', ({ next }) => {
    expect(thinkingTexts(drive([thinkingDraft('unsigned'), next]))).toEqual([])
  })

  it('drops an unconfirmed draft when the turn settles', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit)
    transport.ingest(thinkingDraft('stopped mid-thought'))
    transport.settle()

    expect(thinkingTexts(emit.mock.calls.at(-1)?.[0] ?? message)).toEqual([])
  })

  it('keeps the row live when thinking resumes after an answer draft', () => {
    const message = drive([
      thinkingDraft('Thinking'),
      draft('Here is your'),
      draft(''),
      thinkingDraft('Thinking further'),
    ])

    expect(message.parts[0]).toMatchObject({
      type: 'thinking',
      text: 'Thinking further',
      state: 'streaming',
    })
    expect(message.thinking).toBe(true)
  })

  it('opens the row above an answer draft already on screen', () => {
    const message = drive([
      draft('Here is your'),
      thinkingDraft('Reconsidering'),
    ])

    expect(message.parts.map((part) => part.type)).toEqual(['thinking', 'text'])
  })

  it('keeps the rounds in arrival order under an answer draft that never settled', () => {
    const message = drive([
      draft('Here is your'),
      thinking('First thought.'),
      thinkingDraft('Second thought'),
    ])

    expect(thinkingTexts(message)).toEqual(['First thought.', 'Second thought'])
    expect(message.parts.map((part) => part.type)).toEqual([
      'thinking',
      'thinking',
      'text',
    ])
  })

  it('does not let an answer withdrawal take the thinking draft', () => {
    const message = drive([thinkingDraft('Still thinking'), draft('')])

    expect(thinkingTexts(message)).toEqual(['Still thinking'])
  })
})

describe('agentEventTransport reply drafts', () => {
  it('shows the answer while the model is still writing it', () => {
    const message = drive([
      toolCall('wait_for_job', 'success'),
      draft('Here is'),
      draft('Here is your video'),
    ])

    expect(textParts(message)).toEqual([
      { type: 'text', text: 'Here is your video', state: 'streaming' },
    ])
  })

  it('replaces the draft with the answer instead of appending to it', () => {
    const message = drive([draft('Here is your'), delta('Here is your video.')])

    expect(textParts(message).map((p) => p.text)).toEqual([
      'Here is your video.',
    ])
  })

  it('moves narration out of the reply once the round turns out to be one', () => {
    const message = drive([
      draft('Let me check the'),
      thinking('Let me check the widgets first'),
      toolCall('set_widget', 'running'),
    ])

    expect(textParts(message)).toEqual([])
    expect(thinkingParts(message).map((p) => p.text)).toEqual([
      'Let me check the widgets first',
    ])
  })

  it('keeps the answer on screen through the reasoning frame that precedes it', () => {
    const message = drive([
      draft('Here is your'),
      thinking('the render finished cleanly'),
    ])

    expect(textParts(message).map((p) => p.text)).toEqual(['Here is your'])
  })

  it("drops the draft at the round's first tool call", () => {
    const message = drive([draft('One moment'), toolCall('run', 'running')])

    expect(textParts(message)).toEqual([])
    expect(toolParts(message).map((p) => p.name)).toEqual(['run'])
  })

  it('keeps the answer on screen while a remember call waits on its approval card', () => {
    const message = drive([
      draft('Here is the full answer'),
      toolCall('remember', 'running'),
      runApproval('turn-1:call-remember', 'ask_user'),
    ])

    expect(textParts(message).map((p) => p.text)).toEqual([
      'Here is the full answer',
    ])
    expect(parts(message).map((p) => p.type)).toEqual([
      'text',
      'tool',
      expect.not.stringMatching(/^text$/),
    ])
  })

  it.for(['remember', 'forget'])(
    'keeps the answer on screen through a finished %s call',
    (tool) => {
      const message = drive([
        draft('Here is the full answer'),
        toolCall(tool, 'running'),
        toolCall(tool, 'success'),
      ])

      expect(textParts(message).map((p) => p.text)).toEqual([
        'Here is the full answer',
      ])
    },
  )

  it('lets the next round replace the kept answer instead of adding to it', () => {
    const message = drive([
      draft('Here is the full answer'),
      toolCall('remember', 'success'),
      draft('Here is the full answer\n\nSaved.'),
      delta('Here is the full answer\n\nSaved.'),
    ])

    expect(textParts(message).map((p) => p.text)).toEqual([
      'Here is the full answer\n\nSaved.',
    ])
  })

  it('moves a kept answer out of the reply once real tool work shows it was narration', () => {
    const message = drive([
      draft('Noted, I will use SDXL.'),
      toolCall('remember', 'success'),
      thinking('Noted, I will use SDXL.'),
      toolCall('add_node', 'running'),
    ])

    expect(textParts(message)).toEqual([])
  })

  it("drops a later round's draft at a run card once the remember call has finished", () => {
    const message = drive([
      draft('Saved, generating now.'),
      toolCall('remember', 'running'),
      toolCall('remember', 'success'),
      draft('Saved, generating now. Validates clean.'),
      runApproval(),
    ])

    expect(textParts(message)).toEqual([])
  })

  it('keeps a draft that streamed after the remember call started', () => {
    const message = drive([
      toolCall('remember', 'running'),
      draft('Here is the full answer'),
      runApproval('turn-1:call-remember', 'ask_user'),
    ])

    expect(textParts(message).map((p) => p.text)).toEqual([
      'Here is the full answer',
    ])
  })

  it('drops narration at a run card once the remember call has finished', () => {
    const message = drive([
      draft('Saved, generating now.'),
      toolCall('remember', 'success'),
      thinking('Saved, generating now.'),
      runApproval(),
    ])

    expect(textParts(message)).toEqual([])
  })

  it('still drops the draft at an ask no answer tool is waiting on', () => {
    const message = drive([
      draft('Validates clean.'),
      toolCall('remember', 'success'),
      toolCall('run', 'running'),
      draft('Generating now.'),
      runApproval(),
    ])

    expect(textParts(message)).toEqual([])
  })

  it('drops the draft when the round stops for run approval', () => {
    const message = drive([
      draft('Validates clean and ready to run.'),
      thinking('Validates clean and ready to run. Generating now.'),
      runApproval(),
    ])

    expect(textParts(message)).toEqual([])
    expect(parts(message).map((p) => p.type)).toEqual([
      'thinking',
      'runApproval',
    ])
  })

  it('withdraws the draft on an empty one, as a retried round sends', () => {
    const message = drive([draft('half an'), draft(''), draft('the whole')])

    expect(textParts(message).map((p) => p.text)).toEqual(['the whole'])
  })

  it('never leaves a provisional answer behind when the turn settles', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit)
    transport.ingest(draft('Here is your'))
    transport.settle()

    expect(textParts(emit.mock.calls.at(-1)?.[0] ?? message)).toEqual([])
  })

  it('keeps the reply text of earlier rounds when a later round drafts', () => {
    const message = drive([
      delta('First, the plan.'),
      toolCall('run', 'success'),
      draft('And now the'),
    ])

    expect(textParts(message).map((p) => p.text)).toEqual([
      'First, the plan.',
      'And now the',
    ])
  })
})

describe('agentEventTransport canvas-sync gate (PM-1575)', () => {
  it('holds a successful tool call at streaming until the canvas catches up', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit, () => 'awaiting')

    transport.ingest(activeTab(WORKFLOW_ID))
    transport.ingest(
      toolCall('add_node', 'success', undefined, undefined, {
        workflow_id: WORKFLOW_ID,
        op_ids: ['op-add'],
      }),
    )
    expect(toolParts(message)[0]).toMatchObject({
      ok: true,
      state: 'streaming',
    })

    transport.notifyCanvasCaughtUp(liveCanvasEvidence(WORKFLOW_ID, ['op-add']))
    expect(toolParts(message)[0]).toMatchObject({
      ok: true,
      state: 'done',
      canvasConfirmed: true,
    })
  })

  it('does not release an uncorrelated tool call for a catch-up frame', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit, () => 'awaiting')

    transport.ingest(toolCall('add_node', 'success'))
    transport.notifyCanvasCaughtUp({
      workflowId: 'wf-a',
      opIds: ['op-catch-up'],
      isLive: false,
    })
    expect(toolParts(message)[0]).toMatchObject({ state: 'streaming' })

    transport.notifyCanvasCaughtUp({
      workflowId: 'wf-a',
      opIds: ['op-live'],
      isLive: true,
    })
    expect(toolParts(message)[0]).toMatchObject({ state: 'done' })
  })

  it('releases only the held call whose workflow and op ids materialized', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit, () => 'awaiting')

    transport.ingest(
      toolCall('add_node', 'success', 'call-add', undefined, {
        workflow_id: 'wf-a',
        op_ids: ['op-add'],
      }),
    )
    transport.ingest(
      toolCall('connect', 'success', 'call-connect', undefined, {
        workflow_id: 'wf-a',
        op_ids: ['op-connect'],
      }),
    )

    transport.notifyCanvasCaughtUp({
      workflowId: 'wf-b',
      opIds: ['op-add'],
      isLive: true,
    })
    expect(toolParts(message).map(({ state }) => state)).toEqual([
      'streaming',
      'streaming',
    ])

    transport.notifyCanvasCaughtUp({
      workflowId: 'wf-a',
      opIds: ['op-add'],
      isLive: true,
    })
    expect(toolParts(message).map(({ state }) => state)).toEqual([
      'done',
      'streaming',
    ])
  })

  it('releases a correlated call when matching catch-up evidence materializes', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit, () => 'awaiting')

    transport.ingest(
      toolCall('add_node', 'success', 'call-add', undefined, {
        workflow_id: 'wf-a',
        op_ids: ['op-add'],
      }),
    )
    transport.notifyCanvasCaughtUp({
      workflowId: 'wf-a',
      opIds: ['op-add'],
      isLive: false,
    })

    expect(toolParts(message)[0]).toMatchObject({ state: 'done' })
  })

  it('remembers exact op evidence that arrives before the terminal tool frame', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit, () => 'awaiting')

    transport.notifyCanvasCaughtUp({
      workflowId: 'wf-a',
      opIds: ['op-add'],
      isLive: true,
    })
    transport.ingest(
      toolCall('add_node', 'success', 'call-add', undefined, {
        workflow_id: 'wf-a',
        op_ids: ['op-add'],
      }),
    )

    expect(toolParts(message)[0]).toMatchObject({ ok: true, state: 'done' })
  })

  it('holds a multi-op call until its final op applies after the terminal frame', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit, () => 'awaiting')

    transport.ingest(
      toolCall('apply_ops', 'success', 'call-ops', undefined, {
        workflow_id: 'wf-a',
        op_ids: ['op-a', 'op-b'],
      }),
    )

    transport.notifyCanvasCaughtUp({
      workflowId: 'wf-a',
      opIds: ['op-a'],
      isLive: true,
    })
    expect(toolParts(message)[0]).toMatchObject({ state: 'streaming' })

    transport.notifyCanvasCaughtUp({
      workflowId: 'wf-b',
      opIds: ['op-b'],
      isLive: true,
    })
    expect(toolParts(message)[0]).toMatchObject({ state: 'streaming' })

    transport.notifyCanvasCaughtUp({
      workflowId: 'wf-a',
      opIds: ['op-b'],
      isLive: true,
    })
    expect(toolParts(message)[0]).toMatchObject({ ok: true, state: 'done' })
  })

  it('holds a multi-op call whose earlier evidence covered only some ops', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit, () => 'awaiting')

    transport.notifyCanvasCaughtUp({
      workflowId: 'wf-a',
      opIds: ['op-a'],
      isLive: true,
    })
    transport.notifyCanvasCaughtUp({
      workflowId: 'wf-b',
      opIds: ['op-b'],
      isLive: true,
    })
    transport.ingest(
      toolCall('apply_ops', 'success', 'call-ops', undefined, {
        workflow_id: 'wf-a',
        op_ids: ['op-a', 'op-b'],
      }),
    )
    expect(toolParts(message)[0]).toMatchObject({ state: 'streaming' })

    transport.notifyCanvasCaughtUp({
      workflowId: 'wf-a',
      opIds: ['op-b'],
      isLive: true,
    })
    expect(toolParts(message)[0]).toMatchObject({ ok: true, state: 'done' })
  })

  // A failed tool call never mutates anything, so there is no forthcoming
  // doc_update for it to wait on -- gating it the same as a success would
  // strand it at the spinner glyph until STALE_AFTER_MS (30s), and, for a
  // turn whose other tool calls also never touch the canvas,
  // notifyCanvasCaughtUp may never fire at all to rescue it early.
  it('settles an errored tool call immediately, even while the gate is open', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit, () => 'awaiting')

    transport.ingest(toolCall('validate', 'error'))

    expect(toolParts(message)[0]).toMatchObject({ ok: false, state: 'done' })
  })

  it('does not defer when the gate is closed', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit, () => 'none')

    transport.ingest(toolCall('add_node', 'success'))

    expect(toolParts(message)[0]).toMatchObject({ ok: true, state: 'done' })
  })

  it('does not hold correlated work for a workflow the follower cannot observe', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit, (workflowId) =>
      workflowId === 'background-workflow' ? 'unavailable' : 'awaiting',
    )

    transport.ingest(
      toolCall('add_node', 'success', 'call-background', undefined, {
        workflow_id: 'background-workflow',
        op_ids: ['op-background'],
      }),
    )

    expect(toolParts(message)[0]).toMatchObject({ ok: true, state: 'done' })
  })

  // PM-1575 regression: most agent tools are read-only or navigational and
  // never produce a doc_update at all (confirmed against every recorded
  // conversation under browser_tests/fixtures/data/agent/conversations/ --
  // e.g. agent-rec-text-only-answer's switch_tab + print_workflow turn
  // carries no graph_ops whatsoever). Gating those the same as a real graph
  // edit stranded them at the spinner glyph for the full STALE_AFTER_MS,
  // since nothing ever calls notifyCanvasCaughtUp for a turn with no canvas
  // mutation to report.
  it('settles a successful read-only tool call immediately, even while the gate is open', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit, () => 'awaiting')

    transport.ingest(toolCall('switch_tab', 'success'))
    transport.ingest(toolCall('print_workflow', 'success', 'call-2'))

    expect(toolParts(message)).toEqual([
      expect.objectContaining({ name: 'switch_tab', ok: true, state: 'done' }),
      expect.objectContaining({
        name: 'print_workflow',
        ok: true,
        state: 'done',
      }),
    ])
  })

  // PM-1575 regression (finding #1, high): the normal ordering on a healthy
  // doc host is the op broadcasting a doc_update WHILE the tool runs, with
  // the success frame landing after. notifyCanvasCaughtUp() used to fire on
  // that update while pendingCanvasSync was still empty (the terminal frame
  // hadn't arrived yet to populate it) and be a silent no-op -- stranding
  // the part at 'streaming' for the full STALE_AFTER_MS fallback, since
  // nothing else would call notifyCanvasCaughtUp() again for a turn with no
  // further doc activity. See browser_tests spec for the e2e counterpart.
  it('settles immediately when the matching doc_update already applied before the terminal frame arrives', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit, () => 'awaiting')

    const correlation = { workflow_id: WORKFLOW_ID, op_ids: ['op-add'] }
    transport.ingest(
      toolCall('add_node', 'running', 'call-add_node', undefined, correlation),
    )
    transport.notifyCanvasCaughtUp(liveCanvasEvidence(WORKFLOW_ID, ['op-add']))
    transport.ingest(
      toolCall('add_node', 'success', 'call-add_node', undefined, correlation),
    )

    expect(toolParts(message)[0]).toMatchObject({ ok: true, state: 'done' })
  })

  it('still defers when the outcome counter has not moved since the tool started', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit, () => 'awaiting')

    transport.ingest(activeTab(WORKFLOW_ID))
    transport.ingest(toolCall('add_node', 'running'))
    transport.ingest(toolCall('add_node', 'success'))

    expect(toolParts(message)[0]).toMatchObject({
      ok: true,
      state: 'streaming',
    })

    transport.notifyCanvasCaughtUp(liveCanvasEvidence(WORKFLOW_ID))
    expect(toolParts(message)[0]).toMatchObject({ ok: true, state: 'done' })
  })

  it('does not reuse an extra observed frame to confirm a later write', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit, () => 'awaiting')

    const first = { workflow_id: WORKFLOW_ID, op_ids: ['op-1'] }
    transport.ingest(
      toolCall('add_node', 'running', 'write-1', undefined, first),
    )
    transport.notifyCanvasCaughtUp(liveCanvasEvidence(WORKFLOW_ID, ['op-1']))
    transport.ingest(
      toolCall('add_node', 'success', 'write-1', undefined, first),
    )
    transport.ingest(
      toolCall('add_node', 'success', 'write-2', undefined, {
        workflow_id: WORKFLOW_ID,
        op_ids: ['op-2'],
      }),
    )

    expect(toolParts(message)).toMatchObject([
      { state: 'done', canvasConfirmed: true },
      { state: 'streaming' },
    ])
  })

  it('confirms every pending write covered by one coalesced canvas outcome', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit, () => 'awaiting')

    const first = { workflow_id: WORKFLOW_ID, op_ids: ['op-1'] }
    const second = { workflow_id: WORKFLOW_ID, op_ids: ['op-2'] }
    transport.ingest(
      toolCall('add_node', 'running', 'write-1', undefined, first),
    )
    transport.ingest(
      toolCall('set_widget', 'running', 'write-2', undefined, second),
    )
    transport.ingest(
      toolCall('add_node', 'success', 'write-1', undefined, first),
    )
    transport.ingest(
      toolCall('set_widget', 'success', 'write-2', undefined, second),
    )

    transport.notifyCanvasCaughtUp(
      liveCanvasEvidence(WORKFLOW_ID, ['op-1', 'op-2']),
    )
    vi.advanceTimersByTime(STALE_AFTER_MS)

    expect(toolParts(message)).toMatchObject([
      { state: 'done', canvasConfirmed: true },
      { state: 'done', canvasConfirmed: true },
    ])
  })

  // PM-1575 regression (finding #6, medium): a duplicate or redelivered
  // terminal frame for the same tool_call_id (e.g. a websocket retry) used
  // to overwrite the pending timer's map entry without clearing the
  // previous handle, leaving it to fire at the ORIGINAL, now-stale deadline
  // and settle the part early against the newer timer's own bookkeeping.
  it('does not settle early from an orphaned timer left by a redelivered terminal frame', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit, () => 'awaiting')

    transport.ingest(activeTab(WORKFLOW_ID))
    transport.ingest(toolCall('add_node', 'success', 'call-1'))
    expect(toolParts(message)[0]).toMatchObject({ state: 'streaming' })

    vi.advanceTimersByTime(15_000)
    transport.ingest(toolCall('add_node', 'success', 'call-1'))

    vi.advanceTimersByTime(15_000)
    expect(toolParts(message)[0]).toMatchObject({ state: 'streaming' })

    vi.advanceTimersByTime(15_000)
    expect(toolParts(message)[0]).toMatchObject({ state: 'done' })
  })

  it('hasPendingCanvasSync reflects whether a tool call is held back', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit, () => 'awaiting')

    expect(transport.hasPendingCanvasSync()).toBe(false)
    transport.ingest(activeTab(WORKFLOW_ID))
    transport.ingest(toolCall('add_node', 'success'))
    expect(transport.hasPendingCanvasSync()).toBe(true)
    transport.notifyCanvasCaughtUp(liveCanvasEvidence(WORKFLOW_ID))
    expect(transport.hasPendingCanvasSync()).toBe(false)
  })

  it('ignores a canvas update from a different workflow', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit, () => 'awaiting')
    const workflowId = 'f2b4c6d8-1a3e-4b5c-9d7e-0f1a2b3c4d5e'

    transport.ingest(
      toolCall('add_node', 'success', 'write', undefined, {
        workflow_id: workflowId,
        op_ids: ['op-add'],
      }),
    )
    transport.notifyCanvasCaughtUp(
      liveCanvasEvidence('8c6d5e4f-3a2b-4c1d-9e8f-7a6b5c4d3e2f', ['op-add']),
    )

    expect(toolParts(message)[0]).toMatchObject({ state: 'streaming' })
    transport.notifyCanvasCaughtUp(
      liveCanvasEvidence(workflowId.toUpperCase(), ['op-add']),
    )
    expect(toolParts(message)[0]).toMatchObject({
      state: 'done',
      canvasConfirmed: true,
    })
  })

  it('matches each pending write to the workflow that produced it', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit, () => 'awaiting')
    const workflowA = 'f2b4c6d8-1a3e-4b5c-9d7e-0f1a2b3c4d5e'
    const workflowB = '8c6d5e4f-3a2b-4c1d-9e8f-7a6b5c4d3e2f'

    transport.ingest(
      toolCall('add_node', 'success', 'write-a', undefined, {
        workflow_id: workflowA,
        op_ids: ['op-a'],
      }),
    )
    transport.ingest(
      toolCall('add_node', 'success', 'write-b', undefined, {
        workflow_id: workflowB,
        op_ids: ['op-b'],
      }),
    )
    transport.notifyCanvasCaughtUp(liveCanvasEvidence(workflowB, ['op-b']))

    expect(
      emit.mock.calls.at(-1)?.[0].parts.filter((part) => part.type === 'tool'),
    ).toMatchObject([
      { state: 'streaming' },
      { state: 'done', canvasConfirmed: true },
    ])

    transport.notifyCanvasCaughtUp(liveCanvasEvidence(workflowA, ['op-a']))
    expect(
      emit.mock.calls.at(-1)?.[0].parts.filter((part) => part.type === 'tool'),
    ).toMatchObject([
      { state: 'done', canvasConfirmed: true },
      { state: 'done', canvasConfirmed: true },
    ])
  })

  it('matches observations that arrive before parallel terminal-only writes', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit, () => 'awaiting')

    transport.notifyCanvasCaughtUp(liveCanvasEvidence(WORKFLOW_ID, ['op-1']))
    transport.notifyCanvasCaughtUp(liveCanvasEvidence(WORKFLOW_ID, ['op-2']))
    transport.ingest(
      toolCall('add_node', 'success', 'write-1', undefined, {
        workflow_id: WORKFLOW_ID,
        op_ids: ['op-1'],
      }),
    )
    transport.ingest(
      toolCall('set_widget', 'success', 'write-2', undefined, {
        workflow_id: WORKFLOW_ID,
        op_ids: ['op-2'],
      }),
    )

    expect(toolParts(message)).toMatchObject([
      { state: 'done', canvasConfirmed: true },
      { state: 'done', canvasConfirmed: true },
    ])
  })

  it('confirms parallel terminal-only writes from one frame carrying both op ids', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit, () => 'awaiting')

    transport.notifyCanvasCaughtUp(
      liveCanvasEvidence(WORKFLOW_ID, ['op-1', 'op-2']),
    )
    transport.ingest(
      toolCall('add_node', 'success', 'write-1', undefined, {
        workflow_id: WORKFLOW_ID,
        op_ids: ['op-1'],
      }),
    )
    transport.ingest(
      toolCall('set_widget', 'success', 'write-2', undefined, {
        workflow_id: WORKFLOW_ID,
        op_ids: ['op-2'],
      }),
    )

    expect(toolParts(message)).toMatchObject([
      { state: 'done', canvasConfirmed: true },
      { state: 'done', canvasConfirmed: true },
    ])
  })

  it('does not bank coalesced observations already spent on held writes', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit, () => 'awaiting')

    transport.ingest(
      toolCall('add_node', 'success', 'write-1', undefined, {
        workflow_id: WORKFLOW_ID,
        op_ids: ['op-1'],
      }),
    )
    transport.ingest(
      toolCall('set_widget', 'success', 'write-2', undefined, {
        workflow_id: WORKFLOW_ID,
        op_ids: ['op-2'],
      }),
    )
    transport.notifyCanvasCaughtUp(
      liveCanvasEvidence(WORKFLOW_ID, ['op-1', 'op-2']),
    )
    transport.ingest(
      toolCall('connect', 'success', 'write-3', undefined, {
        workflow_id: WORKFLOW_ID,
        op_ids: ['op-3'],
      }),
    )

    expect(toolParts(message)).toMatchObject([
      { state: 'done', canvasConfirmed: true },
      { state: 'done', canvasConfirmed: true },
      { state: 'streaming' },
    ])
  })

  it('does not spend an earlier observation on a call with a running frame', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit, () => 'awaiting')

    transport.notifyCanvasCaughtUp(liveCanvasEvidence(WORKFLOW_ID, ['op-1']))
    transport.ingest(
      toolCall('add_node', 'running', 'write', undefined, {
        workflow_id: WORKFLOW_ID,
        op_ids: ['op-2'],
      }),
    )
    transport.ingest(
      toolCall('add_node', 'success', 'write', undefined, {
        workflow_id: WORKFLOW_ID,
        op_ids: ['op-2'],
      }),
    )

    expect(toolParts(message)[0]).toMatchObject({ state: 'streaming' })
    expect(toolParts(message)[0].canvasConfirmed).toBeUndefined()
  })

  it('uses terminal correlation for a hydrated running call', () => {
    const workflowB = '8c6d5e4f-3a2b-4c1d-9e8f-7a6b5c4d3e2f'
    const message = createAssistantMessage(T)
    message.parts.push({
      type: 'tool',
      callId: 'hydrated-write',
      name: 'add_node',
      state: 'streaming',
    })
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit, () => 'awaiting')

    transport.ingest(toolCall('add_node', 'running', 'hydrated-write'))
    transport.ingest(
      toolCall('add_node', 'success', 'hydrated-write', undefined, {
        workflow_id: workflowB,
        op_ids: ['op-b'],
      }),
    )
    transport.notifyCanvasCaughtUp(liveCanvasEvidence(workflowB, ['op-b']))

    expect(toolParts(message)[0]).toMatchObject({
      state: 'done',
      canvasConfirmed: true,
    })
  })

  it('does not case-fold non-UUID workflow ids when matching observed ops', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit, () => 'awaiting')

    transport.notifyCanvasCaughtUp(liveCanvasEvidence('workflow-a', ['op-add']))
    transport.ingest(
      toolCall('add_node', 'success', 'write', undefined, {
        workflow_id: 'WORKFLOW-A',
        op_ids: ['op-add'],
      }),
    )

    expect(toolParts(message)[0]).toMatchObject({ state: 'streaming' })
    expect(toolParts(message)[0].canvasConfirmed).toBeUndefined()
  })

  it('keeps the workflow captured when a tool first appears', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit, () => 'awaiting')
    const workflowB = '8c6d5e4f-3a2b-4c1d-9e8f-7a6b5c4d3e2f'

    const correlation = { workflow_id: WORKFLOW_ID, op_ids: ['op-add'] }
    transport.ingest(
      toolCall('add_node', 'running', 'write', undefined, correlation),
    )
    transport.ingest(activeTab(workflowB))
    transport.ingest(
      toolCall('add_node', 'success', 'write', undefined, correlation),
    )
    transport.notifyCanvasCaughtUp(liveCanvasEvidence(workflowB, ['op-add']))

    expect(toolParts(message)[0]).toMatchObject({ state: 'streaming' })
    transport.notifyCanvasCaughtUp(liveCanvasEvidence(WORKFLOW_ID, ['op-add']))
    expect(toolParts(message)[0]).toMatchObject({
      state: 'done',
      canvasConfirmed: true,
    })
  })

  it('does not downgrade a confirmed write on terminal-frame redelivery', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit, () => 'awaiting')

    const correlation = { workflow_id: WORKFLOW_ID, op_ids: ['op-add'] }
    transport.ingest(
      toolCall('add_node', 'success', 'write', undefined, correlation),
    )
    transport.notifyCanvasCaughtUp(liveCanvasEvidence(WORKFLOW_ID, ['op-add']))
    transport.ingest(
      toolCall('add_node', 'success', 'write', undefined, correlation),
    )
    vi.advanceTimersByTime(STALE_AFTER_MS)

    expect(toolParts(message)[0]).toMatchObject({
      state: 'done',
      canvasConfirmed: true,
    })
  })

  it('does not downgrade an uncorrelated write on terminal-frame redelivery', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    let appliedLive = 0
    const transport = createAgentEventTransport(
      message,
      emit,
      () => 'awaiting',
      () => appliedLive,
    )

    appliedLive += 1
    transport.notifyCanvasCaughtUp(liveCanvasEvidence(WORKFLOW_ID))
    transport.ingest(toolCall('add_node', 'success', 'write'))
    expect(toolParts(message)[0]).toMatchObject({
      state: 'done',
      canvasConfirmed: undefined,
    })

    transport.ingest(toolCall('add_node', 'success', 'write'))
    vi.advanceTimersByTime(STALE_AFTER_MS)

    expect(toolParts(message)[0]).toMatchObject({
      state: 'done',
      canvasConfirmed: undefined,
    })
  })

  // PM-1575 (findings #4/#5): a transport torn down for a reason other than
  // natural completion (abort, drop, reset, hydrate) must flush anything it
  // is still holding and cancel its timers, rather than leaving a part
  // stranded at 'streaming' or an orphaned timer that can fire later against
  // a message object the store has since discarded or replaced.
  it('dispose flushes held parts to done and cancels their timers', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit, () => 'awaiting')

    transport.ingest(activeTab(WORKFLOW_ID))
    transport.ingest(toolCall('add_node', 'success'))
    expect(toolParts(message)[0]).toMatchObject({ state: 'streaming' })

    transport.dispose()
    expect(toolParts(message)[0]).toMatchObject({ state: 'done' })
    expect(transport.hasPendingCanvasSync()).toBe(false)

    const callsAfterDispose = emit.mock.calls.length
    vi.advanceTimersByTime(STALE_AFTER_MS)
    expect(emit.mock.calls.length).toBe(callsAfterDispose)
  })

  it('dispose removes a provisional tool row from the last snapshot', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit)

    transport.ingest(toolCallDraft('add_node', 'draft-1'))
    expect(toolParts(emit.mock.calls.at(-1)![0])).toHaveLength(1)

    transport.dispose()

    expect(toolParts(message)).toEqual([])
    expect(toolParts(emit.mock.calls.at(-1)![0])).toEqual([])
  })

  it('dispose drops a provisional tool row while flushing a held part', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit, () => 'awaiting')

    transport.ingest(activeTab(WORKFLOW_ID))
    transport.ingest(toolCall('add_node', 'success'))
    transport.ingest(toolCallDraft('run', 'draft-1'))
    expect(toolParts(message)).toHaveLength(2)
    const callsBeforeDispose = emit.mock.calls.length

    transport.dispose()

    expect(emit).toHaveBeenCalledTimes(callsBeforeDispose + 1)
    const flushed = toolParts(emit.mock.calls.at(-1)![0])
    expect(flushed).toHaveLength(1)
    expect(flushed[0]).toMatchObject({ name: 'add_node', state: 'done' })
    expect(toolParts(message)).toHaveLength(1)
  })

  it('settles a never-resolved tool call without inventing an outcome', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit)

    transport.ingest(toolCall('run', 'running'))
    transport.settle()

    expect(toolParts(message)[0]).toMatchObject({ state: 'done' })
    expect(toolParts(message)[0].ok).toBeUndefined()
  })

  it('does not mutate a detached tool part during settlement or disposal', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit)

    transport.ingest(toolCall('run', 'running'))
    const detached = toolParts(message)[0]
    message.parts = []
    transport.settle()
    transport.dispose()

    expect(detached).toMatchObject({ state: 'streaming' })
    expect(detached.ok).toBeUndefined()
    expect(emit.mock.calls.at(-1)?.[0].parts).toEqual([])
  })

  it('ignores terminal frames after disposal', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit)

    transport.ingest(toolCall('run', 'running'))
    transport.dispose()
    const callsAfterDispose = emit.mock.calls.length
    transport.ingest(toolCall('run', 'success'))

    expect(toolParts(message)[0]).toMatchObject({ state: 'streaming' })
    expect(toolParts(message)[0].ok).toBeUndefined()
    expect(emit).toHaveBeenCalledTimes(callsAfterDispose)
  })
  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26118#discussion_r5066221694
  describe('an operation that lands after the canvas wait timed out', () => {
    const correlation = { workflow_id: WORKFLOW_ID, op_ids: ['op-add'] }

    function timedOut() {
      const message = createAssistantMessage(T)
      const emit = vi.fn<(m: AssistantMessage) => void>()
      const transport = createAgentEventTransport(
        message,
        emit,
        () => 'awaiting',
      )
      transport.ingest(
        toolCall('add_node', 'success', 'write', undefined, correlation),
      )
      vi.advanceTimersByTime(STALE_AFTER_MS)
      expect(toolParts(message)[0]).toMatchObject({
        state: 'done',
        canvasConfirmed: false,
      })
      return { message, emit, transport }
    }

    it('confirms the call when its operation lands', () => {
      const { message, emit, transport } = timedOut()
      expect(transport.awaitsCanvasConfirmation()).toBe(true)

      transport.notifyCanvasCaughtUp(
        liveCanvasEvidence(WORKFLOW_ID, ['op-add']),
      )

      expect(toolParts(message)[0]).toMatchObject({ canvasConfirmed: true })
      expect(toolParts(emit.mock.calls.at(-1)![0])[0]).toMatchObject({
        canvasConfirmed: true,
      })
      expect(transport.awaitsCanvasConfirmation()).toBe(false)
    })

    it('stays not confirmed on a different operation', () => {
      const { message, transport } = timedOut()

      transport.notifyCanvasCaughtUp(
        liveCanvasEvidence(WORKFLOW_ID, ['op-other']),
      )
      transport.notifyCanvasCaughtUp(
        liveCanvasEvidence('other-workflow', ['op-add']),
      )

      expect(toolParts(message)[0]).toMatchObject({ canvasConfirmed: false })
    })

    it('stops waiting once the late window has passed', () => {
      const { message, transport } = timedOut()

      vi.advanceTimersByTime(LATE_CANVAS_CONFIRMATION_MS)
      expect(transport.awaitsCanvasConfirmation()).toBe(false)
      transport.notifyCanvasCaughtUp(
        liveCanvasEvidence(WORKFLOW_ID, ['op-add']),
      )

      expect(toolParts(message)[0]).toMatchObject({ canvasConfirmed: false })
    })

    it('names the timed-out call while its late window is open', () => {
      const { message, transport } = timedOut()
      const callId = toolParts(message)[0].callId

      expect(transport.heldCanvasCallIds()).toEqual([])
      expect(transport.lateCanvasCallIds()).toEqual([callId])
      vi.advanceTimersByTime(LATE_CANVAS_CONFIRMATION_MS)

      expect(transport.lateCanvasCallIds()).toEqual([])
    })

    it('stops waiting when disposed', () => {
      const { message, emit, transport } = timedOut()

      transport.dispose()
      const callsAfterDispose = emit.mock.calls.length
      transport.notifyCanvasCaughtUp(
        liveCanvasEvidence(WORKFLOW_ID, ['op-add']),
      )

      expect(transport.awaitsCanvasConfirmation()).toBe(false)
      expect(toolParts(message)[0]).toMatchObject({ canvasConfirmed: false })
      expect(emit).toHaveBeenCalledTimes(callsAfterDispose)
    })
  })
})

describe('agentEventTransport canvas confirmation is positive, not assumed (PM-1343)', () => {
  it('marks a timed-out canvas write unconfirmed rather than done-successful', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit, () => 'awaiting')

    transport.ingest(activeTab(WORKFLOW_ID))
    transport.ingest(toolCall('add_node', 'success'))
    vi.advanceTimersByTime(STALE_AFTER_MS)

    expect(toolParts(message)[0]).toMatchObject({
      ok: true,
      state: 'done',
      canvasConfirmed: false,
    })
  })

  it('makes no canvas claim from a live frame of another workflow', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    let appliedLive = 0
    const transport = createAgentEventTransport(
      message,
      emit,
      () => 'awaiting',
      () => appliedLive,
    )

    transport.ingest(activeTab('wf-a'))
    transport.ingest(toolCall('add_node', 'success'))
    transport.ingest(activeTab('wf-b'))
    appliedLive += 1
    transport.notifyCanvasCaughtUp(liveCanvasEvidence('wf-b', ['op-b']))
    vi.advanceTimersByTime(STALE_AFTER_MS)

    expect(toolParts(message)[0].state).toBe('done')
    expect(toolParts(message)[0].canvasConfirmed).toBeUndefined()
  })

  it('does not deny the second of two uncorrelated writes one frame carried', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    let appliedLive = 0
    const transport = createAgentEventTransport(
      message,
      emit,
      () => 'awaiting',
      () => appliedLive,
    )

    transport.ingest(activeTab(WORKFLOW_ID))
    appliedLive += 1
    transport.notifyCanvasCaughtUp(liveCanvasEvidence(WORKFLOW_ID))
    transport.ingest(toolCall('add_node', 'success', 'write-a'))
    transport.ingest(toolCall('add_node', 'success', 'write-b'))
    vi.advanceTimersByTime(STALE_AFTER_MS)

    expect(
      toolParts(message).map(({ state, canvasConfirmed }) => ({
        state,
        canvasConfirmed,
      })),
    ).toEqual([
      { state: 'done', canvasConfirmed: undefined },
      { state: 'done', canvasConfirmed: undefined },
    ])
  })

  it('settles immediately and unconfirmed when confirmation is impossible', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(
      message,
      emit,
      () => 'unavailable',
    )

    transport.ingest(toolCall('add_node', 'success'))

    expect(transport.hasPendingCanvasSync()).toBe(false)
    expect(toolParts(message)[0]).toMatchObject({
      ok: true,
      state: 'done',
      canvasConfirmed: false,
    })
  })

  it('says nothing about the canvas when there is no canvas to speak of', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit, () => 'none')

    transport.ingest(toolCall('add_node', 'success'))

    expect(toolParts(message)[0].canvasConfirmed).toBeUndefined()
    expect(toolParts(message)[0]).toMatchObject({ ok: true, state: 'done' })
  })

  it('leaves a read-only tool call outside the contract when confirmation is impossible', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(
      message,
      emit,
      () => 'unavailable',
    )

    transport.ingest(toolCall('print_workflow', 'success'))

    expect(toolParts(message)[0].canvasConfirmed).toBeUndefined()
  })

  it('does not let a later write upgrade an earlier unconfirmed write', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit, () => 'awaiting')

    transport.ingest(
      toolCall('add_node', 'success', 'write-a', undefined, {
        workflow_id: WORKFLOW_ID,
        op_ids: ['op-a'],
      }),
    )
    vi.advanceTimersByTime(STALE_AFTER_MS)
    expect(toolParts(message)[0]).toMatchObject({
      state: 'done',
      canvasConfirmed: false,
    })

    transport.ingest(
      toolCall('add_node', 'success', 'write-b', undefined, {
        workflow_id: WORKFLOW_ID,
        op_ids: ['op-b'],
      }),
    )
    transport.notifyCanvasCaughtUp(liveCanvasEvidence(WORKFLOW_ID, ['op-b']))

    expect(toolParts(message)[0]).toMatchObject({
      state: 'done',
      canvasConfirmed: false,
    })
    expect(toolParts(message)[1]).toMatchObject({
      state: 'done',
      canvasConfirmed: true,
    })
  })

  it('does not upgrade a failed write when the canvas is later observed to change', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(
      message,
      emit,
      () => 'unavailable',
    )

    transport.ingest(activeTab(WORKFLOW_ID))
    transport.ingest(toolCall('add_node', 'error'))
    transport.notifyCanvasCaughtUp(liveCanvasEvidence(WORKFLOW_ID))

    expect(toolParts(message)[0]).toMatchObject({ ok: false })
    expect(toolParts(message)[0].canvasConfirmed).not.toBe(true)
  })

  it('releases a held part as unconfirmed on dispose', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit, () => 'awaiting')

    transport.ingest(activeTab(WORKFLOW_ID))
    transport.ingest(toolCall('add_node', 'success'))
    transport.dispose()

    expect(toolParts(message)[0]).toMatchObject({
      state: 'done',
      canvasConfirmed: false,
    })
  })
})

// PM-1575 (finding #8, low): CANVAS_MUTATING_TOOLS is a hand-maintained set
// against an unconstrained `tool_name: z.string()` -- a renamed or newly
// added mutating tool would silently take the "settle immediately" branch
// and reintroduce the materialization-lag bug with no type or test failure.
// This pins every tool name actually seen in the recorded conversation
// fixtures against a hand-reviewed expectation, so a new, unreviewed name
// fails CI instead of silently defaulting to "not canvas-mutating".
describe('agentEventTransport CANVAS_MUTATING_TOOLS pinning (PM-1575)', () => {
  const CONVERSATION_FIXTURES_DIR =
    'browser_tests/fixtures/data/agent/conversations'

  // Reviewed against every fixture under CONVERSATION_FIXTURES_DIR as of
  // this test's authorship. A name appearing in a NEW or updated fixture
  // that is not in this list fails the test below, forcing a reviewer to
  // decide whether CANVAS_MUTATING_TOOLS needs it before updating this list.
  const REVIEWED_TOOL_NAMES = new Set([
    'add_node',
    'apply_ops',
    'clear_canvas',
    'connect',
    'delete_node',
    'find_nodes',
    'list_generate_models',
    'list_model_picks',
    'list_slots',
    'list_workflows',
    'ls_nodes',
    'print_workflow',
    'remember',
    'set_widget',
    'show_node',
    'switch_tab',
    'validate',
    'wait_for_job',
  ])

  function collectToolNames(
    value: unknown,
    names: Set<string>,
    path: readonly string[] = [],
    draft = false,
  ): void {
    if (Array.isArray(value)) {
      for (const item of value) collectToolNames(item, names, [...path, '[]'])
      return
    }
    if (typeof value !== 'object' || value === null) return
    const clearsDraft =
      draft && 'tool_call_id' in value && value.tool_call_id === ''
    for (const [key, nested] of Object.entries(value)) {
      if (key === 'tool_name' && typeof nested === 'string') {
        if (!clearsDraft || nested !== '') names.add(nested)
      } else {
        collectToolNames(
          nested,
          names,
          [...path, key],
          key === 'data' &&
            path.length === 5 &&
            path[0] === 'turns' &&
            path[1] === '[]' &&
            path[2] === 'response' &&
            path[3] === '[]' &&
            path[4] === 'event' &&
            'type' in value &&
            value.type === 'agent_tool_call_draft',
        )
      }
    }
  }

  it('ignores a paired draft reset only at the recorded response event boundary', () => {
    const data = { tool_call_id: '', tool_name: '' }
    const reset = { type: 'agent_tool_call_draft', data }
    function namesFor(event: unknown) {
      const names = new Set<string>()
      collectToolNames(
        { turns: [{ response: [{ kind: 'event', event }] }] },
        names,
      )
      return [...names]
    }
    expect(namesFor(reset)).toEqual([])
    expect(
      namesFor({ ...reset, data: { ...data, tool_call_id: 'active' } }),
    ).toEqual([''])
    expect(namesFor({ type: 'agent_tool_call', data })).toEqual([''])
    expect(
      namesFor({ type: 'agent_message_draft', data: { payload: reset } }),
    ).toEqual([''])
  })

  function toolNamesInFixtures(): Set<string> {
    const names = new Set<string>()
    for (const file of fs.readdirSync(CONVERSATION_FIXTURES_DIR)) {
      if (!file.endsWith('.json')) continue
      const contents = fs.readFileSync(
        `${CONVERSATION_FIXTURES_DIR}/${file}`,
        'utf-8',
      )
      collectToolNames(JSON.parse(contents), names)
    }
    return names
  }

  it('pins every tool name recorded in the conversation fixtures', () => {
    expect([...toolNamesInFixtures()].sort()).toEqual(
      [...REVIEWED_TOOL_NAMES].sort(),
    )
  })
})

describe('agent_extension_changed', () => {
  function extensionChanged(data: Record<string, unknown>): AgentChatEvent {
    return zAgentWsEvent.parse({
      type: 'agent_extension_changed',
      data: { message_id: 'm', thread_id: 't', ...data },
    })
  }

  it.for([
    {
      data: {
        action: 'disabled',
        pack: 'pack-a',
        agent_created: false,
        restart_required: true,
      },
      expected: {
        type: 'extensionChange',
        action: 'disabled',
        pack: 'pack-a',
        agentCreated: false,
        restartRequired: true,
      },
    },
    {
      data: {
        action: 'removed',
        pack: 'pack-b',
        agent_created: true,
        restart_required: false,
      },
      expected: {
        type: 'extensionChange',
        action: 'removed',
        pack: 'pack-b',
        agentCreated: true,
        restartRequired: false,
      },
    },
  ])(
    'shows $data.pack in place with its server flags',
    ({ data, expected }) => {
      const message = drive([
        delta('Changing it.'),
        extensionChanged(data),
        delta('Done.'),
      ])

      expect(message.parts.map((part) => part.type)).toEqual([
        'text',
        'extensionChange',
        'text',
      ])
      expect(message.parts[1]).toEqual(expected)
    },
  )

  it('stops showing the agent as thinking once the card arrives', () => {
    const message = drive([
      thinking('Finding the pack.'),
      extensionChanged({
        action: 'enabled',
        pack: 'comfy-cushions',
        agent_created: false,
        restart_required: true,
      }),
    ])

    expect(message.thinking).toBe(false)
    expect(message.thinkingText).toBeUndefined()
    expect(message.parts).toMatchObject([
      { type: 'thinking', text: 'Finding the pack.', state: 'done' },
      { type: 'extensionChange', action: 'enabled' },
    ])
  })
})

describe('agent_turn_status', () => {
  function turnStatus(
    overrides: Partial<{
      phase: 'wait' | 'pause' | 'fail'
      reason: string
      position: number
      wait_seconds: number
      limit: number
    }> = {},
  ): AgentChatEvent {
    return {
      type: 'agent_turn_status',
      data: {
        phase: 'wait',
        reason: 'turn_user_full',
        position: 0,
        wait_seconds: 0,
        thread_id: 't',
        message_id: 'm',
        ...overrides,
      },
    }
  }

  it('records waitHint on wait frames and suppresses duplicate emits', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit)

    transport.ingest(turnStatus({ reason: 'turn_user_full', limit: 4 }))
    transport.ingest(turnStatus({ reason: 'turn_user_full', limit: 4 }))

    expect(emit).toHaveBeenCalledTimes(1)
    expect(emit.mock.calls[0][0].waitHint).toEqual({
      messageId: 'm',
      reason: 'turn_user_full',
      position: 0,
      limit: 4,
      episode: 1,
    })
  })

  it('keeps the same wait episode across continuous wait updates and advances it after work resumes', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit)

    transport.ingest(turnStatus({ reason: 'turn_queue_position', position: 2 }))
    transport.ingest(turnStatus({ reason: 'turn_user_full', position: 0 }))
    expect(emit.mock.calls.at(-1)?.[0].waitHint).toEqual({
      messageId: 'm',
      reason: 'turn_user_full',
      position: 0,
      episode: 1,
    })

    transport.ingest(thinking('Planning edits'))
    expect(emit.mock.calls.at(-1)?.[0].waitHint).toBeUndefined()

    transport.ingest(turnStatus({ reason: 'turn_user_full', position: 0 }))
    expect(emit.mock.calls.at(-1)?.[0].waitHint).toEqual({
      messageId: 'm',
      reason: 'turn_user_full',
      position: 0,
      episode: 2,
    })
  })

  it.for([
    {
      name: 'pause status',
      event: () => turnStatus({ phase: 'pause', reason: 'no_funds' }),
    },
    {
      name: 'fail status',
      event: () => turnStatus({ phase: 'fail', reason: 'paused_expired' }),
    },
    { name: 'thinking event', event: () => thinking('Starting') },
    { name: 'text delta', event: () => delta('Hello') },
    {
      name: 'extension change',
      event: (): AgentChatEvent => ({
        type: 'agent_extension_changed',
        data: {
          thread_id: 't',
          message_id: 'm',
          action: 'enabled',
          pack: 'comfy-cushions',
          agent_created: false,
          restart_required: false,
        },
      }),
    },
  ])('clears waitHint when $name arrives', ({ event }) => {
    const message = drive([turnStatus({ reason: 'turn_user_full' }), event()])

    expect(message.waitHint).toBeUndefined()
  })

  function restoredRound(): AssistantMessage {
    const streamingRow: AgentMessages[number] = {
      id: 'row-1',
      thread_id: 'thread-1',
      seq: 1,
      role: 'assistant',
      status: 'streaming',
      turn_id: 't1',
      content: {
        text: '',
        thinking: [{ text: 'Round one.', tool_call_id: 'call-1' }],
        tool_calls: [
          {
            id: 'audit-row-1',
            tool_call_id: 'call-1',
            tool_name: 'add_node',
            status: 'success',
          },
        ],
      },
    }
    return normalizeAgentTranscript([streamingRow]).messages[0]
  }

  it('keeps a live wait when a restored round replays its thinking frame', () => {
    const message = restoredRound()
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit)

    transport.ingest(turnStatus({ reason: 'turn_user_full', limit: 2 }))
    const waited = emit.mock.calls[0][0].waitHint

    transport.ingest(thinking('Round one.', 'call-1'))

    expect(emit).toHaveBeenCalledTimes(1)
    expect(message.waitHint).toEqual(waited)
    expect(thinkingTexts(message)).toEqual(['Round one.'])

    transport.ingest(turnStatus({ reason: 'turn_user_full', limit: 2 }))
    expect(emit).toHaveBeenCalledTimes(1)
    expect(message.waitHint).toEqual(waited)
  })

  it('publishes a restored-round draft withdrawal without ending the wait episode', () => {
    const message = restoredRound()
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit)

    transport.ingest(thinkingDraft('Round on'))
    transport.ingest(turnStatus({ reason: 'turn_user_full', limit: 2 }))
    const waited = emit.mock.calls.at(-1)?.[0].waitHint
    const callsBeforeReplay = emit.mock.calls.length

    transport.ingest(thinking('Round one.', 'call-1'))

    expect(emit).toHaveBeenCalledTimes(callsBeforeReplay + 1)
    expect(emit.mock.calls.at(-1)?.[0].waitHint).toEqual(waited)
    expect(thinkingTexts(message)).toEqual(['Round one.'])
    expect(message.thinking).toBe(false)

    transport.ingest(turnStatus({ reason: 'turn_user_full', limit: 2 }))
    expect(message.waitHint).toEqual(waited)
    expect(emit).toHaveBeenCalledTimes(callsBeforeReplay + 1)
  })

  it('keeps a live wait when a completed tool frame is replayed', () => {
    const message = restoredRound()
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit)

    transport.ingest(turnStatus({ reason: 'turn_user_full', limit: 2 }))
    const waited = emit.mock.calls[0][0].waitHint

    transport.ingest(toolCall('add_node', 'success', 'call-1'))
    transport.ingest(toolCall('add_node', 'running', 'call-1'))

    expect(emit).toHaveBeenCalledTimes(1)
    expect(message.waitHint).toEqual(waited)

    transport.ingest(turnStatus({ reason: 'turn_user_full', limit: 2 }))
    expect(emit).toHaveBeenCalledTimes(1)
    expect(message.waitHint).toEqual(waited)
  })

  it('publishes a draft withdrawal on a replayed completed tool frame without ending the wait episode', () => {
    const message = restoredRound()
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit)

    transport.ingest(thinkingDraft('Round on'))
    transport.ingest(turnStatus({ reason: 'turn_user_full', limit: 2 }))
    const waited = emit.mock.calls.at(-1)?.[0].waitHint
    const callsBeforeReplay = emit.mock.calls.length

    transport.ingest(toolCall('add_node', 'success', 'call-1'))

    expect(emit).toHaveBeenCalledTimes(callsBeforeReplay + 1)
    expect(emit.mock.calls.at(-1)?.[0].waitHint).toEqual(waited)
    expect(message.thinking).toBe(false)

    transport.ingest(turnStatus({ reason: 'turn_user_full', limit: 2 }))
    expect(message.waitHint).toEqual(waited)
    expect(emit).toHaveBeenCalledTimes(callsBeforeReplay + 1)
  })

  it('clears waitHint when a new tool starts or a restored running tool settles', () => {
    const withNewTool = drive([
      turnStatus({ reason: 'turn_user_full' }),
      toolCall('add_node', 'running', 'call-new'),
    ])
    expect(withNewTool.waitHint).toBeUndefined()

    const restoredRunning = createAssistantMessage(T)
    restoredRunning.parts.push({
      type: 'tool',
      callId: 'call-running',
      name: 'add_node',
      state: 'streaming',
    })
    const transport = createAgentEventTransport(restoredRunning, vi.fn())
    transport.ingest(turnStatus({ reason: 'turn_user_full' }))
    transport.ingest(toolCall('add_node', 'success', 'call-running'))
    expect(restoredRunning.waitHint).toBeUndefined()
  })

  it('keeps a live wait when empty draft withdrawals arrive without an open draft', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit)

    transport.ingest(turnStatus({ reason: 'turn_user_full', limit: 2 }))
    const waited = emit.mock.calls[0][0].waitHint

    transport.ingest(draft(''))
    transport.ingest(thinkingDraft(''))

    expect(emit).toHaveBeenCalledTimes(1)
    expect(message.waitHint).toEqual(waited)
  })

  it.for(['pause', 'fail'] as const)(
    'ignores %s status frames when no wait is active',
    (phase) => {
      const message = createAssistantMessage(T)
      const emit = vi.fn<(m: AssistantMessage) => void>()
      const transport = createAgentEventTransport(message, emit)

      transport.ingest(turnStatus({ phase, reason: 'no_funds' }))

      expect(emit).not.toHaveBeenCalled()
      expect(message.waitHint).toBeUndefined()
    },
  )

  it('clears waitHint when the turn settles', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit)

    transport.ingest(turnStatus({ reason: 'fleet_capacity' }))
    transport.settle()

    expect(emit.mock.calls.at(-1)?.[0].waitHint).toBeUndefined()
    expect(emit.mock.calls.at(-1)?.[0].streaming).toBe(false)
  })

  it('starts waitHint.episode after a completed TurnWaitEpisodeSeed', () => {
    const message = createAssistantMessage(T)
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(
      message,
      emit,
      undefined,
      undefined,
      undefined,
      undefined,
      { episode: 2, active: false },
    )

    expect(transport.waitEpisodeSeed()).toEqual({ episode: 2, active: false })
    transport.ingest(turnStatus({ reason: 'turn_user_full', limit: 3 }))

    expect(emit.mock.calls[0][0].waitHint?.episode).toBe(3)
    expect(transport.waitEpisodeSeed()).toEqual({ episode: 3, active: true })
  })

  it('reuses an active seeded episode on immediate wait replay or non-work frames, and advances after real work or pause', () => {
    const replayMessage = createAssistantMessage(T)
    const replayEmit = vi.fn<(m: AssistantMessage) => void>()
    const replayTransport = createAgentEventTransport(
      replayMessage,
      replayEmit,
      undefined,
      undefined,
      undefined,
      undefined,
      { episode: 1, active: true },
    )
    expect(replayTransport.waitEpisodeSeed()).toEqual({
      episode: 1,
      active: true,
    })
    replayTransport.ingest(thinkingDraft(''))
    expect(replayTransport.waitEpisodeSeed()).toEqual({
      episode: 1,
      active: true,
    })
    replayTransport.ingest(turnStatus({ reason: 'turn_user_full', limit: 3 }))
    expect(replayEmit.mock.calls[0][0].waitHint?.episode).toBe(1)

    const workMessage = createAssistantMessage(T)
    const workEmit = vi.fn<(m: AssistantMessage) => void>()
    const workTransport = createAgentEventTransport(
      workMessage,
      workEmit,
      undefined,
      undefined,
      undefined,
      undefined,
      { episode: 1, active: true },
    )
    workTransport.ingest(thinking('Inspecting graph'))
    expect(workTransport.waitEpisodeSeed()).toEqual({
      episode: 1,
      active: false,
    })
    workTransport.ingest(turnStatus({ reason: 'turn_user_full', limit: 3 }))
    expect(workEmit.mock.calls.at(-1)?.[0].waitHint?.episode).toBe(2)

    const pauseMessage = createAssistantMessage(T)
    const pauseEmit = vi.fn<(m: AssistantMessage) => void>()
    const pauseTransport = createAgentEventTransport(
      pauseMessage,
      pauseEmit,
      undefined,
      undefined,
      undefined,
      undefined,
      { episode: 1, active: true },
    )
    pauseTransport.ingest(turnStatus({ phase: 'pause', reason: 'no_funds' }))
    expect(pauseEmit).not.toHaveBeenCalled()
    expect(pauseTransport.waitEpisodeSeed()).toEqual({
      episode: 1,
      active: false,
    })
    pauseTransport.ingest(turnStatus({ reason: 'turn_user_full', limit: 3 }))
    expect(pauseEmit.mock.calls[0][0].waitHint?.episode).toBe(2)
  })
})

describe('partial script edits', () => {
  function partialFrame(fields: Record<string, unknown>) {
    const event = zAgentWsEvent.parse({
      type: 'agent_tool_call',
      data: {
        ...toolCall('run_script', 'error').data,
        error_code: 'edits_partial',
        ...fields,
      },
    })
    if (event.type !== 'agent_tool_call') throw new Error('Expected tool call')
    return event
  }

  function result(fields: Record<string, unknown>) {
    return drive([partialFrame(fields)]).parts[0]
  }

  it('marks the failed script partial from the error code', () => {
    expect(result({})).toMatchObject({
      ok: false,
      state: 'done',
      partialEdits: true,
    })
  })

  it('derives nothing from fields outside the generated contract', () => {
    const part = result({
      edit_outcome: { applied_count: 1, remaining_count: 2 },
    })
    expect(part).toMatchObject({ ok: false, partialEdits: true })
    expect(part).not.toHaveProperty('edit_outcome')
  })

  it.for([
    { error_code: undefined },
    { error_code: 'edits_not_applied' },
    { tool_name: 'add_node' },
    { status: 'success', error_code: undefined },
  ])('keeps generic error behavior for case %#', (fields) => {
    const part = result(fields)
    expect(part).toMatchObject({ state: 'done' })
    expect(part).toHaveProperty('partialEdits', undefined)
  })

  it('marks a restored failed call partial when its frame replays', () => {
    const message = createAssistantMessage(T)
    message.parts = [
      {
        type: 'tool',
        callId: 'call-1',
        name: 'run_script',
        state: 'done',
        ok: false,
      },
    ]
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit)

    transport.ingest(partialFrame({ tool_call_id: 'call-1' }))
    expect(emit).toHaveBeenCalledTimes(1)
    expect(toolParts(message)).toEqual([
      expect.objectContaining({ callId: 'call-1', partialEdits: true }),
    ])

    transport.ingest(partialFrame({ tool_call_id: 'call-1' }))
    expect(emit).toHaveBeenCalledTimes(1)
  })

  it('keeps the partial state when a replayed frame lacks the code', () => {
    const message = createAssistantMessage(T)
    message.parts = [
      {
        type: 'tool',
        callId: 'call-1',
        name: 'run_script',
        state: 'done',
        ok: false,
        partialEdits: true,
      },
    ]
    const emit = vi.fn<(m: AssistantMessage) => void>()
    const transport = createAgentEventTransport(message, emit)

    transport.ingest(
      partialFrame({ tool_call_id: 'call-1', error_code: undefined }),
    )
    expect(emit).not.toHaveBeenCalled()
    expect(toolParts(message)[0].partialEdits).toBe(true)
  })
})
