import { assert, describe, expect, it } from 'vitest'

import {
  isAgentEvent,
  parseAgentWsEvent,
  zAgentCancelAccepted,
  zAgentError,
  zAgentMessage,
  zAgentMessages,
  zAgentTurnAccepted,
  zAgentWsEvent,
  zPersistedToolCallSummary
} from './agentApiSchema'
import type { ZodTypeAny } from 'zod'

const fixtureText = import.meta.glob('./__fixtures__/agent/*.jsonl', {
  query: '?raw',
  import: 'default',
  eager: true
})

function jsonlLines(path: string): unknown[] {
  return fixtureText[path]
    .split('\n')
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as unknown)
}

const wsPaths = Object.keys(fixtureText).filter((path) => path.includes('/ws-'))
const restPath = './__fixtures__/agent/rest-responses.jsonl'

interface WsLine {
  frame: { type: string }
}

interface RestLine {
  op: string
  status: number
  body: unknown
}

describe('agentApiSchema fixture gate', () => {
  describe('ws frames: every line is a valid agent event or a recognized-foreign frame', () => {
    it('the ws fixture glob finds at least one capture', () => {
      expect(wsPaths.length).toBeGreaterThan(0)
    })

    it.for(wsPaths)('%s', (path) => {
      const lines = jsonlLines(path) as WsLine[]
      lines.forEach((line, index) => {
        const { frame } = line
        if (isAgentEvent(frame.type)) {
          const result = zAgentWsEvent.safeParse(frame)
          if (!result.success) {
            throw new Error(
              `${path} line ${index} (${frame.type}) failed: ${result.error.message}`
            )
          }
        } else {
          expect(
            zAgentWsEvent.safeParse(frame).success,
            `${path} line ${index} (${frame.type}) must stay foreign to the agent union`
          ).toBe(false)
        }
      })
    })
  })

  describe('rest responses: each line parses through its op/status schema', () => {
    const restLines = jsonlLines(restPath) as RestLine[]

    it.for(restLines.map((line, index) => [index, line] as const))(
      'line %i',
      ([index, line]) => {
        const schema = restSchemaFor(line)
        const result = schema.safeParse(line.body)
        if (!result.success) {
          throw new Error(
            `rest line ${index} (op=${line.op} status=${line.status}) failed: ${result.error.message}`
          )
        }
      }
    )
  })
})

function restSchemaFor(line: RestLine): ZodTypeAny {
  if (line.status >= 400) return zAgentError
  if (line.op.startsWith('postMessage')) return zAgentTurnAccepted
  if (line.op.startsWith('getMessages')) return zAgentMessages
  if (line.op.startsWith('cancelMessage')) return zAgentCancelAccepted
  throw new Error(`no schema mapped for op=${line.op} status=${line.status}`)
}

describe('agentApiSchema contract subtleties', () => {
  const doneBase = {
    type: 'agent_message_done',
    data: { message_id: 'm1', thread_id: 't1' }
  }

  it('accepts a null skill on tool-call frames', () => {
    const parsed = zAgentWsEvent.parse({
      type: 'agent_tool_call',
      data: {
        tool_call_id: 'call-1',
        tool_name: 'load_skill',
        status: 'success',
        skill: null,
        message_id: 'm1',
        thread_id: 't1'
      }
    })

    expect(parsed).toMatchObject({ data: { skill: null } })
  })

  it('keeps terminal document correlation fields for canvas-scoped release', () => {
    const parsed = zAgentWsEvent.parse({
      type: 'agent_tool_call',
      data: {
        tool_call_id: 'call-1',
        tool_name: 'add_node',
        status: 'success',
        workflow_id: 'wf-1',
        op_ids: ['op-1', 'op-2'],
        doc_seq: 8,
        doc_lineage_seq: 3,
        message_id: 'm1',
        thread_id: 't1'
      }
    })

    expect(parsed).toMatchObject({
      data: {
        workflow_id: 'wf-1',
        op_ids: ['op-1', 'op-2'],
        doc_seq: 8,
        doc_lineage_seq: 3
      }
    })
  })

  it('keeps canonical bounded partial edit metadata', () => {
    const parsed = zAgentWsEvent.parse({
      type: 'agent_tool_call',
      data: {
        tool_call_id: 'call-1',
        tool_name: 'run_script',
        status: 'error',
        edit_outcome: {
          state: 'partial',
          staged_count: 256,
          applied_count: 255,
          remaining_count: 1,
          failed_index: 255,
          failure_code: 'invalid_slot_2',
          requires_canvas_refresh: true
        },
        message_id: 'm1',
        thread_id: 't1'
      }
    })

    expect(parsed).toMatchObject({
      data: {
        edit_outcome: {
          state: 'partial',
          staged_count: 256,
          applied_count: 255,
          remaining_count: 1,
          failed_index: 255,
          failure_code: 'invalid_slot_2',
          requires_canvas_refresh: true
        }
      }
    })
  })

  it.for([
    ['over-bound count', { staged_count: 257 }],
    ['zero accepted prefix', { applied_count: 0 }],
    ['accepted count beyond staged edits', { applied_count: 3 }],
    [
      'adversarial overflow counts',
      { applied_count: 255, remaining_count: 255, failed_index: 0 }
    ],
    ['failed index beyond staged edits', { failed_index: 2 }],
    ['remaining suffix inconsistent with failure', { remaining_count: 2 }],
    ['unbounded failure code', { failure_code: 'Invalid slot' }],
    ['no required refresh', { requires_canvas_refresh: false }],
    ['unexpected field', { retry_script: true }]
  ])(
    'drops %s partial metadata without dropping its terminal frame',
    (_, patch) => {
      const parsed = zAgentWsEvent.parse({
        type: 'agent_tool_call',
        data: {
          tool_call_id: 'call-1',
          tool_name: 'run_script',
          status: 'error',
          edit_outcome: {
            state: 'partial',
            staged_count: 2,
            applied_count: 1,
            remaining_count: 1,
            failed_index: 1,
            failure_code: 'invalid_slot',
            requires_canvas_refresh: true,
            ...patch
          },
          message_id: 'm1',
          thread_id: 't1'
        }
      })

      assert(parsed.type === 'agent_tool_call')
      expect(parsed.data.status).toBe('error')
      expect(parsed.data.edit_outcome).toBeUndefined()
    }
  )

  it('keeps a valid coalesced partial prefix whose applied count differs from its failed index', () => {
    const parsed = zAgentWsEvent.parse({
      type: 'agent_tool_call',
      data: {
        tool_call_id: 'call-1',
        tool_name: 'run_script',
        status: 'error',
        error_code: 'edits_partial',
        edit_outcome: {
          state: 'partial',
          staged_count: 5,
          applied_count: 2,
          remaining_count: 2,
          failed_index: 3,
          failure_code: 'invalid_slot',
          requires_canvas_refresh: true
        },
        message_id: 'm1',
        thread_id: 't1'
      }
    })

    assert(parsed.type === 'agent_tool_call')
    expect(parsed.data.edit_outcome).toMatchObject({
      staged_count: 5,
      applied_count: 2,
      remaining_count: 2,
      failed_index: 3
    })
  })

  it('drops malformed advisory correlation without dropping the terminal tool frame', () => {
    const parsed = zAgentWsEvent.parse({
      type: 'agent_tool_call',
      data: {
        tool_call_id: 'call-1',
        tool_name: 'add_node',
        status: 'success',
        workflow_id: '',
        op_ids: [],
        doc_seq: -1,
        doc_lineage_seq: null,
        job_id: 123,
        job_workflow_id: null,
        message_id: 'm1',
        thread_id: 't1'
      }
    })

    assert(parsed.type === 'agent_tool_call')
    expect(parsed.data).toMatchObject({
      tool_call_id: 'call-1',
      status: 'success'
    })
    expect(parsed.data.workflow_id).toBeUndefined()
    expect(parsed.data.op_ids).toBeUndefined()
    expect(parsed.data.doc_seq).toBeUndefined()
    expect(parsed.data.doc_lineage_seq).toBeUndefined()
    expect(parsed.data.job_id).toBeUndefined()
    expect(parsed.data.job_workflow_id).toBeUndefined()

    const controlCharacterParsed = zAgentWsEvent.parse({
      type: 'agent_tool_call',
      data: {
        tool_call_id: 'call-2',
        tool_name: 'run',
        status: 'success',
        job_id: 'job\n2',
        job_workflow_id: 'wf-1',
        message_id: 'm2',
        thread_id: 't1'
      }
    })

    assert(controlCharacterParsed.type === 'agent_tool_call')
    expect(controlCharacterParsed.data.job_id).toBeUndefined()
    expect(controlCharacterParsed.data.job_workflow_id).toBe('wf-1')
  })

  it('keeps the download file name on a bash tool-call frame', () => {
    const parsed = zAgentWsEvent.parse({
      type: 'agent_tool_call',
      data: {
        tool_call_id: 'call-1',
        tool_name: 'bash',
        status: 'running',
        download: 'flux1-dev.safetensors',
        message_id: 'm1',
        thread_id: 't1'
      }
    })

    assert(parsed.type === 'agent_tool_call')
    expect(parsed.data.download).toBe('flux1-dev.safetensors')
  })

  it.for([
    { label: 'non-string', download: 42 },
    { label: 'empty', download: '' },
    { label: 'newline', download: 'a\nb.safetensors' },
    { label: 'escape character', download: 'a\u001bb.safetensors' }
  ])(
    'drops a $label download instead of the whole tool-call frame',
    ({ download }) => {
      const parsed = zAgentWsEvent.parse({
        type: 'agent_tool_call',
        data: {
          tool_call_id: 'call-1',
          tool_name: 'bash',
          status: 'running',
          download,
          message_id: 'm1',
          thread_id: 't1'
        }
      })

      assert(parsed.type === 'agent_tool_call')
      expect(parsed.data.download).toBeUndefined()
    }
  )

  it('drops a download longer than the contract allows', () => {
    const parsed = zAgentWsEvent.parse({
      type: 'agent_tool_call',
      data: {
        tool_call_id: 'call-1',
        tool_name: 'bash',
        status: 'running',
        download: `${'a'.repeat(254)}😀tail`,
        message_id: 'm1',
        thread_id: 't1'
      }
    })

    assert(parsed.type === 'agent_tool_call')
    expect(parsed.data.download).toBeUndefined()
  })

  it('clamps an over-long skill instead of dropping the tool-call frame', () => {
    const parsed = zAgentWsEvent.parse({
      type: 'agent_tool_call',
      data: {
        tool_call_id: 'call-1',
        tool_name: 'load_skill',
        status: 'running',
        skill: 'a'.repeat(300),
        message_id: 'm1',
        thread_id: 't1'
      }
    })

    assert(parsed.type === 'agent_tool_call')
    expect(parsed.data.skill).toBe('a'.repeat(256))
  })

  it('does not split a Unicode code point when clamping a skill', () => {
    const parsed = zAgentWsEvent.parse({
      type: 'agent_tool_call',
      data: {
        tool_call_id: 'call-1',
        tool_name: 'load_skill',
        status: 'running',
        skill: `${'a'.repeat(255)}😀tail`,
        message_id: 'm1',
        thread_id: 't1'
      }
    })

    assert(parsed.type === 'agent_tool_call')
    expect(parsed.data.skill).toBe(`${'a'.repeat(255)}😀`)
  })

  it('clamps an over-long skill on a persisted tool-call row', () => {
    const parsed = zPersistedToolCallSummary.parse({
      id: 'audit-row-uuid-1',
      tool_call_id: 'call-1',
      tool_name: 'load_skill',
      status: 'success',
      skill: 'a'.repeat(300)
    })

    expect(parsed.skill).toBe('a'.repeat(256))
  })

  it('accepts an explicit null tool_call_id and duration_ms on a persisted tool-call row', () => {
    const parsed = zPersistedToolCallSummary.safeParse({
      id: 'audit-row-uuid-1',
      tool_call_id: null,
      tool_name: 'search_nodes',
      status: 'success',
      duration_ms: null
    })

    expect(parsed.success).toBe(true)
  })

  it('accepts a persisted tool-call row with no status key or an explicit null status', () => {
    const noStatusKey = zPersistedToolCallSummary.safeParse({
      id: 'audit-row-uuid-1',
      tool_call_id: 'call-1',
      tool_name: 'search_nodes'
    })
    const nullStatus = zPersistedToolCallSummary.safeParse({
      id: 'audit-row-uuid-1',
      tool_call_id: 'call-1',
      tool_name: 'search_nodes',
      status: null
    })

    expect(noStatusKey.success).toBe(true)
    expect(nullStatus.success).toBe(true)
  })

  it.for([null, 'not-an-array', 42, {}])(
    'does not throw zAgentMessages.parse() when content.tool_calls is %s instead of an array',
    (toolCalls) => {
      expect(() =>
        zAgentMessages.parse([
          {
            id: 'row-1',
            thread_id: 't1',
            turn_id: 'turn-a',
            seq: 1,
            role: 'assistant',
            status: 'complete',
            content: { text: 'Done', tool_calls: toolCalls }
          }
        ])
      ).not.toThrow()
    }
  )

  it('keeps a whole transcript readable when a persisted tool-call row is malformed', () => {
    const parsed = zAgentMessages.parse([
      {
        id: 'row-1',
        thread_id: 't1',
        turn_id: 'turn-a',
        seq: 1,
        role: 'assistant',
        status: 'complete',
        content: {
          text: 'Done',
          tool_calls: [{ unexpected: 'shape' }]
        }
      }
    ])

    expect(parsed[0].content?.tool_calls).toEqual([{ unexpected: 'shape' }])
  })

  it('accepts agent_message_done with usage null (cancelled turn)', () => {
    expect(
      zAgentWsEvent.safeParse({
        ...doneBase,
        data: { ...doneBase.data, usage: null }
      }).success
    ).toBe(true)
  })

  it.for([
    {
      name: 'fully populated',
      usage: {
        input_tokens: 4493,
        output_tokens: 425,
        total_tokens: 4918,
        cache_read_input_tokens: 35596,
        cache_creation_input_tokens: 0,
        charge_micro_usd: 6038
      }
    },
    {
      name: 'partially populated',
      usage: { input_tokens: 1, output_tokens: 2 }
    },
    { name: 'empty', usage: {} }
  ])('accepts $name agent_message_done usage', ({ usage }) => {
    const parsed = zAgentWsEvent.parse({
      ...doneBase,
      data: { ...doneBase.data, usage }
    })

    assert(parsed.type === 'agent_message_done')
    expect(parsed.data.usage).toEqual(usage)
  })

  it.for([
    { name: 'string', usage: 'nope' },
    { name: 'number', usage: 42 },
    { name: 'string token count', usage: { input_tokens: '4493' } },
    { name: 'negative charge', usage: { charge_micro_usd: -1 } },
    { name: 'zero charge', usage: { charge_micro_usd: 0 } },
    { name: 'fractional charge', usage: { charge_micro_usd: 1.5 } }
  ])('degrades $name usage instead of failing the done frame', ({ usage }) => {
    const parsed = zAgentWsEvent.parse({
      ...doneBase,
      data: { ...doneBase.data, usage }
    })

    assert(parsed.type === 'agent_message_done')
    expect(parsed.data.usage).toBeUndefined()
  })

  it('keeps draft frames foreign to this union', () => {
    expect(isAgentEvent('draft_patch')).toBe(false)
    expect(isAgentEvent('draft_version')).toBe(false)
  })

  it('rejects an unknown event type in the union while isAgentEvent stays false', () => {
    expect(zAgentWsEvent.safeParse({ type: 'status', data: {} }).success).toBe(
      false
    )
    expect(isAgentEvent('status')).toBe(false)
  })

  it('accepts extra additive keys in event data', () => {
    const parsed = parseAgentWsEvent({
      type: 'agent_active_tab',
      data: { workflow_id: 'w1', future_field: true }
    })
    expect(parsed.success).toBe(true)
  })

  it('accepts the canonical tool lifecycle and rejects the legacy shape', () => {
    const data = {
      tool_call_id: 'call-1',
      tool_name: 'add_node',
      message_id: 'm1',
      thread_id: 't1'
    }

    for (const status of ['running', 'success', 'error']) {
      expect(
        zAgentWsEvent.safeParse({
          type: 'agent_tool_call',
          data: { ...data, status }
        }).success
      ).toBe(true)
    }
    expect(
      zAgentWsEvent.safeParse({
        type: 'agent_tool_call',
        data: { ...data, tool_call_id: undefined, status: 'success' }
      }).success
    ).toBe(false)
    expect(
      zAgentWsEvent.safeParse({
        type: 'agent_tool_call',
        data: { ...data, status: 'success', args: [] }
      }).success
    ).toBe(false)
  })

  it.for([
    ['no_funds', 'PAYMENT_REQUIRED'],
    ['manual_block', 'PAYMENT_REQUIRED'],
    ['funds_unavailable', 'SERVICE_UNAVAILABLE']
  ] as const)('accepts the Agent admission reason %s', ([reason, type]) => {
    expect(
      zAgentError.safeParse({
        error: { message: 'actionable message', type, reason }
      }).success
    ).toBe(true)
  })

  it('rejects an unknown Agent admission reason', () => {
    expect(
      zAgentError.safeParse({
        error: {
          message: 'unknown denial',
          type: 'PAYMENT_REQUIRED',
          reason: 'subscription_inactive'
        }
      }).success
    ).toBe(false)
  })

  it.for([
    'agent_active_tab',
    'agent_ask',
    'agent_ask_resolved',
    'agent_message_delta',
    'agent_message_done',
    'agent_message_draft',
    'agent_thinking',
    'agent_thinking_draft',
    'agent_tool_call',
    'agent_turn_status'
  ])('recognizes %s as an Agent event', (type) => {
    expect(isAgentEvent(type)).toBe(true)
  })

  it.for(['doc_update', 'doc_subscribed', 'status', 'executing', 'agent_'])(
    'does not recognize %s as an Agent event',
    (type) => {
      expect(isAgentEvent(type)).toBe(false)
    }
  )

  it('parses an agent_message_draft frame, including the empty draft that withdraws one', () => {
    for (const text of ['Here is your video', '']) {
      const parsed = parseAgentWsEvent({
        type: 'agent_message_draft',
        data: { thread_id: 'th-1', message_id: 'message-1', text }
      })
      expect(parsed.success).toBe(true)
    }
  })

  it('rejects an agent_message_draft frame without a string text', () => {
    for (const data of [
      { thread_id: 'th-1', message_id: 'message-1' },
      { thread_id: 'th-1', message_id: 'message-1', text: 42 }
    ]) {
      expect(
        parseAgentWsEvent({ type: 'agent_message_draft', data }).success
      ).toBe(false)
    }
  })

  it('parses the additive run-approval ask and resolution contract', () => {
    const pending = zAgentWsEvent.parse({
      type: 'agent_ask',
      data: {
        thread_id: 'th-1',
        message_id: 'message-1',
        ask_id: 'turn-1:call-1',
        kind: 'run_approval',
        context: {
          workflow_id: 'workflow-1',
          workflow_name: 'Portrait workflow'
        },
        prompt: 'Run workflow “Portrait workflow”?',
        options: [
          { id: 'run', label: 'Run' },
          { id: 'cancel', label: 'Cancel' }
        ],
        min_selections: 1,
        max_selections: 1,
        allow_other: false
      }
    })
    expect(pending.type).toBe('agent_ask')

    const resolved = zAgentWsEvent.parse({
      type: 'agent_ask_resolved',
      data: {
        thread_id: 'th-1',
        message_id: 'message-1',
        ask_id: 'turn-1:call-1',
        status: 'answered',
        selected: ['run']
      }
    })
    expect(resolved.type).toBe('agent_ask_resolved')
  })

  it('keeps a run-approval pending_ask on a hydrated assistant message', () => {
    const parsed = zAgentMessage.parse({
      id: 'message-1',
      thread_id: 'th-1',
      seq: 2,
      role: 'assistant',
      status: 'streaming',
      turn_id: 'turn-1',
      pending_ask: {
        message_id: 'message-1',
        ask_id: 'turn-1:call-1',
        kind: 'run_approval',
        context: {
          workflow_id: 'workflow-1',
          workflow_name: 'Portrait workflow'
        },
        prompt: 'Run workflow “Portrait workflow”?',
        options: [
          { id: 'run', label: 'Run' },
          { id: 'cancel', label: 'Cancel' }
        ],
        min_selections: 1,
        max_selections: 1,
        allow_other: false
      }
    })

    expect(parsed.pending_ask).toMatchObject({
      kind: 'run_approval',
      ask_id: 'turn-1:call-1'
    })
  })

  it('parses agent_active_tab with an optional stable locator and rejects a missing workflow_id', () => {
    const parsed = zAgentWsEvent.safeParse({
      type: 'agent_active_tab',
      data: {
        workflow_id: 'wf-1',
        node_locator_id: '42',
        thread_id: 'th-1'
      }
    })
    expect(parsed.success).toBe(true)
    if (parsed.success)
      expect(parsed.data.data).toMatchObject({ node_locator_id: '42' })
    expect(
      zAgentWsEvent.safeParse({
        type: 'agent_active_tab',
        data: { workflow_id: 'wf-1', thread_id: 'th-1' }
      }).success
    ).toBe(true)
    expect(
      zAgentWsEvent.safeParse({
        type: 'agent_active_tab',
        data: { thread_id: 'th-1' }
      }).success
    ).toBe(false)
    expect(
      zAgentWsEvent.safeParse({
        type: 'agent_active_tab',
        data: { workflow_id: 'wf-1', node_locator_id: 'invalid:42' }
      }).success
    ).toBe(false)
  })

  it.for([
    { name: 'an unknown action', data: { action: 'paused' } },
    { name: 'an empty pack name', data: { pack: '' } },
    {
      name: 'a bidi override in the pack name',
      data: { pack: 'evil\u202Epack' }
    },
    { name: 'a newline in the pack name', data: { pack: 'two\nlines' } },
    { name: 'no restart flag', data: { restart_required: undefined } }
  ])('rejects an agent_extension_changed frame with $name', ({ data }) => {
    const parsed = zAgentWsEvent.safeParse({
      type: 'agent_extension_changed',
      data: {
        message_id: 'm',
        thread_id: 't',
        action: 'removed',
        pack: 'comfy-cushions',
        agent_created: false,
        restart_required: true,
        ...data
      }
    })

    expect(parsed.success).toBe(false)
  })

  it.for([
    {
      name: 'wait without limit',
      data: {
        phase: 'wait',
        reason: 'turn_user_full',
        position: 0,
        wait_seconds: 0
      },
      expectedLimit: undefined
    },
    {
      name: 'wait with server limit',
      data: {
        phase: 'wait',
        reason: 'turn_user_full',
        position: 1,
        wait_seconds: 12,
        limit: 4
      },
      expectedLimit: 4
    },
    {
      name: 'pause phase',
      data: {
        phase: 'pause',
        reason: 'no_funds',
        position: 0,
        wait_seconds: 60
      },
      expectedLimit: undefined
    },
    {
      name: 'fail phase',
      data: {
        phase: 'fail',
        reason: 'paused_expired',
        position: 0,
        wait_seconds: 0
      },
      expectedLimit: undefined
    }
  ])(
    'parses an agent_turn_status frame for $name',
    ({ data, expectedLimit }) => {
      const parsed = parseAgentWsEvent({
        type: 'agent_turn_status',
        data: {
          thread_id: 'th-1',
          message_id: 'm-1',
          ...data
        }
      })

      expect(parsed.success).toBe(true)
      if (parsed.success && parsed.data.type === 'agent_turn_status') {
        expect(parsed.data.data.phase).toBe(data.phase)
        expect(parsed.data.data.reason).toBe(data.reason)
        expect(parsed.data.data.limit).toBe(expectedLimit)
      }
    }
  )

  it.for([
    { name: 'an unknown phase', data: { phase: 'queued' } },
    { name: 'a negative position', data: { position: -1 } },
    { name: 'a negative wait_seconds', data: { wait_seconds: -5 } },
    { name: 'a zero limit', data: { limit: 0 } },
    { name: 'a non-integer limit', data: { limit: 2.5 } },
    { name: 'a missing thread_id', data: { thread_id: undefined } },
    { name: 'a missing message_id', data: { message_id: undefined } }
  ])('rejects an agent_turn_status frame with $name', ({ data }) => {
    const parsed = parseAgentWsEvent({
      type: 'agent_turn_status',
      data: {
        phase: 'wait',
        reason: 'turn_user_full',
        position: 0,
        wait_seconds: 0,
        thread_id: 'th-1',
        message_id: 'm-1',
        ...data
      }
    })

    expect(parsed.success).toBe(false)
  })

  it('accepts an AgentMessage with status interrupted', () => {
    expect(
      zAgentMessage.safeParse({
        id: 'm1',
        thread_id: 't1',
        seq: 3,
        role: 'assistant',
        status: 'interrupted',
        turn_id: 'x1'
      }).success
    ).toBe(true)
  })

  it('accepts an AgentMessage with content omitted', () => {
    expect(
      zAgentMessage.safeParse({
        id: 'm1',
        thread_id: 't1',
        seq: 0,
        role: 'user',
        status: 'complete',
        turn_id: 'x1'
      }).success
    ).toBe(true)
  })
})
