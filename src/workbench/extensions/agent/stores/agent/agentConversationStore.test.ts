import { reportError } from '@comfyorg/telemetry/reportError'
import { fromPartial } from '@total-typescript/shoehorn'
import { assert, describe, expect, it, onTestFinished, vi } from 'vitest'
import { nextTick, watch } from 'vue'

import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type { LoadedComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import {
  createSharedObjectUrl,
  releaseSharedObjectUrl,
} from '@/utils/objectUrlUtil'
import { STALE_AFTER_MS } from '@/workbench/extensions/agent/crdt/lifecycleTiming'
import type {
  AgentMessages,
  TurnId,
} from '@/workbench/extensions/agent/schemas/agentApiSchema'
import {
  toTurnId,
  zAgentMessages,
  zAgentWsEvent,
} from '@/workbench/extensions/agent/schemas/agentApiSchema'
import type {
  AgentChatEvent,
  CanvasSyncEvidence,
} from '@/workbench/extensions/agent/services/agent/agentEventTransport'
import { LATE_CANVAS_CONFIRMATION_MS } from '@/workbench/extensions/agent/services/agent/agentEventTransport'
import type { AssistantMessage } from '@/workbench/extensions/agent/services/agent/agentMessageParts'
import { askIdOf } from '@/workbench/extensions/agent/services/agent/agentMessageParts'

import type { TurnTab } from './agentConversationStore'
import { useAgentConversationStore } from './agentConversationStore'

vi.mock(import('@/scripts/app'))

const chat = (raw: unknown): AgentChatEvent => zAgentWsEvent.parse(raw)
const thinking = (id: string, delta: string): AgentChatEvent =>
  chat({
    type: 'agent_thinking',
    data: { delta, message_id: id, thread_id: 'th' },
  })
const delta = (id: string, text: string): AgentChatEvent =>
  chat({
    type: 'agent_message_delta',
    data: { delta: text, message_id: id, thread_id: 'th' },
  })
const toolCall = (
  id: string,
  name: string,
  status: string,
  correlation?: { workflow_id: string; op_ids: string[] },
): AgentChatEvent =>
  chat({
    type: 'agent_tool_call',
    data: {
      tool_call_id: `call-${name}`,
      tool_name: name,
      status,
      ...correlation,
      message_id: id,
      thread_id: 'th',
    },
  })
const liveCanvasEvidence = (
  workflowId: string,
  opIds: readonly string[] = [],
): CanvasSyncEvidence => ({ workflowId, opIds, isLive: true })
const done = (id: string): AgentChatEvent =>
  chat({
    type: 'agent_message_done',
    data: { message_id: id, thread_id: 'th', usage: null },
  })
const runApproval = (
  id: string,
  askId: string,
  overrides: Record<string, unknown> = {},
): AgentChatEvent =>
  chat({
    type: 'agent_ask',
    data: {
      message_id: id,
      thread_id: 'th',
      ask_id: askId,
      kind: 'run_approval',
      prompt: 'Run workflow?',
      options: [
        { id: 'run', label: 'Run' },
        { id: 'cancel', label: 'Cancel' },
      ],
      min_selections: 1,
      max_selections: 1,
      allow_other: false,
      ...overrides,
    },
  })
const askResolved = (id: string, askId: string): AgentChatEvent =>
  chat({
    type: 'agent_ask_resolved',
    data: {
      message_id: id,
      thread_id: 'th',
      ask_id: askId,
      status: 'answered',
      selected: ['run'],
    },
  })

const T1 = 't1' as TurnId
const T2 = 't2' as TurnId

const historyRow = (
  seq: number,
  role: 'user' | 'assistant',
  turnId: string,
  text: string,
  id: string = `row-${seq}`,
): AgentMessages[number] => ({
  id,
  thread_id: 'th',
  seq,
  role,
  status: 'complete',
  turn_id: turnId,
  content: { text },
})

/** A thread whose latest turn is parked on an unanswered run approval. */
const parkedApprovalTranscript = (threadId: string): AgentMessages => [
  {
    ...historyRow(1, 'user', 'turn-1', 'Run it', 'user-message-1'),
    thread_id: threadId,
  },
  zAgentMessages.parse([
    {
      id: 'assistant-message-1',
      thread_id: threadId,
      seq: 2,
      role: 'assistant',
      status: 'streaming',
      turn_id: 'turn-1',
      pending_ask: {
        message_id: 'assistant-message-1',
        ask_id: 'turn-1:call-1',
        kind: 'run_approval',
        context: { workflow_id: 'workflow-1' },
        prompt: 'Run workflow?',
        options: [
          { id: 'run', label: 'Run' },
          { id: 'cancel', label: 'Cancel' },
        ],
        min_selections: 1,
        max_selections: 1,
        allow_other: false,
      },
    },
  ])[0],
]

const activeTab = (
  workflowId: string,
  id?: string,
  threadId = 'th',
): AgentChatEvent =>
  chat({
    type: 'agent_active_tab',
    data: { workflow_id: workflowId, message_id: id, thread_id: threadId },
  })

type ConversationStore = ReturnType<typeof useAgentConversationStore>

const tabLinkIds = (store: ReturnType<typeof useAgentConversationStore>) =>
  store.messages.flatMap((m) =>
    m.parts.flatMap((p) => (p.type === 'tabLink' ? [p.workflowId] : [])),
  )

const partTexts = (store: ReturnType<typeof useAgentConversationStore>) =>
  store.messages.flatMap((m) =>
    m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])),
  )

function messageTexts(
  store: ReturnType<typeof useAgentConversationStore>,
  id: TurnId,
): string[] | undefined {
  return store.messages
    .find((m) => m.id === id)
    ?.parts.flatMap((p) => (p.type === 'text' ? [p.text] : []))
}

describe('useAgentConversationStore', () => {
  describe('interrupted turns (FRONT-5470)', () => {
    it('records every unsettled turn at teardown, one per thread', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.startTurn(T1)
      store.stashActiveTurn()
      store.setThreadId('th-other')
      store.hydrate([])
      store.startTurn(T2)

      store.rememberInterruptedTurns()
      store.abortActiveTurn('panel-teardown')
      store.dropBackgroundTurns('panel-teardown')

      expect(store.interruptedTurnFor('th')?.turnId).toBe(T1)
      expect(store.interruptedTurnFor('th-other')?.turnId).toBe(T2)
    })

    it('keeps an unresolved record when a later teardown records another thread', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.startTurn(T1)
      store.rememberInterruptedTurns()
      store.abortActiveTurn('panel-teardown')
      const first = store.interruptedTurnFor('th')

      store.setThreadId('th-other')
      store.hydrate([])
      store.startTurn(T2)
      store.rememberInterruptedTurns()
      store.abortActiveTurn('panel-teardown')

      expect(store.interruptedTurnFor('th')).toBe(first)
      expect(store.interruptedTurnFor('th-other')?.turnId).toBe(T2)
    })

    it('releases a record only for its own turn or exact record', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.startTurn(T1)
      store.rememberInterruptedTurns()
      store.abortActiveTurn('panel-teardown')
      const held = store.interruptedTurnFor('th')
      assert(held)

      store.forgetInterruptedTurn('th', { turnId: T2 })
      store.forgetInterruptedTurn('th', { record: { ...held } })
      expect(store.interruptedTurnFor('th')).toBe(held)

      store.forgetInterruptedTurn('th', { record: held })
      expect(store.interruptedTurnFor('th')).toBeUndefined()
    })

    it("a release for one thread never releases another thread's record", () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.startTurn(T1)
      store.stashActiveTurn()
      store.setThreadId('th-other')
      store.hydrate([])
      store.startTurn(T2)
      store.rememberInterruptedTurns()
      store.abortActiveTurn('panel-teardown')
      store.dropBackgroundTurns('panel-teardown')
      const other = store.interruptedTurnFor('th-other')
      const held = store.interruptedTurnFor('th')
      assert(other && held)

      store.forgetInterruptedTurn('th', { record: other })
      store.forgetInterruptedTurn('th', { turnId: T2 })
      expect(store.interruptedTurnFor('th')).toBe(held)
      store.forgetInterruptedTurn('th', { record: held })
      expect(store.interruptedTurnFor('th')).toBeUndefined()
      expect(store.interruptedTurnFor('th-other')).toBe(other)
    })

    it('treats a held thread as busy for every send gate', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.startTurn(T1)
      store.rememberInterruptedTurns()
      store.abortActiveTurn('panel-teardown')

      expect(store.isOriginBusy({ kind: 'thread', threadId: 'th' })).toBe(true)
      expect(store.isOriginBusy({ kind: 'thread', threadId: 'th-other' })).toBe(
        false,
      )
    })

    it('releases the record when a live turn takes the thread, and on account change', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.startTurn(T1)
      store.rememberInterruptedTurns()
      store.abortActiveTurn('panel-teardown')
      store.startTurn(T2)
      expect(store.interruptedTurnFor('th')).toBeUndefined()

      store.rememberInterruptedTurns()
      store.abortActiveTurn('panel-teardown')
      expect(store.interruptedTurnFor('th')?.turnId).toBe(T2)
      store.resetForAccountChange()
      expect(store.interruptedTurnFor('th')).toBeUndefined()
    })
  })
  describe('reported turn credits', () => {
    const ROW_A = 'assistant-row-a' as TurnId
    const ROW_B = 'assistant-row-b' as TurnId
    const TURN_A = 'server-turn-a' as TurnId
    const TURN_B = 'server-turn-b' as TurnId
    const doneWithCharge = (id: string, chargeMicroUsd: number) =>
      chat({
        type: 'agent_message_done',
        data: {
          message_id: id,
          thread_id: 'th',
          usage: { charge_micro_usd: chargeMicroUsd },
        },
      })
    const settledTurn = (
      turnId: string,
      assistantRowId: string,
      seq = 1,
    ): AgentMessages => [
      historyRow(seq, 'user', turnId, 'Add a KSampler node.', `user-${seq}`),
      historyRow(seq + 1, 'assistant', turnId, 'Done.', assistantRowId),
    ]

    it('keeps the served charge when the same thread rehydrates', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.startTurn(ROW_A)
      store.ingest(doneWithCharge(ROW_A, 6038))
      const live = store.messages.find((message) => message.id === ROW_A)
      expect(live?.creditsUsed).toBeCloseTo(1.274)

      store.hydrate(settledTurn(TURN_A, ROW_A))

      const restored = store.messages.find((message) => message.id === TURN_A)
      expect(restored?.creditsUsed).toBeCloseTo(1.274)
    })

    it('restores only the turns whose charge was served', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.startTurn(ROW_A)
      store.ingest(doneWithCharge(ROW_A, 6038))
      store.startTurn(ROW_B)
      store.ingest(done(ROW_B))

      store.hydrate([
        ...settledTurn(TURN_A, ROW_A),
        ...settledTurn(TURN_B, ROW_B, 3),
      ])

      expect(
        store.messages.find((message) => message.id === TURN_A)?.creditsUsed,
      ).toBeCloseTo(1.274)
      expect(
        store.messages.find((message) => message.id === TURN_B)?.creditsUsed,
      ).toBeUndefined()
    })

    it('keeps the served charge across a new chat', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.startTurn(ROW_A)
      store.ingest(doneWithCharge(ROW_A, 6038))

      store.reset()
      expect(store.messages).toEqual([])
      store.setThreadId('th')
      store.hydrate(settledTurn(TURN_A, ROW_A))

      expect(
        store.messages.find((message) => message.id === TURN_A)?.creditsUsed,
      ).toBeCloseTo(1.274)
    })
  })

  it('publishes a turn identity before its live status', () => {
    const store = useAgentConversationStore()
    const observations: [typeof store.status, TurnId | null][] = []
    watch(
      () => [store.status, store.activeTurnId] as const,
      ([status, turnId]) => observations.push([status, turnId]),
      { flush: 'sync' },
    )

    store.startTurn(T1)

    expect(observations.filter(([status]) => status !== 'idle')).toEqual([
      ['streaming', T1],
    ])
  })

  it('(M1) fires a deep watch on messages when a MID-turn delta event lands', async () => {
    const store = useAgentConversationStore()
    const spy = vi.fn()
    watch(() => store.messages, spy, { deep: true })

    store.startTurn(T1)
    await nextTick()
    spy.mockClear()

    store.ingest(delta('t1', 'streaming delta'))
    await nextTick()

    expect(spy).toHaveBeenCalled()
    expect(store.messages[0].parts.map((p) => p.type)).toEqual(['text'])
  })

  it('records a tab link on the live turn for the wire shape carrying a message id', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    store.startTurn(T1)

    store.ingest(activeTab('wf-1', 't1'))

    expect(tabLinkIds(store)).toEqual(['wf-1'])
  })

  it('records a tab link on the live turn when the optional message id is absent', () => {
    // message_id is optional on agent_active_tab alone, so the thread has to be
    // enough to place the link.
    const store = useAgentConversationStore()
    store.setThreadId('th')
    store.startTurn(T1)

    store.ingest(activeTab('wf-1'))

    expect(tabLinkIds(store)).toEqual(['wf-1'])
  })

  it('records a tab link on a stashed background thread, not on the displayed one', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    store.startTurn(T1)
    store.recordUser(T1, 'work in the background')
    store.stashActiveTurn()
    store.setThreadId('th-other')
    store.hydrate([])
    store.startTurn(T2)

    store.ingest(activeTab('wf-9', undefined, 'th'))

    expect(tabLinkIds(store)).toEqual([])
    store.setThreadId('th')
    store.hydrate([])
    store.resumeBackgroundTurn()
    expect(tabLinkIds(store)).toEqual(['wf-9'])
  })

  it('records a turn wait hint on a stashed background turn and restores it on return', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    store.startTurn(T1)
    store.recordUser(T1, 'work in the background')
    store.stashActiveTurn()
    store.setThreadId('th-other')
    store.hydrate([])
    store.startTurn(T2)

    store.ingest({
      type: 'agent_turn_status',
      data: {
        phase: 'wait',
        reason: 'turn_user_full',
        position: 0,
        wait_seconds: 0,
        limit: 4,
        thread_id: 'th',
        message_id: T1,
      },
    })

    const activeAssistant = store.entries.find(
      (entry) => entry.role === 'assistant',
    )
    expect(activeAssistant?.waitHint).toBeUndefined()

    store.setThreadId('th')
    store.hydrate([])
    store.resumeBackgroundTurn()
    const restoredAssistant = store.entries.find(
      (entry) => entry.role === 'assistant',
    )
    expect(restoredAssistant?.waitHint).toEqual({
      messageId: T1,
      reason: 'turn_user_full',
      position: 0,
      limit: 4,
      episode: 1,
    })
  })

  it('keeps waitHint.messageId stable when a resumed turn is re-keyed to the server turn_id', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    store.startTurn(T1)
    store.recordUser(T1, 'work in the background')
    store.ingest({
      type: 'agent_turn_status',
      data: {
        phase: 'wait',
        reason: 'turn_user_full',
        position: 0,
        wait_seconds: 0,
        limit: 4,
        thread_id: 'th',
        message_id: T1,
      },
    })
    store.stashActiveTurn()

    store.hydrate([
      historyRow(1, 'user', 'server-turn-1', 'work in the background', 'u1'),
      {
        ...historyRow(2, 'assistant', 'server-turn-1', '', T1),
        content: {},
        status: 'streaming',
      },
    ])
    store.resumeBackgroundTurn()

    const restoredAssistant = store.entries.find(
      (entry) => entry.role === 'assistant',
    )
    expect(restoredAssistant?.id).toBe('server-turn-1')
    expect(restoredAssistant?.waitHint?.messageId).toBe(T1)
  })

  it('advances waitHint.episode across hydrate after real work while keeping the same episode across hydrate mid-wait', () => {
    const store = useAgentConversationStore()
    const snapshot = () => [
      historyRow(1, 'user', 'server-turn-1', 'Wait then work', 'u1'),
      {
        ...historyRow(2, 'assistant', 'server-turn-1', '', T1),
        content: {},
        status: 'streaming' as const,
      },
    ]
    const waitFrame = () => ({
      type: 'agent_turn_status' as const,
      data: {
        phase: 'wait' as const,
        reason: 'turn_user_full',
        position: 0,
        wait_seconds: 0,
        limit: 4,
        thread_id: 'th',
        message_id: T1,
      },
    })
    const activeWaitEpisode = () => {
      const assistant = store.entries.find(
        (entry) => entry.role === 'assistant',
      )
      return assistant?.role === 'assistant'
        ? assistant.waitHint?.episode
        : undefined
    }

    store.setThreadId('th')
    store.startTurn(T1)
    store.recordUser(T1, 'Wait then work')
    store.ingest(waitFrame())
    expect(activeWaitEpisode()).toBe(1)

    store.hydrate(snapshot())
    store.ingest(waitFrame())
    expect(activeWaitEpisode()).toBe(1)

    store.ingest(thinking(T1, 'Inspecting graph'))
    expect(activeWaitEpisode()).toBeUndefined()

    store.hydrate(snapshot())
    store.ingest(waitFrame())
    expect(activeWaitEpisode()).toBe(2)

    store.ingest(thinking(T1, 'Second round of work'))
    store.hydrate(snapshot())
    store.ingest(waitFrame())
    expect(activeWaitEpisode()).toBe(3)
  })

  it('advances waitHint.episode when work then a new wait arrives after mid-wait hydrate without a wait replay', () => {
    const store = useAgentConversationStore()
    const snapshot = () => [
      historyRow(1, 'user', 'server-turn-1', 'Hydrate mid-wait', 'u1'),
      {
        ...historyRow(2, 'assistant', 'server-turn-1', '', T1),
        content: {},
        status: 'streaming' as const,
      },
    ]
    const waitFrame = () => ({
      type: 'agent_turn_status' as const,
      data: {
        phase: 'wait' as const,
        reason: 'turn_user_full',
        position: 0,
        wait_seconds: 0,
        limit: 4,
        thread_id: 'th',
        message_id: T1,
      },
    })
    const activeWaitEpisode = () => {
      const assistant = store.entries.find(
        (entry) => entry.role === 'assistant',
      )
      return assistant?.role === 'assistant'
        ? assistant.waitHint?.episode
        : undefined
    }

    store.setThreadId('th')
    store.startTurn(T1)
    store.recordUser(T1, 'Hydrate mid-wait')
    store.ingest(waitFrame())
    expect(activeWaitEpisode()).toBe(1)

    store.hydrate(snapshot())
    store.ingest(thinking(T1, 'Work starts after mid-wait hydrate'))
    store.ingest(waitFrame())
    expect(activeWaitEpisode()).toBe(2)

    store.abortActiveTurn()
    store.hydrate(snapshot())
    store.ingest(waitFrame())
    expect(activeWaitEpisode()).toBe(2)

    store.abortActiveTurn()
    store.hydrate(snapshot())
    store.ingest(thinking(T1, 'Work starts after panel close and reopen'))
    store.ingest(waitFrame())
    expect(activeWaitEpisode()).toBe(3)
  })

  it('clears wait episode progress for active and stashed turns when dropTurnsForThread drops their thread', () => {
    const store = useAgentConversationStore()
    const snapshot = (turnId: TurnId, serverTurnId: string) => [
      historyRow(1, 'user', serverTurnId, 'Dropped thread turn', 'u1'),
      {
        ...historyRow(2, 'assistant', serverTurnId, '', turnId),
        content: {},
        status: 'streaming' as const,
      },
    ]
    const waitFrame = (turnId: TurnId) => ({
      type: 'agent_turn_status' as const,
      data: {
        phase: 'wait' as const,
        reason: 'turn_user_full',
        position: 0,
        wait_seconds: 0,
        limit: 4,
        thread_id: 'th',
        message_id: turnId,
      },
    })
    const activeWaitEpisode = () => {
      const assistant = store.entries.find(
        (entry) => entry.role === 'assistant',
      )
      return assistant?.role === 'assistant'
        ? assistant.waitHint?.episode
        : undefined
    }

    store.setThreadId('th')
    store.startTurn(T2)
    store.recordUser(T2, 'Background turn on dropped thread')
    store.ingest(waitFrame(T2))
    store.ingest(thinking(T2, 'Background work before hydrate'))
    store.hydrate(snapshot(T2, 'server-turn-bg'))
    store.stashActiveTurn()

    store.startTurn(T1)
    store.recordUser(T1, 'Active turn on dropped thread')
    store.ingest(waitFrame(T1))
    store.ingest(thinking(T1, 'Active work before drop'))

    store.dropTurnsForThread('th')

    store.hydrate(snapshot(T1, 'server-turn-active'))
    store.ingest(waitFrame(T1))
    expect(activeWaitEpisode()).toBe(1)

    store.hydrate(snapshot(T2, 'server-turn-bg'))
    store.ingest(waitFrame(T2))
    expect(activeWaitEpisode()).toBe(1)
  })

  it('places no tab link when two live stashes on the thread could have sent it', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    store.startTurn(T1)
    store.ingest(delta('t1', 'older'))
    store.stashActiveTurn()
    store.startTurn(T2)
    store.ingest(delta('t2', 'newer'))
    store.stashActiveTurn()
    store.setThreadId('th-other')
    store.hydrate([])

    store.ingest(activeTab('wf-9', undefined, 'th'))

    store.ingest(delta('t2', ' and more'))
    store.setThreadId('th')
    store.hydrate([])
    store.resumeBackgroundTurn()
    store.ingest(done('t2'))
    store.resumeBackgroundTurn()
    store.ingest(done('t1'))
    expect(tabLinkIds(store)).toEqual([])
    expect(messageTexts(store, T2)).toEqual(['newer and more'])
  })

  it('(M2) isStreaming is false after abortActiveTurn() with no done', () => {
    const store = useAgentConversationStore()
    store.startTurn(T1)
    store.ingest(delta('t1', 'half a th'))
    expect(store.isStreaming).toBe(true)

    store.abortActiveTurn()

    expect(store.isStreaming).toBe(false)
    expect(store.messages[0].streaming).toBe(false)
    expect(store.messages).toHaveLength(1)
    store.abortActiveTurn()
    expect(store.messages).toHaveLength(1)
  })

  it('settles the turn on done and reports idle', () => {
    const store = useAgentConversationStore()
    store.startTurn(T1)
    store.ingest(delta('t1', 'answer'))
    store.ingest(done('t1'))

    expect(store.isStreaming).toBe(false)
    expect(store.status).toBe('idle')
    expect(store.activeTurnId).toBeNull()
  })

  it('reports thinking vs streaming status', () => {
    const store = useAgentConversationStore()
    store.startTurn(T1)
    store.ingest(thinking('t1', 'planning'))
    expect(store.status).toBe('thinking')
    store.ingest(delta('t1', 'go'))
    expect(store.status).toBe('streaming')
  })

  it('drops events for a foreign message_id (store owns turn filtering)', () => {
    const store = useAgentConversationStore()
    store.startTurn(T1)
    store.ingest(delta('t1', 'keep'))

    store.ingest(delta('t2', 'DROP ME'))

    const parts = store.messages[0].parts
    expect(parts).toHaveLength(1)
    expect(parts[0]).toMatchObject({ type: 'text', text: 'keep' })
  })

  it('starting a new turn aborts a prior in-flight turn', () => {
    const store = useAgentConversationStore()
    store.startTurn(T1)
    store.ingest(delta('t1', 'unfinished'))

    store.startTurn(T2)

    expect(store.messages).toHaveLength(2)
    expect(store.messages[0].streaming).toBe(false)
    expect(store.messages[1].streaming).toBe(true)
    expect(store.activeTurnId).toBe(T2)
  })

  it('ignores ingest with no active turn', () => {
    const store = useAgentConversationStore()
    store.ingest(delta('t1', 'orphan'))
    expect(store.messages).toHaveLength(0)
  })

  it('folds a tool_call into the active turn', () => {
    const store = useAgentConversationStore()
    store.startTurn(T1)
    store.ingest(toolCall('t1', 'add_node', 'success'))
    expect(
      store.messages[0].parts.find((part) => part.type === 'tool'),
    ).toMatchObject({
      type: 'tool',
      name: 'add_node',
      ok: true,
    })
  })

  it('settles an unresolved tool call before the next turn starts', () => {
    const store = useAgentConversationStore()
    store.startTurn(T1)
    store.ingest(toolCall('t1', 'run', 'running'))
    store.ingest(done('t1'))

    store.startTurn(T2)

    const tool = store.messages[0].parts.find((part) => part.type === 'tool')
    expect(tool).toMatchObject({ state: 'done' })
    expect(tool?.ok).toBeUndefined()
    expect(store.activeTurnId).toBe(T2)
  })

  // PM-1575 regression: a tool call held back pending canvas catch-up must
  // still receive notifyCanvasCaughtUp() after its turn settles.
  // agent_message_done drops the active-turn transport out of the `transport`
  // slot (clearActive()) the instant it lands, which used to leave the held
  // part with no reachable transport for notifyCanvasCaughtUp() to forward
  // to -- stranding it until its own STALE_AFTER_MS fallback fired, tens of
  // seconds later than the canvas actually caught up.
  it('still settles a canvas-sync-pending tool call after its turn has settled', () => {
    const store = useAgentConversationStore()
    const workflowId = 'f2b4c6d8-1a3e-4b5c-9d7e-0f1a2b3c4d5e'
    const laterWorkflowId = '8c6d5e4f-3a2b-4c1d-9e8f-7a6b5c4d3e2f'
    store.setCanvasSyncGate(() => 'awaiting')
    store.startTurn(T1)
    store.ingest(
      toolCall('t1', 'add_node', 'success', {
        workflow_id: workflowId,
        op_ids: ['op-add'],
      }),
    )
    store.ingest(activeTab(laterWorkflowId, 't1'))
    store.ingest(done('t1'))

    // The turn is settled (message.streaming is false), but the tool part
    // itself is held at 'streaming' -- the spinner -- pending canvas catch-up.
    expect(store.messages[0].streaming).toBe(false)
    expect(store.messages[0].parts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'tool', state: 'streaming' }),
      ]),
    )

    store.notifyCanvasCaughtUp(
      liveCanvasEvidence(workflowId.toUpperCase(), ['op-add']),
    )

    expect(store.messages[0].parts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'tool', state: 'done' }),
      ]),
    )
  })

  // PM-1575 regression (finding #1/#9, high): the normal ordering on a
  // healthy doc host is the matching doc_update applying WHILE the tool is
  // still running, with the success frame landing after -- so by the time
  // the terminal frame arrives there is nothing left to wait on. Threads the
  // outcome-count getter end to end (store -> transport), unlike the
  // transport-level unit test for the same finding.
  it('settles a held tool call immediately when the canvas catches up while it is still running', () => {
    const store = useAgentConversationStore()
    let outcomeCount = 0
    store.setCanvasSyncGate(
      () => 'awaiting',
      () => outcomeCount,
    )
    store.startTurn(T1)

    store.ingest(toolCall('t1', 'add_node', 'running'))
    outcomeCount += 1
    store.ingest(toolCall('t1', 'add_node', 'success'))

    expect(
      store.messages[0].parts.find((part) => part.type === 'tool'),
    ).toMatchObject({
      type: 'tool',
      state: 'done',
    })
  })

  it.for([
    {
      mismatch: 'workflow',
      evidence: liveCanvasEvidence('different-workflow', ['op-add']),
    },
    {
      mismatch: 'operation',
      evidence: liveCanvasEvidence('workflow', ['different-op']),
    },
  ])(
    'keeps a held tool call waiting when the $mismatch does not match',
    ({ evidence }) => {
      const store = useAgentConversationStore()
      store.setCanvasSyncGate(() => 'awaiting')
      store.startTurn(T1)
      store.ingest(
        toolCall('t1', 'add_node', 'success', {
          workflow_id: 'workflow',
          op_ids: ['op-add'],
        }),
      )

      store.notifyCanvasCaughtUp(evidence)

      expect(
        store.messages[0].parts.find((part) => part.type === 'tool'),
      ).toMatchObject({ state: 'streaming' })
    },
  )

  it('keeps the newest inactive retirement when live asks fill the history', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th-A')
    store.hydrate(parkedApprovalTranscript('th-A'))
    const liveTurnId = store.activeTurnId
    assert(liveTurnId !== null)
    for (let index = 0; index < 129; index++) {
      store.retireAsk(
        `live-ask-${index}`,
        { status: 'retired' },
        'th-A',
        true,
        liveTurnId,
      )
    }

    store.retireAsk('latest-inactive', { status: 'retired' }, 'th-A')

    expect(store.isAskRetired('latest-inactive', 'th-A')).toBe(true)

    for (let index = 0; index < 128; index++)
      store.retireAsk(`inactive-ask-${index}`, { status: 'retired' }, 'th-A')

    expect(store.isAskRetired('latest-inactive', 'th-A')).toBe(false)
    expect(store.isAskRetired('inactive-ask-127', 'th-A')).toBe(true)
    expect(store.isAskRetired('live-ask-0', 'th-A')).toBe(true)
  })

  it.for([{ scope: 'selected' }, { scope: 'background' }])(
    'keeps an earlier row retirement while its logical turn is live in the $scope thread',
    ({ scope }) => {
      const store = useAgentConversationStore()
      const [row] = parkedApprovalTranscript('th-A').filter(
        (message) => message.role === 'assistant',
      )
      store.setThreadId('th-A')
      if (scope === 'background') {
        store.startTurn(toTurnId('latest-row'))
        store.stashActiveTurn()
      }
      store.hydrate([
        { ...row, id: 'earlier-row' },
        { ...row, id: 'latest-row', seq: row.seq + 1, pending_ask: undefined },
      ])
      store.retireAsk(
        'earlier-ask',
        { status: 'retired' },
        'th-A',
        true,
        toTurnId('earlier-row'),
      )

      if (scope === 'background') {
        store.setThreadId('th-B')
        store.hydrate([])
      }

      for (let index = 0; index < 128; index++)
        store.retireAsk(`inactive-ask-${index}`, { status: 'retired' }, 'th-A')

      expect(store.isAskRetired('earlier-ask', 'th-A')).toBe(true)
    },
  )

  it('keeps the retirement timer when answer reporting is awaiting a frame', () => {
    vi.useFakeTimers()
    try {
      const store = useAgentConversationStore()
      store.setThreadId('th-A')
      store.hydrate(parkedApprovalTranscript('th-A'))
      store.recordAskAnswer('turn-1:call-1', { selected: ['run'] }, 'th-A')
      store.commitAsk('turn-1:call-1', 'th-A', { status: 'retired' })
      const onExpired = vi.fn()
      store.markAskAwaitingResolution('turn-1:call-1', 'accepted', onExpired)

      vi.advanceTimersByTime(60_000)

      expect(store.asksAwaitingResolution()).toEqual([])
      expect(store.isAskRetired('turn-1:call-1', 'th-A')).toBe(true)
      expect(onExpired).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })

  it.for(['visible', 'background'])(
    'does not recreate a deleted %s thread’s approval when a commit expires',
    (location) => {
      vi.useFakeTimers()
      try {
        const store = useAgentConversationStore()
        const askId = 'turn-1:call-1'
        store.setThreadId('th-A')
        store.hydrate(parkedApprovalTranscript('th-A'))
        store.commitAsk(askId, 'th-A', { status: 'retired' })
        expect(store.hasPendingAskCommit(askId)).toBe(true)

        if (location === 'visible') store.reset({ discardCurrentThread: true })
        else {
          store.stashActiveTurn()
          store.setThreadId('th-B')
          store.dropTurnsForThread('th-A')
        }
        vi.advanceTimersByTime(60_000)

        expect(store.hasPendingAskCommit(askId)).toBe(false)
        expect(store.isAskRetired(askId, 'th-A')).toBe(false)
      } finally {
        vi.useRealTimers()
      }
    },
  )

  it('keeps an unresolved answer marker when its retired session cannot report', () => {
    vi.useFakeTimers()
    try {
      const store = useAgentConversationStore()
      store.setThreadId('th-A')
      store.hydrate(parkedApprovalTranscript('th-A'))
      store.recordAskAnswer('turn-1:call-1', { selected: ['run'] }, 'th-A')
      store.markAskAwaitingResolution('turn-1:call-1', 'accepted', () => false)

      vi.advanceTimersByTime(60_000)

      expect(store.asksAwaitingResolution()).toEqual([
        { askId: 'turn-1:call-1', kind: 'accepted', owner: 'th-A' },
      ])
    } finally {
      vi.useRealTimers()
    }
  })

  it('cancels the report watchdog when an authoritative frame clears the marker', () => {
    vi.useFakeTimers()
    try {
      const store = useAgentConversationStore()
      store.setThreadId('th-A')
      store.recordAskAnswer('ask-1', { selected: ['run'] }, 'th-A')
      const onExpired = vi.fn()
      store.markAskAwaitingResolution('ask-1', 'accepted', onExpired)

      store.clearAskAwaitingResolution('ask-1')
      vi.advanceTimersByTime(60_000)

      expect(onExpired).not.toHaveBeenCalled()
      expect(store.submittedAskAnswer('ask-1')).toEqual({ selected: ['run'] })
    } finally {
      vi.useRealTimers()
    }
  })

  it('bounds a retained conflict submission when no resolution frame follows', () => {
    vi.useFakeTimers()
    try {
      const store = useAgentConversationStore()
      store.setThreadId('th-A')
      store.recordAskAnswer('ask-1', { selected: ['run'] }, 'th-A')

      store.deferSubmittedAskCleanup('ask-1')
      vi.advanceTimersByTime(60_000)

      expect(store.submittedAskAnswer('ask-1')).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the original answer-report deadline when a successor rebinds it', () => {
    vi.useFakeTimers()
    try {
      const store = useAgentConversationStore()
      store.setThreadId('th-A')
      store.hydrate(parkedApprovalTranscript('th-A'))
      store.recordAskAnswer('turn-1:call-1', { selected: ['run'] }, 'th-A')
      const firstReporter = vi.fn(() => false)
      store.markAskAwaitingResolution(
        'turn-1:call-1',
        'accepted',
        firstReporter,
      )
      vi.advanceTimersByTime(10_000)

      const successorReporter = vi.fn()
      store.markAskAwaitingResolution(
        'turn-1:call-1',
        'accepted',
        successorReporter,
      )
      vi.advanceTimersByTime(5_000)

      expect(firstReporter).not.toHaveBeenCalled()
      expect(successorReporter).toHaveBeenCalledOnce()
      expect(store.asksAwaitingResolution()).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps an unresolved answer marker when retirement beats a stopped reporter', () => {
    vi.useFakeTimers()
    try {
      const store = useAgentConversationStore()
      store.setThreadId('th-A')
      store.hydrate(parkedApprovalTranscript('th-A'))
      store.recordAskAnswer('turn-1:call-1', { selected: ['run'] }, 'th-A')
      store.commitAsk('turn-1:call-1', 'th-A', { status: 'retired' })
      store.markAskAwaitingResolution('turn-1:call-1', 'accepted', () => false)

      vi.advanceTimersByTime(60_000)

      expect(store.asksAwaitingResolution()).toEqual([
        { askId: 'turn-1:call-1', kind: 'accepted', owner: 'th-A' },
      ])
      expect(store.isAskRetired('turn-1:call-1', 'th-A')).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  // PM-1575 regression (finding #3, medium): settleActiveTurn used to keep
  // only a single "settled but still holding" transport reachable. A second
  // turn settling within the same window while ALSO holding a part
  // overwrote that slot, stranding the first turn's held part until its own
  // STALE_AFTER_MS fallback.
  it('keeps an earlier settled turn reachable after a second turn also settles with a held part', () => {
    const store = useAgentConversationStore()
    const workflowId = 'f2b4c6d8-1a3e-4b5c-9d7e-0f1a2b3c4d5e'
    store.setCanvasSyncGate(() => 'awaiting')

    store.startTurn(T1)
    store.ingest(activeTab(workflowId, 't1'))
    store.ingest(toolCall('t1', 'add_node', 'success'))
    store.ingest(done('t1'))

    store.startTurn(T2)
    store.ingest(activeTab(workflowId, 't2'))
    store.ingest(toolCall('t2', 'add_node', 'success'))
    store.ingest(done('t2'))

    store.notifyCanvasCaughtUp()

    expect(
      store.messages[0].parts.find((part) => part.type === 'tool'),
    ).toMatchObject({
      type: 'tool',
      state: 'done',
    })
    expect(
      store.messages[1].parts.find((part) => part.type === 'tool'),
    ).toMatchObject({
      type: 'tool',
      state: 'done',
    })
  })

  // PM-1575 regression (finding #4, medium): abortActiveTurn() used to drop
  // the transport out of every reachable slot without flushing what it was
  // still holding, stranding the part at 'streaming' until its own 30s
  // fallback even though nothing will ever call notifyCanvasCaughtUp() for
  // a turn nobody is tracking anymore.
  it('flushes a held tool-call part immediately when its turn is aborted', () => {
    const store = useAgentConversationStore()
    const workflowId = 'f2b4c6d8-1a3e-4b5c-9d7e-0f1a2b3c4d5e'
    store.setCanvasSyncGate(() => 'awaiting')
    store.startTurn(T1)
    store.ingest(
      toolCall('t1', 'add_node', 'success', {
        workflow_id: workflowId,
        op_ids: ['op-add'],
      }),
    )
    expect(
      store.messages[0].parts.find((part) => part.type === 'tool'),
    ).toMatchObject({ state: 'streaming' })

    store.abortActiveTurn()

    expect(
      store.messages[0].parts.find((part) => part.type === 'tool'),
    ).toMatchObject({
      state: 'done',
      ok: true,
    })
  })

  // A multi-row turn names itself three ways: the acknowledgement row the
  // stash holds, the newest persisted row `pending` points at, and the
  // `turn_id` the transcript keys its message by. No pair of those is equal,
  // so the snapshot installs a live row of its own that the stash is about to
  // displace -- and a transport nothing can reach again leaves that row
  // streaming for good.
  it('settles a snapshot row the resumed stash displaces', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    store.startTurn(T1)
    store.ingest(delta('t1', 'partial'))
    store.stashActiveTurn()

    store.hydrate([
      historyRow(1, 'user', 'turn-a', 'go', 'u1'),
      historyRow(2, 'assistant', 'turn-a', 'partial', 't1'),
      {
        ...historyRow(3, 'assistant', 'turn-a', '', 't2'),
        status: 'streaming',
      },
    ])
    store.resumeBackgroundTurn()

    expect(store.activeTurnId).toBe('t1')
    expect(store.messages.filter((message) => message.streaming)).toHaveLength(
      1,
    )
    expect(store.messages[0].id).toBe('turn-a')
  })

  // Retiring the displaced row must not reach a turn this client started. A
  // send can take the active slot between the hydrate and the resume -- both
  // of `resumeBackgroundTurn`'s callers reach it across an await -- and that
  // turn is genuinely live, unlike the snapshot row the retirement is for.
  it('leaves a newer local turn alone when a stash resumes', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    store.startTurn(T1)
    store.ingest(delta('t1', 'partial'))
    store.stashActiveTurn()
    store.hydrate([
      historyRow(1, 'user', 'turn-a', 'go', 'u1'),
      {
        ...historyRow(2, 'assistant', 'turn-a', '', 't1'),
        content: {},
        status: 'streaming',
      },
    ])
    store.startTurn(T2)
    store.ingest(delta('t2', 'newer'))

    store.resumeBackgroundTurn()

    expect(store.activeTurnId).toBe('t2')
    store.ingest(delta('t2', ' and more'))
    store.ingest(done('t2'))
    const newer = store.messages.find((message) => message.id === 't2')
    expect(newer?.streaming).toBe(false)
    expect(
      newer?.parts.flatMap((part) => (part.type === 'text' ? [part.text] : [])),
    ).toEqual(['newer and more'])
  })

  it('keeps an older same-thread stash routable after stashing a newer turn', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    store.startTurn(T1)
    store.ingest(delta('t1', 'older'))
    store.stashActiveTurn()

    store.hydrate([
      historyRow(1, 'user', 'turn-a', 'go', 'u1'),
      {
        ...historyRow(2, 'assistant', 'turn-a', '', 't1'),
        content: {},
        status: 'streaming',
      },
    ])
    store.startTurn(T2)
    store.ingest(delta('t2', 'newer'))
    store.resumeBackgroundTurn()
    store.stashActiveTurn()

    store.ingest(delta('t1', ' and complete'))
    store.ingest(done('t1'))
    store.ingest(done('t2'))
    store.resumeBackgroundTurn()
    store.resumeBackgroundTurn()

    expect(store.messages.find((m) => m.id === 'turn-a')?.streaming).toBe(false)
    expect(messageTexts(store, 'turn-a' as TurnId)).toEqual([
      'older and complete',
    ])
    expect(store.messages.find((m) => m.id === 't2')?.streaming).toBe(false)
    expect(messageTexts(store, T2)).toEqual(['newer'])

    store.ingest(runApproval('t1', 'late-old-ask'))
    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        tags: expect.objectContaining({ reason: 'settled-turn' }),
      }),
    )
  })

  // A hydrate can only ever demote its thread's last row: one streaming row
  // per thread, every user row ships with its assistant sibling, and nothing
  // trails the live turn. So no single hydrate separates replacing that row
  // from appending -- a later send is what puts a row beneath it, and that
  // send is not routine. It needs a resume that skipped its hydrate and a
  // stash whose own `done` went unseen here, because the server answers 409
  // while the stash's row is still streaming. Resumed unsettled because the
  // index is read twice, to seat the message and again as the active slot,
  // and a settled stash returns before the second.
  it('restores an unsettled stash where the snapshot it replaces stood', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    store.startTurn(T1)
    store.recordUser(T1, 'go')
    store.ingest(delta('t1', 'older'))
    store.stashActiveTurn()

    store.hydrate([
      historyRow(1, 'user', 'turn-a', 'go', 'u1'),
      {
        ...historyRow(2, 'assistant', 'turn-a', '', 't1'),
        content: {},
        status: 'streaming',
      },
    ])
    store.startTurn(T2)
    store.recordUser(T2, 'second')
    store.ingest(delta('t2', 'newer'))
    store.ingest(done('t2'))

    store.resumeBackgroundTurn()

    expect(store.activeTurnId).toBe('t1')
    expect(store.activeMessageId).toBe('turn-a')
    expect(store.isStreaming).toBe(true)
    expect(store.entries.map((e) => `${e.role}:${e.id}`)).toEqual([
      'user:turn-a',
      'assistant:turn-a',
      'user:t2',
      'assistant:t2',
    ])
    expect(messageTexts(store, 'turn-a' as TurnId)).toEqual(['older'])
    expect(messageTexts(store, T2)).toEqual(['newer'])
  })

  // With no hydrated copy to replace, a resumed stash appends after the
  // existing transcript. Tested separately from two-stash ordering, which is
  // disputed, so asserting this one does not freeze that one.
  it('appends a resumed stash below the transcript it returns to', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    store.startTurn(T1)
    store.recordUser(T1, 'go')
    store.ingest(delta('t1', 'older'))
    store.stashActiveTurn()
    store.setThreadId('th-other')
    store.hydrate([])
    store.ingest(done('t1'))

    store.setThreadId('th')
    store.hydrate([
      historyRow(1, 'user', 'turn-a', 'earlier', 'u1'),
      historyRow(2, 'assistant', 'turn-a', 'reply', 'a1'),
    ])
    store.resumeBackgroundTurn()

    expect(store.messages.map((m) => m.id)).toEqual(['turn-a', 't1'])
  })

  // Sorted: a resume with no snapshot to replace appends, so these two come
  // back reversed, which predates this fix and reverses a distinct-prompt pair
  // the same way. Not this regression's contract, so it is not frozen here --
  // what is, is that both exchanges survive intact, which dropping the
  // immunity breaks by popping the newer as a duplicate of the older turn's
  // identical prompt.
  it('keeps an already restored turn when the next same-prompt stash resumes', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    store.startTurn(T1)
    store.recordUser(T1, 'same prompt')
    store.ingest(delta('t1', 'first'))
    store.stashActiveTurn()
    store.startTurn(T2)
    store.recordUser(T2, 'same prompt')
    store.ingest(delta('t2', 'second'))
    store.stashActiveTurn()

    store.ingest(done('t1'))
    store.ingest(done('t2'))
    store.setThreadId('th-other')
    store.hydrate([])
    store.setThreadId('th')
    store.hydrate([])
    store.resumeBackgroundTurn()
    store.resumeBackgroundTurn()

    expect(store.entries.map((e) => `${e.role}:${e.id}`).sort()).toEqual([
      'assistant:t1',
      'assistant:t2',
      'user:t1',
      'user:t2',
    ])
    expect(messageTexts(store, T1)).toEqual(['first'])
    expect(messageTexts(store, T2)).toEqual(['second'])
  })

  it('stashes a turn under the thread it started on, not the selection', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th-a')
    store.startTurn(T1)

    store.setThreadId('th-b')
    store.stashActiveTurn()

    store.setThreadId('th-a')
    store.hydrate([])
    store.resumeBackgroundTurn()

    expect(store.activeTurnId).toBe('t1')
  })

  it('keeps the text a stash received while its thread was off screen', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    store.startTurn(T1)
    store.ingest(delta('t1', 'older'))
    store.stashActiveTurn()
    store.setThreadId('th-other')
    store.hydrate([])

    store.ingest(delta('t1', ' and complete'))
    store.ingest(done('t1'))

    store.setThreadId('th')
    store.hydrate([])
    store.resumeBackgroundTurn()

    expect(messageTexts(store, T1)).toEqual(['older and complete'])
    expect(store.messages.find((m) => m.id === 't1')?.streaming).toBe(false)
  })

  // Provenance has to expire with the slot it describes. Here the snapshot row
  // really is installed -- its id matches neither the stash's nor the turn's --
  // and then settles, so the send that follows owns a slot no resume may
  // retire. Left set, the stale flag makes the resume abort a live local turn.
  it('forgets snapshot provenance once that turn settles', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    store.startTurn(T1)
    store.ingest(delta('t1', 'partial'))
    store.stashActiveTurn()

    store.hydrate([
      historyRow(1, 'user', 'turn-a', 'go', 'u1'),
      {
        ...historyRow(2, 'assistant', 'turn-a', '', 't3'),
        status: 'streaming',
      },
    ])
    expect(store.activeTurnId).toBe('t3')
    store.ingest(done('t3'))

    store.startTurn(T2)
    store.ingest(delta('t2', 'newer'))
    store.resumeBackgroundTurn()

    expect(store.activeTurnId).toBe('t2')
  })

  // PM-1575 regression (finding #4, medium): resumeBackgroundTurn()'s SECOND
  // early return -- reached when a settled background turn's message is
  // kept on screen but not reactivated as the live turn -- dropped the
  // transport the same way as the paths above, leaving a held part
  // reachable only via its own 30s STALE_AFTER_MS fallback instead of
  // settling the moment it is clear nothing will ever resume it.
  it('flushes a held tool-call part immediately when a settled background turn is resumed but not reactivated', () => {
    const store = useAgentConversationStore()
    const workflowId = 'f2b4c6d8-1a3e-4b5c-9d7e-0f1a2b3c4d5e'
    store.setCanvasSyncGate(() => 'awaiting')
    store.setThreadId('th')
    store.startTurn(T1)
    store.ingest(activeTab(workflowId, 't1'))
    store.ingest(toolCall('t1', 'add_node', 'success'))
    store.stashActiveTurn()
    store.ingest(done('t1'))
    expect(
      store.messages[0].parts.find((part) => part.type === 'tool'),
    ).toMatchObject({ state: 'streaming' })

    store.resumeBackgroundTurn()

    expect(
      store.messages[0].parts.find((part) => part.type === 'tool'),
    ).toMatchObject({ state: 'done' })
  })

  // PM-1575 regression (finding #5, medium): nothing canceled a held tool
  // call's 30s timer when hydrate() discarded its transport. The orphaned
  // timer could fire after hydrate() replaced the transcript with
  // authoritative server content under the SAME turn id, overwriting it
  // with the disposed transport's own stale snapshot.
  it('does not let an orphaned canvas-sync timer overwrite hydrated content under the same turn id', () => {
    const store = useAgentConversationStore()
    store.setCanvasSyncGate(() => 'awaiting')
    store.startTurn(T1)
    store.ingest(toolCall('t1', 'add_node', 'success'))
    store.ingest(done('t1'))

    store.hydrate([
      historyRow(1, 'user', 't1', 'go'),
      historyRow(2, 'assistant', 't1', 'authoritative reply', 't1'),
    ])

    vi.advanceTimersByTime(30_000)

    expect(partTexts(store)).toEqual(['authoritative reply'])
  })

  it('does not let a retired unresolved tool overwrite hydrated content', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    store.startTurn(T1)
    store.recordUser(T1, 'go')
    store.ingest(toolCall('t1', 'run', 'running'))
    store.stashActiveTurn()
    store.ingest(done('t1'))

    store.hydrate([
      historyRow(1, 'user', 't1', 'go'),
      historyRow(2, 'assistant', 't1', 'authoritative reply', 't1'),
    ])
    store.resumeBackgroundTurn()

    expect(partTexts(store)).toEqual(['authoritative reply'])
  })

  // PM-1575 regression (finding #7, medium): canvasSyncGate used to be
  // captured BY VALUE at transport-creation time, so a later
  // setCanvasSyncGate() call (e.g. AgentPanelRoot.vue re-registering after a
  // remount) never reached a transport created before it.
  it('routes a later setCanvasSyncGate() call to a transport created before it', () => {
    const store = useAgentConversationStore()
    const workflowId = 'f2b4c6d8-1a3e-4b5c-9d7e-0f1a2b3c4d5e'
    store.setCanvasSyncGate(() => 'none')
    store.startTurn(T1)

    store.setCanvasSyncGate(() => 'awaiting')
    store.ingest(activeTab(workflowId, 't1'))
    store.ingest(toolCall('t1', 'add_node', 'success'))

    expect(
      store.messages[0].parts.find((part) => part.type === 'tool'),
    ).toMatchObject({ state: 'streaming' })
  })

  it('restores a pending run approval as the live turn and continues after it resolves', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    store.hydrate([
      historyRow(1, 'user', 'turn-1', 'Run it', 'user-message-1'),
      zAgentMessages.parse([
        {
          id: 'assistant-message-1',
          thread_id: 'th',
          seq: 2,
          role: 'assistant',
          status: 'streaming',
          turn_id: 'turn-1',
          pending_ask: {
            message_id: 'assistant-message-1',
            ask_id: 'turn-1:call-1',
            kind: 'run_approval',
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
        },
      ])[0],
    ])

    expect(store.activeTurnId).toBe('assistant-message-1')
    expect(store.isStreaming).toBe(true)
    expect(store.messages[0].parts).toContainEqual({
      type: 'runApproval',
      askId: 'turn-1:call-1',
      workflowId: 'workflow-1',
      workflowName: 'Portrait workflow',
    })

    store.ingest(askResolved('assistant-message-1', 'turn-1:call-1'))
    store.ingest(delta('assistant-message-1', 'Running now.'))

    expect(
      store.messages[0].parts.some((part) => part.type === 'runApproval'),
    ).toBe(false)
    expect(partTexts(store)).toContain('Running now.')
    expect(store.isStreaming).toBe(true)

    store.ingest(done('assistant-message-1'))
    expect(store.isStreaming).toBe(false)
  })

  it('awaits run approval only for a card on the active turn', () => {
    const store = useAgentConversationStore()
    store.startTurn(T1)
    store.ingest(runApproval('t1', 'older-ask'))
    expect(store.awaitsRunApproval).toBe(true)

    store.startTurn(T2)
    store.ingest(delta('t2', 'working'))

    expect(store.awaitsRunApproval).toBe(false)
  })

  it('stops awaiting run approval while the card answer is in flight', () => {
    const store = useAgentConversationStore()
    store.startTurn(T1)
    store.ingest(runApproval('t1', 'ask-1'))
    expect(store.awaitsRunApproval).toBe(true)

    store.setAskAnswering('ask-1', true)
    expect(store.awaitsRunApproval).toBe(false)

    store.setAskAnswering('ask-1', false)
    expect(store.awaitsRunApproval).toBe(true)
  })

  describe('ask_user', () => {
    const pendingAskUser = {
      message_id: 'assistant-message-1',
      ask_id: 'turn-1:call-1',
      kind: 'ask_user',
      prompt: 'Which style?',
      options: [
        { id: 'oil', label: 'Oil' },
        { id: 'ink', label: 'Ink' },
      ],
      min_selections: 1,
      max_selections: 1,
      allow_other: true,
    }
    const askUserTranscript = (): AgentMessages => [
      historyRow(1, 'user', 'turn-1', 'Paint it', 'user-message-1'),
      zAgentMessages.parse([
        {
          id: 'assistant-message-1',
          thread_id: 'th',
          seq: 2,
          role: 'assistant',
          status: 'streaming',
          turn_id: 'turn-1',
          pending_ask: pendingAskUser,
        },
      ])[0],
    ]
    const askUserCards = (
      store: ReturnType<typeof useAgentConversationStore>,
    ) =>
      store.messages.flatMap((message) =>
        message.parts.filter((part) => part.type === 'askUser'),
      )

    it('restores a pending question as the live turn', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.hydrate(askUserTranscript())

      expect(store.activeTurnId).toBe('assistant-message-1')
      expect(store.isStreaming).toBe(true)
      expect(askUserCards(store)).toEqual([
        expect.objectContaining({ askId: 'turn-1:call-1' }),
      ])
    })

    it('keeps one card when a restored question is delivered again', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.hydrate(askUserTranscript())

      store.ingest(
        chat({
          type: 'agent_ask',
          data: { ...pendingAskUser, thread_id: 'th' },
        }),
      )

      expect(askUserCards(store)).toHaveLength(1)
    })

    it('keeps the turn live after a restored question resolves', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.hydrate(askUserTranscript())

      store.ingest(
        chat({
          type: 'agent_ask_resolved',
          data: {
            message_id: 'assistant-message-1',
            thread_id: 'th',
            ask_id: 'turn-1:call-1',
            status: 'answered',
            selected: ['ink'],
          },
        }),
      )

      expect(askUserCards(store)).toEqual([
        expect.objectContaining({
          resolution: { status: 'answered', selected: ['ink'] },
        }),
      ])
      expect(store.isStreaming).toBe(true)
    })

    it.for(['run_approval', 'something_new'])(
      'does not put a %s ask back when it is replayed after it resolved',
      (kind) => {
        const store = useAgentConversationStore()
        store.setThreadId('th')
        const ask = {
          ...pendingAskUser,
          ask_id: 'turn-1:call-2',
          kind,
          thread_id: 'th',
        }
        store.hydrate(askUserTranscript())
        store.ingest(chat({ type: 'agent_ask', data: ask }))
        store.retireAsk('turn-1:call-2', { status: 'retired' }, 'th')

        store.ingest(chat({ type: 'agent_ask', data: ask }))

        expect(
          store.messages.flatMap((message) => message.parts.map(askIdOf)),
        ).not.toContain('turn-1:call-2')
      },
    )

    it('keeps the server answer through a later commit and refetch', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.hydrate(askUserTranscript())
      store.recordAskAnswer('turn-1:call-1', { selected: ['oil'] })
      store.retireAsk(
        'turn-1:call-1',
        { status: 'answered', selected: ['ink'] },
        'th',
      )

      store.commitAsk('turn-1:call-1', 'th', {
        status: 'answered',
        selected: [],
      })
      store.hydrate(askUserTranscript())

      expect(askUserCards(store)).toEqual([
        expect.objectContaining({
          resolution: { status: 'answered', selected: ['ink'] },
        }),
      ])
    })

    it('keeps the newest approval visible while its answer is in flight', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.hydrate(askUserTranscript())
      store.recordAskAnswer('turn-1:call-1', { selected: ['oil'] }, 'th')

      store.hydrate(askUserTranscript())

      expect(askUserCards(store)).toHaveLength(1)
    })

    it('clears a hydrated turn answer when its assistant row settles', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.hydrate(askUserTranscript())
      store.recordAskAnswer('turn-1:call-1', { selected: ['oil'] }, 'th')

      store.settleTurn(
        { threadId: 'th', messageId: 'assistant-message-1' as TurnId },
        undefined,
      )

      expect(store.submittedAskAnswer('turn-1:call-1')).toBeUndefined()
    })

    it('keeps a deferred conflict answer until its bounded cleanup expires', () => {
      vi.useFakeTimers()
      try {
        const store = useAgentConversationStore()
        store.setThreadId('th')
        store.hydrate(askUserTranscript())
        store.recordAskAnswer('turn-1:call-1', { selected: ['oil'] }, 'th')
        store.deferSubmittedAskCleanup('turn-1:call-1')

        store.settleTurn(
          { threadId: 'th', messageId: 'assistant-message-1' as TurnId },
          undefined,
        )

        expect(store.submittedAskAnswer('turn-1:call-1')).toEqual({
          selected: ['oil'],
        })
        vi.advanceTimersByTime(60_000)
        expect(store.submittedAskAnswer('turn-1:call-1')).toBeUndefined()
      } finally {
        vi.useRealTimers()
      }
    })

    it('does not let deferred cleanup delete a replacement answer', () => {
      vi.useFakeTimers()
      try {
        const store = useAgentConversationStore()
        store.setThreadId('th')
        store.hydrate(askUserTranscript())
        store.recordAskAnswer('turn-1:call-1', { selected: ['oil'] }, 'th')
        store.deferSubmittedAskCleanup('turn-1:call-1')

        store.recordAskAnswer('turn-1:call-1', { selected: ['photo'] }, 'th')
        vi.advanceTimersByTime(60_000)

        expect(store.submittedAskAnswer('turn-1:call-1')).toEqual({
          selected: ['photo'],
        })
      } finally {
        vi.useRealTimers()
      }
    })

    it('rebuilds a retired delete approval read-only from a transcript that still lists it', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      const deleteTranscript = (): AgentMessages => [
        historyRow(1, 'user', 'turn-1', 'Tidy up', 'user-message-1'),
        zAgentMessages.parse([
          {
            id: 'assistant-message-1',
            thread_id: 'th',
            seq: 2,
            role: 'assistant',
            status: 'streaming',
            turn_id: 'turn-1',
            pending_ask: {
              ...pendingAskUser,
              kind: 'delete_approval',
              options: [
                { id: 'delete', label: 'Delete' },
                { id: 'keep', label: 'Keep' },
              ],
              allow_other: false,
              context: { action: 'delete_nodes', nodes: [{ id: '12' }] },
            },
          },
        ])[0],
      ]
      store.hydrate(deleteTranscript())
      store.retireAsk('turn-1:call-1', { status: 'retired' }, 'th', false)
      store.confirmAskPending('turn-1:call-1', 'th')
      expect(
        store.messages.flatMap((message) =>
          message.parts.filter((part) => part.type === 'deleteApproval'),
        ),
      ).toEqual([
        expect.not.objectContaining({ resolution: expect.anything() }),
      ])
      store.retireAsk(
        'turn-1:call-1',
        { status: 'answered', selected: ['keep'] },
        'th',
      )

      store.hydrate(deleteTranscript())

      expect(
        store.messages.flatMap((message) =>
          message.parts.filter((part) => part.type === 'deleteApproval'),
        ),
      ).toEqual([
        expect.objectContaining({
          askId: 'turn-1:call-1',
          resolution: { status: 'answered', selected: ['keep'] },
        }),
      ])
    })

    it('rebuilds a retired question read-only from a transcript that still lists it', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.hydrate(askUserTranscript())
      store.retireAsk('turn-1:call-1', {
        status: 'answered',
        selected: [],
        otherText: 'watercolor',
      })

      store.hydrate(askUserTranscript())

      expect(askUserCards(store)).toEqual([
        expect.objectContaining({
          askId: 'turn-1:call-1',
          resolution: {
            status: 'answered',
            selected: [],
            otherText: 'watercolor',
          },
        }),
      ])
      expect(store.activeTurnId).toBe('assistant-message-1')
    })

    it('keeps a background question answered and its tab working after a stale refetch', () => {
      const workflow = fromPartial<LoadedComfyWorkflow>({
        path: 'workflows/a.json',
        instanceId: 'workflow-a',
      })
      useWorkflowStore().attachWorkflow(workflow, 0)
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.setTurnTabResolver(() => ({
        status: 'known',
        workflowInstanceId: workflow.instanceId,
      }))
      store.hydrate(askUserTranscript())
      store.stashActiveTurn()
      store.setThreadId('th-other')
      store.hydrate([])
      store.retireAsk(
        'turn-1:call-1',
        { status: 'answered', selected: [], otherText: 'watercolor' },
        'th',
      )
      expect(store.turnTabs).toEqual([
        { path: 'workflows/a.json', awaitingApproval: false },
      ])

      store.setThreadId('th')
      store.hydrate(askUserTranscript())
      store.resumeBackgroundTurn()
      store.ingest(
        chat({
          type: 'agent_ask',
          data: { ...pendingAskUser, thread_id: 'th' },
        }),
      )

      expect(store.messages).toHaveLength(1)
      expect(askUserCards(store)).toEqual([
        expect.objectContaining({
          askId: 'turn-1:call-1',
          resolution: {
            status: 'answered',
            selected: [],
            otherText: 'watercolor',
          },
        }),
      ])
      expect(store.activeTurnId).toBe('assistant-message-1')
      expect(store.isStreaming).toBe(true)
      expect(store.turnTabs).toEqual([
        { path: 'workflows/a.json', awaitingApproval: false },
      ])

      store.ingest(done('assistant-message-1'))

      expect(store.isStreaming).toBe(false)
      expect(store.turnTabs).toEqual([])
    })
  })

  // PM-1658. The server reports an ask as pending until its answer is
  // committed AND broadcast, so a transcript fetched around an answer -- which
  // every panel mount does -- still names it. Rebuilding that card would put it
  // back ENABLED, and the server answers the second, contradictory click by
  // replaying the FIRST selection.
  it('does not rebuild a retired card from a transcript that still lists it', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    const parkedTranscript = [
      historyRow(1, 'user', 'turn-1', 'Run it', 'user-message-1'),
      zAgentMessages.parse([
        {
          id: 'assistant-message-1',
          thread_id: 'th',
          seq: 2,
          role: 'assistant',
          status: 'streaming',
          turn_id: 'turn-1',
          pending_ask: {
            message_id: 'assistant-message-1',
            ask_id: 'turn-1:call-1',
            kind: 'run_approval',
            context: { workflow_id: 'workflow-1' },
            prompt: 'Run workflow?',
            options: [
              { id: 'run', label: 'Run' },
              { id: 'cancel', label: 'Cancel' },
            ],
            min_selections: 1,
            max_selections: 1,
            allow_other: false,
          },
        },
      ])[0],
    ]
    store.hydrate(parkedTranscript)
    store.retireAsk('turn-1:call-1', { status: 'retired' })

    store.hydrate(parkedTranscript)
    store.hydrate(parkedTranscript)

    expect(
      store.messages.some((message) =>
        message.parts.some(
          (part) => (part as { type: string }).type === 'runApproval',
        ),
      ),
    ).toBe(false)
    // The TURN is still adopted, though: answering the card is what lets it
    // resume, so it is live and must keep routing. Dropping it here would
    // strand the row mid-flight with every later frame discarded.
    expect(store.activeTurnId).toBe('assistant-message-1')
    store.ingest(delta('assistant-message-1', 'Running it now.'))
    expect(partTexts(store)).toContain('Running it now.')
  })

  // PM-1658, raised in review on #18801. An answer settles on the thread it
  // was given on, which is not necessarily the one on screen by the time it
  // settles: the user can switch away while the POST is still out, or before
  // the resolution grace expires. Keying the cleanup to whatever thread is
  // current would then edit the wrong thread and leave the answering one's
  // stashed card untouched — and resumeBackgroundTurn would hand it back,
  // enabled, for a second answer the server discards.
  it.for([
    ['before the response lands', 'response'],
    ['before the resolution grace expires', 'watchdog'],
  ] as const)(
    'retires a card on its own thread when the user switches away %s',
    ([, timing]) => {
      vi.useFakeTimers()
      try {
        const store = useAgentConversationStore()
        store.setThreadId('th-A')
        store.hydrate(parkedApprovalTranscript('th-A'))
        expect(store.activeTurnId).toBe('assistant-message-1')

        if (timing === 'watchdog')
          store.commitAsk('turn-1:call-1', 'th-A', { status: 'retired' })

        // The user leaves A for B while the answer is still settling.
        store.stashActiveTurn()
        store.setThreadId('th-B')
        store.hydrate([])

        if (timing === 'watchdog') vi.advanceTimersByTime(60_000)
        else store.commitAsk('turn-1:call-1', 'th-A', { status: 'retired' })

        // Back to A: the stashed turn is handed back to the screen.
        store.setThreadId('th-A')
        store.resumeBackgroundTurn()

        expect(
          store.messages.some((message) =>
            message.parts.some(
              (part) => (part as { type: string }).type === 'runApproval',
            ),
          ),
        ).toBe(false)
      } finally {
        vi.useRealTimers()
      }
    },
  )

  it('retireAsk drops a card that ingest can no longer route a resolution to', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    store.hydrate([
      historyRow(1, 'user', 'turn-1', 'Run it', 'user-message-1'),
      zAgentMessages.parse([
        {
          id: 'assistant-message-1',
          thread_id: 'th',
          seq: 2,
          role: 'assistant',
          status: 'streaming',
          turn_id: 'turn-1',
          pending_ask: {
            message_id: 'assistant-message-1',
            ask_id: 'turn-1:call-1',
            kind: 'run_approval',
            context: { workflow_id: 'workflow-1' },
            prompt: 'Run workflow?',
            options: [
              { id: 'run', label: 'Run' },
              { id: 'cancel', label: 'Cancel' },
            ],
            min_selections: 1,
            max_selections: 1,
            allow_other: false,
          },
        },
      ])[0],
    ])
    const hasCard = () =>
      store.messages.some((message) =>
        message.parts.some(
          (part) => (part as { type: string }).type === 'runApproval',
        ),
      )

    store.abortActiveTurn()
    expect(store.activeTurnId).toBeNull()
    store.ingest(askResolved('assistant-message-1', 'turn-1:call-1'))
    expect(hasCard()).toBe(true)

    store.retireAsk('turn-1:call-1', { status: 'retired' })

    expect(hasCard()).toBe(false)
    expect(store.entries.map((entry) => entry.role)).toEqual([
      'user',
      'assistant',
    ])
  })

  it('recordFailedSend renders [user, assistant(notice)] and leaves the turn idle', () => {
    const store = useAgentConversationStore()
    store.recordFailedSend('local-error-1' as TurnId, 'boom', 'send failed')

    const entries = store.entries
    expect(entries.map((e) => e.role)).toEqual(['user', 'assistant'])
    expect(entries[0]).toMatchObject({ role: 'user', text: 'boom' })
    const assistant = entries[1]
    expect(assistant.role).toBe('assistant')
    if (assistant.role === 'assistant') {
      expect(assistant.streaming).toBe(false)
      expect(assistant.parts).toEqual([
        { type: 'notice', level: 'error', text: 'send failed' },
      ])
    }
    expect(store.activeTurnId).toBeNull()
    expect(store.isStreaming).toBe(false)
  })

  it('recordFailedSend does not disturb an already-active turn', () => {
    const store = useAgentConversationStore()
    store.startTurn(T1)
    store.ingest(delta('t1', 'live'))

    store.recordFailedSend('local-error-1' as TurnId, 'oops', 'send failed')

    expect(store.activeTurnId).toBe(T1)
    expect(store.isStreaming).toBe(true)
  })

  it('reset wipes the whole conversation, distinct from abortActiveTurn', () => {
    const store = useAgentConversationStore()
    store.startTurn(T1)
    store.ingest(delta('t1', 'gone'))
    store.reset()
    expect(store.messages).toHaveLength(0)
    expect(store.activeTurnId).toBeNull()
    expect(store.isStreaming).toBe(false)
  })

  it('reset preserves foreground ask recovery state for a reload', () => {
    const store = useAgentConversationStore()
    store.setThreadId('foreground')
    store.recordAskAnswer('ask-1', { selected: ['run'] })
    store.retireAsk('ask-2', { status: 'retired' })

    store.reset()

    expect(store.submittedAskAnswer('ask-1')).toEqual({ selected: ['run'] })
    expect(store.isAskRetired('ask-2', 'foreground')).toBe(true)
  })

  it('reset discards ask recovery state when the server deleted the thread', () => {
    const store = useAgentConversationStore()
    store.setThreadId('deleted')
    store.recordAskAnswer('ask-1', { selected: ['run'] })
    store.retireAsk('ask-2', { status: 'retired' })

    store.reset({ discardCurrentThread: true })

    expect(store.submittedAskAnswer('ask-1')).toBeUndefined()
    expect(store.isAskRetired('ask-2', 'deleted')).toBe(false)
  })

  it('does not reopen a provisionally retired ask from one stale hydrate', () => {
    const store = useAgentConversationStore()
    const transcript = parkedApprovalTranscript('th')
    const pending = transcript[1]?.pending_ask
    assert(pending)
    pending.kind = 'ask_user'
    store.setThreadId('th')
    store.hydrate(transcript)
    store.retireAsk('turn-1:call-1', { status: 'unconfirmed' }, 'th', false)

    store.hydrate(transcript)

    expect(store.isAskRetired('turn-1:call-1', 'th')).toBe(true)
    expect(
      store.messages.flatMap((message) =>
        message.parts.filter((part) => part.type === 'askUser'),
      ),
    ).toEqual([
      expect.objectContaining({ resolution: { status: 'unconfirmed' } }),
    ])
  })

  it('reset preserves ask recovery state owned by a background turn', () => {
    const store = useAgentConversationStore()
    store.setThreadId('background')
    store.startTurn(T1)
    store.recordAskAnswer('ask-1', { selected: ['run'] })
    store.retireAsk('ask-2', { status: 'retired' })
    store.stashActiveTurn()

    store.reset()

    expect(store.submittedAskAnswer('ask-1')).toEqual({ selected: ['run'] })
    expect(store.isAskRetired('ask-2', 'background')).toBe(true)
  })

  it('does not clear live ask state when a stale turn settlement arrives', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    store.startTurn(T1)
    store.recordAskAnswer('ask-1', { selected: ['run'] }, 'th')
    store.retireAsk('ask-2', { status: 'retired' }, 'th', false)

    store.settleTurn(
      { threadId: 'th', messageId: 'stale' as TurnId },
      undefined,
    )

    expect(store.submittedAskAnswer('ask-1')).toEqual({ selected: ['run'] })
    expect(store.isAskRetired('ask-2', 'th')).toBe(true)
    expect(store.isAskPermanentlyRetired('ask-2', 'th')).toBe(false)
  })

  it('clears provisional tombstones when the matching turn settles', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    store.startTurn(T1)
    store.ingest(runApproval(T1, 'ask-2'))
    store.retireAsk('ask-2', { status: 'retired' }, 'th', false, T1)

    store.settleTurn({ threadId: 'th', messageId: T1 }, undefined)

    expect(store.isAskRetired('ask-2', 'th')).toBe(false)
    expect(store.isAskPermanentlyRetired('ask-2', 'th')).toBe(false)
  })

  it('keeps a snapshot tombstone reversible by a confirmed pending ask', () => {
    const store = useAgentConversationStore()
    store.retireAsk('ask-1', { status: 'retired' }, 'th', false, T1)

    store.confirmAskPending('ask-1', 'th')

    expect(store.isAskRetired('ask-1', 'th')).toBe(false)
  })

  it('keeps permanent tombstones after their owning turn settles', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    store.startTurn(T1)
    store.ingest(runApproval(T1, 'ask-1'))
    store.retireAsk('ask-1', { status: 'retired' }, 'th')

    store.settleTurn({ threadId: 'th', messageId: T1 }, undefined)

    expect(store.isAskRetired('ask-1', 'th')).toBe(true)
  })

  it('holds the thread id and clears it on reset', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th-7')
    expect(store.threadId).toBe('th-7')
    store.reset()
    expect(store.threadId).toBeNull()
  })

  it('scopes approval dedupe and timing to the conversation that owns them', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    expect(store.recordApprovalShown('ask-1', 'turn-1', 1_000)).toBe(true)
    expect(store.recordApprovalShown('ask-1', 'turn-1', 2_000)).toBe(false)
    expect(store.approvalShownAt('ask-1')).toBe(1_000)
    expect(store.approvalTurnId('ask-1')).toBe('turn-1')

    // Remount hydration of the same thread keeps the shown state: a replayed
    // approval card must not re-emit or restart the decision timer.
    store.setThreadId('th')
    store.hydrate([])
    expect(store.approvalShownAt('ask-1')).toBe(1_000)
    expect(store.recordApprovalShown('ask-1', 'turn-1', 3_000)).toBe(false)

    // Leaving the thread drops its abandoned asks with it.
    store.setThreadId('th-other')
    expect(store.approvalShownAt('ask-1')).toBeUndefined()
    expect(store.approvalTurnId('ask-1')).toBeUndefined()
    expect(store.recordApprovalShown('ask-1', 'turn-2', 4_000)).toBe(true)

    store.reset()
    expect(store.approvalShownAt('ask-1')).toBeUndefined()
    expect(store.recordApprovalShown('ask-1', 'turn-3', 5_000)).toBe(true)
  })

  it('snapshots local workflow references on the submitted turn', () => {
    const store = useAgentConversationStore()
    store.startTurn(T1)
    Reflect.apply(store.recordUser, store, [
      T1,
      'compare these',
      undefined,
      undefined,
      [
        { id: 'wf-1', name: 'Workflow 1' },
        { id: 'wf-2', name: 'Workflow 2' },
      ],
    ])

    expect(store.entries[0]).toMatchObject({
      role: 'user',
      workflowReferences: [
        { id: 'wf-1', name: 'Workflow 1' },
        { id: 'wf-2', name: 'Workflow 2' },
      ],
    })
  })

  it('keeps sent blob previews alive after the composer releases them, until reset', () => {
    vi.spyOn(URL, 'createObjectURL')
      .mockReturnValueOnce('blob:image')
      .mockReturnValueOnce('blob:video')
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const image = createSharedObjectUrl(new Blob())
    const video = createSharedObjectUrl(new Blob())
    const store = useAgentConversationStore()
    store.startTurn(T1)
    store.recordUser(T1, 'with media', [
      { name: 'a.png', previewUrl: image },
      { name: 'clip.mp4', mediaUrl: video },
    ])
    releaseSharedObjectUrl(image)
    releaseSharedObjectUrl(video)
    expect(revoke).not.toHaveBeenCalled()

    store.reset()
    expect(revoke).toHaveBeenCalledTimes(2)
    expect(revoke).toHaveBeenCalledWith('blob:image')
    expect(revoke).toHaveBeenCalledWith('blob:video')
  })

  it('keeps a re-recorded blob preview and releases one the turn no longer shows', () => {
    vi.spyOn(URL, 'createObjectURL')
      .mockReturnValueOnce('blob:kept')
      .mockReturnValueOnce('blob:replacement')
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const kept = createSharedObjectUrl(new Blob())
    const replacement = createSharedObjectUrl(new Blob())
    const store = useAgentConversationStore()
    onTestFinished(() => {
      store.reset()
      releaseSharedObjectUrl(replacement)
    })
    store.startTurn(T1)
    store.recordUser(T1, 'first', [{ name: 'a.png', previewUrl: kept }])
    releaseSharedObjectUrl(kept)

    store.recordUser(T1, 'same', [{ name: 'a.png', previewUrl: kept }])
    expect(revoke).not.toHaveBeenCalled()

    store.recordUser(T1, 'changed', [
      { name: 'b.png', previewUrl: replacement },
    ])
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:kept')
  })

  it('revokes transcript blob previews on hydrate', () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const store = useAgentConversationStore()
    store.startTurn(T2)
    store.recordUser(T2, 'again', [{ name: 'b.png', previewUrl: 'blob:b' }])
    store.hydrate([])
    expect(revoke).toHaveBeenCalledWith('blob:b')
    expect(
      store.entries.every(
        (entry) => entry.role !== 'user' || entry.attachments === undefined,
      ),
    ).toBe(true)
  })

  it('keeps attachment labels scoped to their thread after blob previews expire', () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const store = useAgentConversationStore()
    const storageRef = 'a'.repeat(64)
    const history = (turn: string) => {
      const user = historyRow(1, 'user', turn, 'use this')
      user.content = {
        text: 'use this',
        attachments: [storageRef],
        attachment_refs: [{ name: storageRef, kind: 'image' }],
      }
      return [user, historyRow(2, 'assistant', turn, 'Done')]
    }

    store.setThreadId('thread-a')
    store.recordUser(T1, 'use this', [
      { name: 'Beach photo.png', ref: storageRef, previewUrl: 'blob:beach' },
    ])
    store.hydrate(history('turn-a'))

    expect(revoke).toHaveBeenCalledWith('blob:beach')
    expect(store.entries[0]).toMatchObject({
      role: 'user',
      attachments: [
        {
          name: 'Beach photo.png',
          ref: storageRef,
          kind: 'image',
        },
      ],
    })

    store.setThreadId('thread-b')
    store.hydrate(history('turn-b'))
    expect(store.entries[0]).toMatchObject({
      role: 'user',
      attachments: [{ name: storageRef, ref: storageRef, kind: 'image' }],
    })
  })

  it('keeps a persisted display name ahead of a remembered label', () => {
    const store = useAgentConversationStore()
    const storageRef = 'a'.repeat(64)
    const user = historyRow(1, 'user', T1, 'use this')
    user.content = {
      text: 'use this',
      attachments: [storageRef],
      attachment_refs: [
        {
          name: storageRef,
          display_name: 'first.png',
          kind: 'image',
        },
      ],
    }

    store.setThreadId('thread-a')
    store.recordUser(T1, 'use this', [{ name: 'second.png', ref: storageRef }])
    store.hydrate([user, historyRow(2, 'assistant', T1, 'Done')])

    expect(store.entries[0]).toMatchObject({
      role: 'user',
      attachments: [{ name: 'first.png', ref: storageRef, kind: 'image' }],
    })
  })

  it('clears remembered attachment labels on reset', () => {
    const store = useAgentConversationStore()
    const storageRef = 'a'.repeat(64)
    const user = historyRow(1, 'user', T1, 'use this')
    user.content = {
      text: 'use this',
      attachments: [storageRef],
      attachment_refs: [{ name: storageRef, kind: 'image' }],
    }

    store.setThreadId('thread-a')
    store.recordUser(T1, 'use this', [
      { name: 'Beach photo.png', ref: storageRef },
    ])
    store.reset()
    store.setThreadId('thread-a')
    store.hydrate([user, historyRow(2, 'assistant', T1, 'Done')])

    expect(store.entries[0]).toMatchObject({
      role: 'user',
      attachments: [{ name: storageRef, ref: storageRef, kind: 'image' }],
    })
  })

  it('keeps a stashed background turn across reset so returning to the thread resumes it', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    store.startTurn(T1)
    store.recordUser(T1, 'go')
    store.ingest(delta('t1', 'work'))
    store.stashActiveTurn()

    store.reset()
    expect(store.messages).toHaveLength(0)

    store.setThreadId('th')
    store.resumeBackgroundTurn()

    expect(store.entries.map((e) => e.role)).toEqual(['user', 'assistant'])
    expect(store.messages.map((m) => m.id)).toEqual([T1])
    expect(store.isStreaming).toBe(true)
  })

  it('keeps a stashed background turn across hydrate so returning to the thread resumes it', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    store.startTurn(T1)
    store.recordUser(T1, 'go')
    store.ingest(delta('t1', 'work'))
    store.stashActiveTurn()

    store.setThreadId('th-other')
    store.hydrate([])
    expect(store.messages).toHaveLength(0)

    store.setThreadId('th')
    store.hydrate([])
    store.resumeBackgroundTurn()

    expect(store.entries.map((e) => e.role)).toEqual(['user', 'assistant'])
    expect(store.messages.map((m) => m.id)).toEqual([T1])
    expect(store.isStreaming).toBe(true)
  })

  // PM-1776: hydrate restores a `streaming` row as the live turn, but the
  // stash is the copy that kept this turn's parts and never stopped taking its
  // frames. Letting the snapshot take the active slot would route the rest of
  // the stream to the wrong copy, and the entry `resumeBackgroundTurn` restores
  // would never have seen its own done.
  it('leaves a still-streaming row to the background turn already stashed for it', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    store.startTurn(T1)
    store.recordUser(T1, 'go')
    store.ingest(delta('t1', 'work'))
    store.stashActiveTurn()

    store.setThreadId('th-other')
    store.hydrate([])

    store.setThreadId('th')
    store.hydrate([
      historyRow(1, 'user', 'turn-a', 'go'),
      {
        ...historyRow(2, 'assistant', 'turn-a', '', 't1'),
        status: 'streaming',
      },
    ])

    expect(store.activeTurnId).toBeNull()
    expect(store.messages[0].streaming).toBe(false)
    expect(store.messages[0].parts).toEqual([])

    // Ingested before the resume, which is the ordering the defect takes: the
    // done has to reach the stash through `ingestBackgroundTurnEvent`, and it
    // only can while the snapshot has not claimed the active slot. Resuming
    // first instead settles the reactivated stash through the active path,
    // which holds whether or not the snapshot was demoted.
    store.ingest(done('t1'))
    store.resumeBackgroundTurn()

    expect(store.isStreaming).toBe(false)
    // One row, not two: settled with its own row id already hydrated, the
    // stash defers to the persisted copy instead of pushing a second.
    expect(
      store.entries.filter((entry) => entry.role === 'assistant'),
    ).toHaveLength(1)
  })

  it('demotes a hydrated live copy that shares the stashed message identity', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    store.startTurn(T1)
    store.recordUser(T1, 'go')
    store.ingest(delta('t1', 'work'))
    store.stashActiveTurn()

    store.setThreadId('th-other')
    store.hydrate([])
    store.setThreadId('th')
    store.hydrate([
      historyRow(1, 'user', 't1', 'go', 'user-row'),
      historyRow(2, 'assistant', 't1', 'partial', 'older-row'),
      {
        ...historyRow(3, 'assistant', 't1', '', 'newest-row'),
        status: 'streaming',
      },
    ])

    // The acknowledgement row (`t1`) and newest persisted row differ, so
    // only the shared message identity can associate this snapshot with the
    // stash. The snapshot must not install its own competing transport.
    expect(store.activeTurnId).toBeNull()
    expect(store.messages.at(-1)?.streaming).toBe(false)

    store.ingest(done('t1'))
    store.resumeBackgroundTurn()

    expect(store.isStreaming).toBe(false)
    expect(store.activeTurnId).toBeNull()
  })

  it('keeps a settled background reply when an earlier history turn shares its prompt text', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    store.startTurn(T2)
    store.recordUser(T2, 'go')
    store.ingest(delta('t2', 'the awaited reply'))
    store.stashActiveTurn()
    store.ingest(done('t2'))

    store.hydrate([
      historyRow(1, 'user', 'turn-a', 'go'),
      historyRow(2, 'assistant', 'turn-a', 'older reply'),
      historyRow(3, 'user', 'turn-b', 'different'),
      historyRow(4, 'assistant', 'turn-b', 'other reply'),
    ])
    store.resumeBackgroundTurn()

    expect(partTexts(store)).toContain('the awaited reply')
  })

  it('hydrates transcript turns in sequence order', () => {
    const store = useAgentConversationStore()

    store.hydrate([
      historyRow(4, 'assistant', 'turn-b', 'Second reply'),
      historyRow(2, 'assistant', 'turn-a', 'First reply'),
      historyRow(1, 'user', 'turn-a', 'First prompt'),
      historyRow(3, 'user', 'turn-b', 'Second prompt'),
    ])

    expect(store.entries.map((entry) => entry.id)).toEqual([
      'turn-a',
      'turn-a',
      'turn-b',
      'turn-b',
    ])
    expect(partTexts(store)).toEqual(['First reply', 'Second reply'])
  })

  it('hydrates persisted workflow reference chips on their original user turn', () => {
    const user = historyRow(1, 'user', 'turn-a', 'Compare these')
    user.content = {
      text: 'Compare these',
      workflow_references: [
        { workflow_id: 'wf-reference', name: 'Reference workflow' },
      ],
    }
    const store = useAgentConversationStore()

    store.hydrate([user, historyRow(2, 'assistant', 'turn-a', 'Done')])

    expect(store.entries[0]).toMatchObject({
      role: 'user',
      workflowReferences: [{ id: 'wf-reference', name: 'Reference workflow' }],
    })
  })

  it('hydrates a persisted user attachment preview on its original turn', () => {
    const user = historyRow(1, 'user', 'turn-a', 'check this image')
    user.content = {
      text: 'check this image',
      attachments: ['ComfyUI_00002_.png'],
      attachment_refs: [
        { name: 'ComfyUI_00002_.png', id: 'asset-1', kind: 'image' },
      ],
    }
    const store = useAgentConversationStore()

    store.hydrate([user, historyRow(2, 'assistant', 'turn-a', 'Looks good.')])

    expect(store.entries[0]).toMatchObject({
      role: 'user',
      attachments: [{ name: 'ComfyUI_00002_.png', ref: 'ComfyUI_00002_.png' }],
    })
  })

  it('hydrates persisted tool calls into the same parts array the live work-summary UI reads', () => {
    const assistant = historyRow(2, 'assistant', 'turn-a', 'Done')
    assistant.content = {
      text: 'Done',
      tool_calls: [
        {
          id: 'audit-1',
          tool_call_id: 'call-1',
          tool_name: 'search_nodes',
          status: 'success',
        },
      ],
    }
    const store = useAgentConversationStore()

    store.hydrate([historyRow(1, 'user', 'turn-a', 'Find a node'), assistant])

    expect(store.messages[0].parts).toContainEqual({
      type: 'tool',
      callId: 'call-1',
      name: 'search_nodes',
      state: 'done',
      ok: true,
    })
  })

  it('does not bleed a tool-call summary onto a different chat, and restores it when switching back', () => {
    const store = useAgentConversationStore()
    const threadAAssistant = historyRow(2, 'assistant', 'turn-a', 'Done A')
    threadAAssistant.content = {
      text: 'Done A',
      tool_calls: [
        {
          id: 'audit-a',
          tool_call_id: 'call-a',
          tool_name: 'search_nodes',
          status: 'success',
        },
      ],
    }
    const threadA = [
      historyRow(1, 'user', 'turn-a', 'Find a node'),
      threadAAssistant,
    ]
    const threadB = [
      historyRow(1, 'user', 'turn-b', 'Just chat'),
      historyRow(2, 'assistant', 'turn-b', 'Done B'),
    ]
    const hasToolPart = () =>
      store.messages.some((message) =>
        message.parts.some((part) => part.type === 'tool'),
      )

    store.hydrate(threadA)
    expect(hasToolPart()).toBe(true)

    store.hydrate(threadB)
    expect(hasToolPart()).toBe(false)

    store.hydrate(threadA)
    expect(hasToolPart()).toBe(true)
  })

  it('keeps hydrated turn identity stable when persisted row ids change', () => {
    const store = useAgentConversationStore()
    const firstRows = [
      historyRow(1, 'user', 'turn-a', 'Prompt', 'user-row-v1'),
      historyRow(2, 'assistant', 'turn-a', 'Reply', 'assistant-row-v1'),
    ]

    store.hydrate(firstRows)
    const firstMessage = store.messages[0]
    store.hydrate([
      historyRow(1, 'user', 'turn-a', 'Prompt', 'user-row-v2'),
      historyRow(2, 'assistant', 'turn-a', 'Reply', 'assistant-row-v2'),
    ])

    expect(store.messages[0].id).toBe(firstMessage.id)
    expect(store.messages[0].id).toBe('turn-a')
  })

  it('keeps an earlier completed turn when a returning live turn repeats its prompt text', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    store.startTurn(T2)
    store.recordUser(T2, 'go')
    store.ingest(delta('t2', 'second reply'))
    store.stashActiveTurn()

    store.hydrate([
      historyRow(1, 'user', 'turn-a', 'go'),
      historyRow(2, 'assistant', 'turn-a', 'first reply'),
    ])
    store.resumeBackgroundTurn()

    const texts = partTexts(store)
    expect(texts).toContain('first reply')
    expect(texts).toContain('second reply')
    expect(store.isStreaming).toBe(true)
  })

  it('does not duplicate a settled background turn persisted under a server turn id', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    store.startTurn(T1)
    store.recordUser(T1, 'go')
    store.ingest(delta('t1', 'live reply'))
    store.stashActiveTurn()
    store.ingest(done('t1'))

    store.hydrate([
      historyRow(1, 'user', 'server-turn', 'go'),
      historyRow(2, 'assistant', 'server-turn', 'persisted reply', 't1'),
    ])
    store.resumeBackgroundTurn()

    expect(store.messages.map((message) => message.id)).toEqual(['server-turn'])
    expect(partTexts(store)).toEqual(['persisted reply'])
    expect(store.isStreaming).toBe(false)
  })

  it('removes an unmatched live snapshot before restoring a background turn', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    store.startTurn(T1)
    store.recordUser(T1, 'go')
    store.ingest(delta('t1', 'socket reply'))
    store.stashActiveTurn()

    store.hydrate([
      historyRow(1, 'user', 'server-turn', 'go', 'user-row'),
      {
        ...historyRow(2, 'assistant', 'server-turn', '', 'snapshot-row'),
        status: 'streaming',
      },
    ])
    store.resumeBackgroundTurn()

    expect(store.messages).toHaveLength(1)
    expect(partTexts(store)).toEqual(['socket reply'])
    expect(store.activeTurnId).toBe(T1)
  })

  it('keeps socket completion authoritative when it arrives before hydration', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    store.startTurn(T1)
    store.recordUser(T1, 'go')
    store.ingest(delta('t1', 'socket reply'))
    store.stashActiveTurn()

    store.ingest(done('t1'))
    store.hydrate([
      historyRow(1, 'user', 'server-turn', 'go'),
      {
        ...historyRow(2, 'assistant', 'server-turn', '', 't1'),
        status: 'streaming',
      },
    ])
    store.resumeBackgroundTurn()

    expect(store.isStreaming).toBe(false)
    expect(store.activeTurnId).toBeNull()
    expect(store.liveTurns()).toEqual([])
    expect(partTexts(store)).toEqual(['socket reply'])
    expect(store.messages.map((message) => message.id)).toEqual(['server-turn'])
  })

  it('keeps socket completion authoritative when it arrives after hydration', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    store.startTurn(T1)
    store.recordUser(T1, 'go')
    store.ingest(delta('t1', 'socket reply'))
    store.stashActiveTurn()

    store.hydrate([
      historyRow(1, 'user', 'server-turn', 'go'),
      {
        ...historyRow(2, 'assistant', 'server-turn', '', 't1'),
        status: 'streaming',
      },
    ])
    store.ingest(done('t1'))
    store.resumeBackgroundTurn()

    expect(store.isStreaming).toBe(false)
    expect(store.activeTurnId).toBeNull()
    expect(store.liveTurns()).toEqual([])
    expect(partTexts(store)).toEqual(['socket reply'])
    expect(store.messages.map((message) => message.id)).toEqual(['server-turn'])
  })

  it('resumes one live transport with the persisted turn identity and attachments', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    store.startTurn(T1)
    store.recordUser(T1, 'go')
    store.ingest(delta('t1', 'before'))
    store.stashActiveTurn()
    const user = historyRow(1, 'user', 'server-turn', 'go')
    user.content = { text: 'go', attachments: ['input.png'] }

    store.hydrate([
      user,
      {
        ...historyRow(2, 'assistant', 'server-turn', '', 't1'),
        status: 'streaming',
      },
    ])
    store.ingest(delta('t1', ' during'))
    store.resumeBackgroundTurn()
    store.ingest(delta('t1', ' after'))

    expect(store.liveTurns()).toEqual([{ threadId: 'th', messageId: T1 }])
    expect(store.liveTurnMessageId({ threadId: 'th', messageId: T1 })).toBe(
      'server-turn',
    )
    expect(store.messages.map((message) => message.id)).toEqual(['server-turn'])
    expect(partTexts(store)).toEqual(['before during after'])
    expect(store.entries[0]).toMatchObject({
      role: 'user',
      attachments: [{ name: 'input.png', ref: 'input.png' }],
    })
    store.ingest(done('t1'))
    expect(store.isStreaming).toBe(false)
    expect(store.liveTurns()).toEqual([])
  })

  it.for([
    {
      name: 'the displayed turn',
      turn: { threadId: 'th-front', messageId: T1 },
      askId: 'front-ask',
      otherAskId: 'back-ask',
    },
    {
      name: 'a stashed background turn',
      turn: { threadId: 'th-back', messageId: T2 },
      askId: 'back-ask',
      otherAskId: 'front-ask',
    },
  ])(
    'reads back the approval showing on $name, and only that one',
    ({ turn, askId, otherAskId }) => {
      const store = useAgentConversationStore()
      store.setThreadId('th-back')
      store.startTurn(T2)
      store.recordUser(T2, 'background prompt')
      store.ingest(runApproval('t2', 'back-ask'))
      store.stashActiveTurn()
      store.setThreadId('th-front')
      store.hydrate([])
      store.startTurn(T1)
      store.recordUser(T1, 'front prompt')
      store.ingest(runApproval('t1', 'front-ask'))

      expect(store.isApprovalShown(turn, askId)).toBe(true)
      expect(store.isApprovalShown(turn, otherAskId)).toBe(false)
      expect(store.isApprovalShown(turn, 'never-delivered')).toBe(false)
    },
  )

  it('stops reporting an approval once its turn has settled', () => {
    const store = useAgentConversationStore()
    const turn = { threadId: 'th', messageId: T1 }
    store.setThreadId('th')
    store.startTurn(T1)
    store.recordUser(T1, 'go')
    store.ingest(runApproval('t1', 'ask-1'))
    expect(store.isApprovalShown(turn, 'ask-1')).toBe(true)

    store.settleTurn(turn, [
      { type: 'text', text: 'persisted final', state: 'done' },
    ])

    expect(store.isApprovalShown(turn, 'ask-1')).toBe(false)
  })

  it.for([
    {
      name: 'the displayed turn',
      settled: { threadId: 'th-front', messageId: T1 },
      stillLive: [{ threadId: 'th-back', messageId: T2 }],
    },
    {
      name: 'a stashed background turn',
      settled: { threadId: 'th-back', messageId: T2 },
      stillLive: [{ threadId: 'th-front', messageId: T1 }],
    },
  ])(
    'settling $name twice leaves one terminal message and the other turn live',
    ({ settled, stillLive }) => {
      const store = useAgentConversationStore()
      store.setThreadId('th-back')
      store.startTurn(T2)
      store.recordUser(T2, 'background prompt')
      store.ingest(delta('t2', 'background partial'))
      store.stashActiveTurn()
      store.setThreadId('th-front')
      store.hydrate([])
      store.startTurn(T1)
      store.recordUser(T1, 'front prompt')
      store.ingest(delta('t1', 'front partial'))

      const persistedParts = [
        {
          type: 'text' as const,
          text: 'persisted final',
          state: 'done' as const,
        },
      ]
      store.settleTurn(settled, persistedParts)
      store.settleTurn(settled, persistedParts)

      expect(store.liveTurns()).toEqual(stillLive)
      store.setThreadId(settled.threadId)
      store.resumeBackgroundTurn()
      const message = store.messages.find((m) => m.id === settled.messageId)
      expect(message?.streaming).toBe(false)
      expect(message?.parts).toEqual([
        { type: 'text', text: 'persisted final', state: 'done' },
      ])
      expect(
        store.messages.filter((m) => m.id === settled.messageId),
      ).toHaveLength(1)
    },
  )

  describe('reconciling a snapshot-restored turn settled on the socket', () => {
    const SNAPSHOT_ROW_ID = toTurnId('assistant-row-7')
    const SNAPSHOT_TURN_ID = toTurnId('turn-7')
    const liveSnapshot = (): AgentMessages =>
      zAgentMessages.parse([
        historyRow(1, 'user', SNAPSHOT_TURN_ID, 'add a loader', 'user-row-1'),
        {
          id: SNAPSHOT_ROW_ID,
          thread_id: 'th',
          seq: 2,
          role: 'assistant',
          status: 'streaming',
          turn_id: SNAPSHOT_TURN_ID,
        },
      ])
    const storedTool = (): AssistantMessage['parts'][number] => ({
      type: 'tool',
      callId: 'call-add_node',
      name: 'add_node',
      state: 'done',
      ok: true,
    })
    const storedParts = (): AssistantMessage['parts'] => [
      { type: 'thinking', text: 'before the reload', state: 'done' },
      storedTool(),
      { type: 'thinking', text: 'after the reload', state: 'done' },
      { type: 'text', text: 'Added it.', state: 'done' },
    ]
    const reconciledParts = (
      store: ConversationStore,
    ): AssistantMessage['parts'] | undefined =>
      store.messages.find((message) => message.id === SNAPSHOT_TURN_ID)?.parts
    const restoredAndSettled = () => {
      const store = useAgentConversationStore()
      const settled: TurnId[] = []
      store.onSnapshotTurnSettled((turn) => settled.push(turn.messageId))
      store.setThreadId('th')
      store.hydrate(liveSnapshot())
      store.ingest(thinking(SNAPSHOT_ROW_ID, 'after the reload'))
      store.ingest(done(SNAPSHOT_ROW_ID))
      return { store, settled }
    }

    it('announces the turn and folds the stored row in', () => {
      const { store, settled } = restoredAndSettled()
      expect(settled).toEqual([SNAPSHOT_ROW_ID])

      store.reconcileSettledTurn(
        { threadId: 'th', messageId: SNAPSHOT_ROW_ID },
        storedParts(),
      )

      const message = store.messages.find((m) => m.id === SNAPSHOT_TURN_ID)
      expect(message?.streaming).toBe(false)
      expect(message?.parts).toEqual(storedParts())
    })

    it('reconciles once, so a second read cannot re-apply the row', () => {
      const { store } = restoredAndSettled()
      const turn = { threadId: 'th', messageId: SNAPSHOT_ROW_ID }
      store.reconcileSettledTurn(turn, storedParts())

      store.reconcileSettledTurn(turn, [
        { type: 'text', text: 'a later read', state: 'done' },
      ])

      expect(
        store.messages.find((m) => m.id === SNAPSHOT_TURN_ID)?.parts,
      ).toEqual(storedParts())
    })

    it.for([
      {
        reason: 'is longer than the stored copy',
        live: 'after the reload continues',
      },
      { reason: 'is a suffix of the stored copy', live: ' reload' },
      {
        reason: 'is missing from the stored row',
        live: 'a round the row dropped',
      },
      { reason: 'repeats an earlier stored round', live: 'before the reload' },
    ])(
      'renders the stored thinking when the live round $reason',
      ({ live }) => {
        const store = useAgentConversationStore()
        store.setThreadId('th')
        store.hydrate(liveSnapshot())
        store.ingest(thinking(SNAPSHOT_ROW_ID, live))
        store.ingest(done(SNAPSHOT_ROW_ID))

        store.reconcileSettledTurn(
          { threadId: 'th', messageId: SNAPSHOT_ROW_ID },
          storedParts(),
        )

        expect(reconciledParts(store)).toEqual(storedParts())
      },
    )

    it('renders the stored thinking when the row keys the live call differently', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.hydrate(liveSnapshot())
      store.ingest(thinking(SNAPSHOT_ROW_ID, 'after the reload, partial'))
      store.ingest(toolCall(SNAPSHOT_ROW_ID, 'save', 'success'))
      store.ingest(done(SNAPSHOT_ROW_ID))
      const persisted: AssistantMessage['parts'] = [
        { type: 'thinking', text: 'before the reload', state: 'done' },
        storedTool(),
        { type: 'thinking', text: 'after the reload', state: 'done' },
        {
          type: 'tool',
          callId: 'row-fallback-id',
          name: 'save',
          state: 'done',
          ok: true,
        },
        { type: 'text', text: 'Saved it.', state: 'done' },
      ]

      store.reconcileSettledTurn(
        { threadId: 'th', messageId: SNAPSHOT_ROW_ID },
        persisted,
      )

      expect(reconciledParts(store)).toEqual(persisted)
    })

    it('keeps live thinking when the stored row holds no thinking at all', () => {
      const { store } = restoredAndSettled()

      store.reconcileSettledTurn(
        { threadId: 'th', messageId: SNAPSHOT_ROW_ID },
        [storedTool(), { type: 'text', text: 'Added it.', state: 'done' }],
      )

      expect(reconciledParts(store)).toEqual([
        storedTool(),
        { type: 'thinking', text: 'after the reload', state: 'done' },
        { type: 'text', text: 'Added it.', state: 'done' },
      ])
    })

    it('places a post-reload tab link after the stored pre-reload tool', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.hydrate(liveSnapshot())
      store.ingest(activeTab('wf-1', SNAPSHOT_ROW_ID))
      store.ingest(thinking(SNAPSHOT_ROW_ID, 'after the reload'))
      store.ingest(done(SNAPSHOT_ROW_ID))

      store.reconcileSettledTurn(
        { threadId: 'th', messageId: SNAPSHOT_ROW_ID },
        storedParts(),
      )

      expect(reconciledParts(store)?.map((part) => part.type)).toEqual([
        'thinking',
        'tool',
        'thinking',
        'tabLink',
        'text',
      ])
    })

    it('keeps a post-reload tab link behind the live tool it followed when a later tool was missed', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.hydrate(liveSnapshot())
      store.ingest(toolCall(SNAPSHOT_ROW_ID, 'save', 'success'))
      store.ingest(toolCall(SNAPSHOT_ROW_ID, 'run', 'success'))
      store.ingest(activeTab('wf-1', SNAPSHOT_ROW_ID))
      store.ingest(done(SNAPSHOT_ROW_ID))

      store.reconcileSettledTurn(
        { threadId: 'th', messageId: SNAPSHOT_ROW_ID },
        [
          storedTool(),
          {
            type: 'tool',
            callId: 'call-save',
            name: 'save',
            state: 'done',
            ok: true,
          },
          {
            type: 'tool',
            callId: 'call-connect',
            name: 'connect',
            state: 'done',
            ok: true,
          },
          {
            type: 'tool',
            callId: 'call-run',
            name: 'run',
            state: 'done',
            ok: true,
          },
        ],
      )

      expect(
        reconciledParts(store)?.map((part) =>
          part.type === 'tool' ? part.name : part.type,
        ),
      ).toEqual(['add_node', 'save', 'connect', 'run', 'tabLink'])
    })

    it('keeps a live canvas confirmation for a call the stored row keys by row id', () => {
      const workflowId = 'f2b4c6d8-1a3e-4b5c-9d7e-0f1a2b3c4d5e'
      const store = useAgentConversationStore()
      store.setCanvasSyncGate(() => 'awaiting')
      store.setThreadId('th')
      store.hydrate(liveSnapshot())
      store.ingest(
        toolCall(SNAPSHOT_ROW_ID, 'add_node', 'success', {
          workflow_id: workflowId,
          op_ids: ['op-add'],
        }),
      )
      store.ingest(done(SNAPSHOT_ROW_ID))
      store.notifyCanvasCaughtUp(liveCanvasEvidence(workflowId, ['op-add']))

      store.reconcileSettledTurn(
        { threadId: 'th', messageId: SNAPSHOT_ROW_ID },
        [
          {
            type: 'tool',
            callId: 'row-fallback-id',
            name: 'add_node',
            state: 'done',
            ok: true,
            canvasConfirmed: false,
          },
          { type: 'text', text: 'Added it.', state: 'done' },
        ],
      )

      expect(
        reconciledParts(store)?.find((part) => part.type === 'tool'),
      ).toMatchObject({ callId: 'row-fallback-id', canvasConfirmed: true })
    })

    it('lets stored thinking win when the recovery read settles the turn', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.hydrate(liveSnapshot())
      store.ingest(thinking(SNAPSHOT_ROW_ID, 'a round the row dropped'))

      store.settleTurn(
        { threadId: 'th', messageId: SNAPSHOT_ROW_ID },
        storedParts(),
      )

      expect(reconciledParts(store)).toEqual(storedParts())
    })

    it('places a post-reload tab link after the stored pre-reload tool when the recovery read settles the turn', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.hydrate(liveSnapshot())
      store.ingest(activeTab('wf-1', SNAPSHOT_ROW_ID))
      store.ingest(thinking(SNAPSHOT_ROW_ID, 'after the reload'))

      store.settleTurn(
        { threadId: 'th', messageId: SNAPSHOT_ROW_ID },
        storedParts(),
      )

      expect(reconciledParts(store)?.map((part) => part.type)).toEqual([
        'thinking',
        'tool',
        'thinking',
        'tabLink',
        'text',
      ])
    })

    it('keeps a live canvas confirmation for a call the stored row keys by row id when the recovery read settles the turn', () => {
      const workflowId = 'f2b4c6d8-1a3e-4b5c-9d7e-0f1a2b3c4d5e'
      const store = useAgentConversationStore()
      store.setCanvasSyncGate(() => 'awaiting')
      store.setThreadId('th')
      store.hydrate(liveSnapshot())
      store.ingest(
        toolCall(SNAPSHOT_ROW_ID, 'add_node', 'success', {
          workflow_id: workflowId,
          op_ids: ['op-add'],
        }),
      )
      store.notifyCanvasCaughtUp(liveCanvasEvidence(workflowId, ['op-add']))

      store.settleTurn({ threadId: 'th', messageId: SNAPSHOT_ROW_ID }, [
        {
          type: 'tool',
          callId: 'row-fallback-id',
          name: 'add_node',
          state: 'done',
          ok: true,
          canvasConfirmed: false,
        },
        { type: 'text', text: 'Added it.', state: 'done' },
      ])

      expect(
        reconciledParts(store)?.find((part) => part.type === 'tool'),
      ).toMatchObject({ callId: 'row-fallback-id', canvasConfirmed: true })
    })

    const verdictWorkflowId = 'f2b4c6d8-1a3e-4b5c-9d7e-0f1a2b3c4d5e'
    const verdictTurn = { threadId: 'th', messageId: SNAPSHOT_ROW_ID }
    function settleBySocket(store: ConversationStore) {
      store.ingest(done(SNAPSHOT_ROW_ID))
      store.reconcileSettledTurn(verdictTurn, storedParts())
    }
    function settleByRecoveryRead(store: ConversationStore) {
      store.settleTurn(verdictTurn, storedParts())
    }
    function liveCanvasEdit(gate: 'awaiting' | 'unavailable') {
      const store = useAgentConversationStore()
      store.setCanvasSyncGate(() => gate)
      store.setThreadId('th')
      store.hydrate(liveSnapshot())
      store.ingest(
        toolCall(SNAPSHOT_ROW_ID, 'add_node', 'success', {
          workflow_id: verdictWorkflowId,
          op_ids: ['op-add'],
        }),
      )
      return store
    }
    function settledTool(store: ConversationStore) {
      return reconciledParts(store)?.find((part) => part.type === 'tool')
    }

    it.for([
      { stored: 'script', expected: true },
      { stored: 'other-script', expected: undefined },
    ])(
      'keeps the received partial state only for the same call ID ($stored) on recovery',
      ({ stored, expected }) => {
        const store = useAgentConversationStore()
        store.setThreadId('th')
        store.hydrate(liveSnapshot())
        store.ingest(
          chat({
            type: 'agent_tool_call',
            data: {
              thread_id: 'th',
              message_id: SNAPSHOT_ROW_ID,
              tool_call_id: 'script',
              tool_name: 'run_script',
              status: 'error',
              error_code: 'edits_partial',
            },
          }),
        )
        store.settleTurn(verdictTurn, [
          {
            type: 'tool',
            callId: stored,
            name: 'run_script',
            state: 'done',
            ok: false,
          },
        ])
        expect(settledTool(store)?.partialEdits).toBe(expected)
      },
    )

    it.for([
      { through: 'socket', settle: settleBySocket },
      { through: 'recovery read', settle: settleByRecoveryRead },
    ])(
      'keeps an observed canvas edit confirmed when the $through settles the turn',
      ({ settle }) => {
        const store = liveCanvasEdit('awaiting')
        store.notifyCanvasCaughtUp(
          liveCanvasEvidence(verdictWorkflowId, ['op-add']),
        )

        settle(store)

        expect(settledTool(store)).toMatchObject({
          callId: 'call-add_node',
          canvasConfirmed: true,
        })
      },
    )

    it.for([
      { gate: 'unavailable', through: 'socket', settle: settleBySocket },
      {
        gate: 'unavailable',
        through: 'recovery read',
        settle: settleByRecoveryRead,
      },
      {
        gate: 'awaiting',
        through: 'recovery read',
        settle: settleByRecoveryRead,
      },
    ] as const)(
      'keeps an unobserved canvas edit unconfirmed ($gate) when the $through settles the turn',
      ({ gate, settle }) => {
        const store = liveCanvasEdit(gate)

        settle(store)

        expect(settledTool(store)).toMatchObject({
          callId: 'call-add_node',
          canvasConfirmed: false,
        })
      },
    )

    it('does not move a live canvas verdict onto a different stored tool', () => {
      const store = useAgentConversationStore()
      store.setCanvasSyncGate(() => 'unavailable')
      store.setThreadId('th')
      store.hydrate(liveSnapshot())
      store.ingest(toolCall(SNAPSHOT_ROW_ID, 'add_node', 'success'))

      store.settleTurn({ threadId: 'th', messageId: SNAPSHOT_ROW_ID }, [
        {
          type: 'tool',
          callId: 'row-fallback-id',
          name: 'search_nodes',
          state: 'done',
          ok: true,
        },
      ])

      expect(
        reconciledParts(store)?.find((part) => part.type === 'tool'),
      ).not.toHaveProperty('canvasConfirmed')
    })

    it('does not move a live canvas verdict onto a stored tool when the row omits a call', () => {
      const workflowId = 'f2b4c6d8-1a3e-4b5c-9d7e-0f1a2b3c4d5e'
      function liveAddNode(n: number): AgentChatEvent {
        return chat({
          type: 'agent_tool_call',
          data: {
            tool_call_id: `live-${n}`,
            tool_name: 'add_node',
            status: 'success',
            workflow_id: workflowId,
            op_ids: [`op-${n}`],
            message_id: SNAPSHOT_ROW_ID,
            thread_id: 'th',
          },
        })
      }
      const store = useAgentConversationStore()
      store.setCanvasSyncGate(() => 'awaiting')
      store.setThreadId('th')
      store.hydrate(liveSnapshot())
      store.ingest(liveAddNode(1))
      store.ingest(liveAddNode(2))
      store.ingest(liveAddNode(3))
      store.notifyCanvasCaughtUp(
        liveCanvasEvidence(workflowId, ['op-1', 'op-3']),
      )
      function stored(callId: string): AssistantMessage['parts'][number] {
        return {
          type: 'tool',
          callId,
          name: 'add_node',
          state: 'done',
          ok: true,
        }
      }

      store.settleTurn({ threadId: 'th', messageId: SNAPSHOT_ROW_ID }, [
        stored('row-1'),
        stored('row-3'),
      ])

      expect(
        reconciledParts(store)?.filter((part) => part.type === 'tool'),
      ).toEqual([stored('row-1'), stored('row-3')])
    })

    it('waits for a held tool call to clear before announcing the turn', () => {
      const workflowId = 'f2b4c6d8-1a3e-4b5c-9d7e-0f1a2b3c4d5e'
      const store = useAgentConversationStore()
      const settled: TurnId[] = []
      store.onSnapshotTurnSettled((turn) => settled.push(turn.messageId))
      store.setCanvasSyncGate(() => 'awaiting')
      store.setThreadId('th')
      store.hydrate(liveSnapshot())
      store.ingest(
        toolCall(SNAPSHOT_ROW_ID, 'add_node', 'success', {
          workflow_id: workflowId,
          op_ids: ['op-add'],
        }),
      )
      store.ingest(done(SNAPSHOT_ROW_ID))
      expect(settled).toEqual([])

      store.notifyCanvasCaughtUp(liveCanvasEvidence(workflowId, ['op-add']))
      expect(settled).toEqual([SNAPSHOT_ROW_ID])

      store.reconcileSettledTurn(
        { threadId: 'th', messageId: SNAPSHOT_ROW_ID },
        storedParts().map((part) =>
          part.type === 'tool' ? { ...part, canvasConfirmed: false } : part,
        ),
      )

      expect(
        store.messages
          .find((message) => message.id === SNAPSHOT_TURN_ID)
          ?.parts.find((part) => part.type === 'tool'),
      ).toMatchObject({
        callId: 'call-add_node',
        ok: true,
        canvasConfirmed: true,
      })
    })

    it.for([
      { through: 'reset', leave: (store: ConversationStore) => store.reset() },
      {
        through: 'hydrate',
        leave: (store: ConversationStore) => store.hydrate([]),
      },
    ])(
      'does not announce a held turn when the thread is left through $through',
      ({ leave }) => {
        const workflowId = 'f2b4c6d8-1a3e-4b5c-9d7e-0f1a2b3c4d5e'
        const store = useAgentConversationStore()
        const settled: TurnId[] = []
        store.onSnapshotTurnSettled((turn) => settled.push(turn.messageId))
        store.setCanvasSyncGate(() => 'awaiting')
        store.setThreadId('th')
        store.hydrate(liveSnapshot())
        store.ingest(
          toolCall(SNAPSHOT_ROW_ID, 'add_node', 'success', {
            workflow_id: workflowId,
            op_ids: ['op-add'],
          }),
        )
        store.ingest(done(SNAPSHOT_ROW_ID))

        leave(store)

        expect(settled).toEqual([])
      },
    )

    it('keeps the reconciled row when a late ask retirement follows a stale held tool call', () => {
      const workflowId = 'f2b4c6d8-1a3e-4b5c-9d7e-0f1a2b3c4d5e'
      const store = useAgentConversationStore()
      const settled: TurnId[] = []
      store.onSnapshotTurnSettled((turn) => settled.push(turn.messageId))
      store.setCanvasSyncGate(() => 'awaiting')
      store.setThreadId('th')
      store.hydrate(liveSnapshot())
      store.ingest(
        toolCall(SNAPSHOT_ROW_ID, 'add_node', 'success', {
          workflow_id: workflowId,
          op_ids: ['op-add'],
        }),
      )
      store.ingest(runApproval(SNAPSHOT_ROW_ID, 'turn-7:call-1'))
      store.ingest(done(SNAPSHOT_ROW_ID))
      expect(settled).toEqual([])

      vi.advanceTimersByTime(30_000)
      expect(settled).toEqual([SNAPSHOT_ROW_ID])
      store.reconcileSettledTurn(
        { threadId: 'th', messageId: SNAPSHOT_ROW_ID },
        storedParts(),
      )

      store.retireAsk('turn-7:call-1', { status: 'retired' })

      expect(reconciledParts(store)).toEqual(
        storedParts().map((part) =>
          part.type === 'tool' ? { ...part, canvasConfirmed: false } : part,
        ),
      )
    })

    it('keeps a re-registered held turn for its own read when an earlier read lands late', () => {
      const workflowId = 'f2b4c6d8-1a3e-4b5c-9d7e-0f1a2b3c4d5e'
      const { store, settled } = restoredAndSettled()
      const earlierRead = { threadId: 'th', messageId: SNAPSHOT_ROW_ID }
      store.setCanvasSyncGate(() => 'awaiting')
      store.hydrate(liveSnapshot())
      store.ingest(
        toolCall(SNAPSHOT_ROW_ID, 'add_node', 'success', {
          workflow_id: workflowId,
          op_ids: ['op-add'],
        }),
      )
      store.ingest(done(SNAPSHOT_ROW_ID))
      expect(settled).toEqual([SNAPSHOT_ROW_ID])

      store.reconcileSettledTurn(earlierRead, undefined)
      store.notifyCanvasCaughtUp(liveCanvasEvidence(workflowId, ['op-add']))
      expect(settled).toEqual([SNAPSHOT_ROW_ID, SNAPSHOT_ROW_ID])
      store.reconcileSettledTurn(
        { threadId: 'th', messageId: SNAPSHOT_ROW_ID },
        storedParts(),
      )

      expect(reconciledParts(store)?.map((part) => part.type)).toEqual([
        'thinking',
        'tool',
        'thinking',
        'text',
      ])
    })

    it('announces a held turn only once when the canvas reports twice', () => {
      const workflowId = 'f2b4c6d8-1a3e-4b5c-9d7e-0f1a2b3c4d5e'
      const store = useAgentConversationStore()
      const settled: TurnId[] = []
      store.onSnapshotTurnSettled((turn) => settled.push(turn.messageId))
      store.setCanvasSyncGate(() => 'awaiting')
      store.setThreadId('th')
      store.hydrate(liveSnapshot())
      store.ingest(
        toolCall(SNAPSHOT_ROW_ID, 'add_node', 'success', {
          workflow_id: workflowId,
          op_ids: ['op-add'],
        }),
      )
      store.ingest(done(SNAPSHOT_ROW_ID))

      store.notifyCanvasCaughtUp(liveCanvasEvidence(workflowId, ['op-add']))
      store.notifyCanvasCaughtUp(liveCanvasEvidence(workflowId, ['op-add']))

      expect(settled).toEqual([SNAPSHOT_ROW_ID])
    })

    it('leaves a turn this client started alone', () => {
      const store = useAgentConversationStore()
      const settled: TurnId[] = []
      store.onSnapshotTurnSettled((turn) => settled.push(turn.messageId))
      store.setThreadId('th')
      store.startTurn(T1)
      store.ingest(delta('t1', 'local reply'))
      store.ingest(done('t1'))
      expect(settled).toEqual([])

      store.reconcileSettledTurn({ threadId: 'th', messageId: T1 }, [
        { type: 'text', text: 'persisted reply', state: 'done' },
      ])

      expect(messageTexts(store, T1)).toEqual(['local reply'])
    })

    it('drops the registration when the thread is left', () => {
      const { store } = restoredAndSettled()
      store.reset()
      store.setThreadId('th')
      store.startTurn(SNAPSHOT_TURN_ID)

      store.reconcileSettledTurn(
        { threadId: 'th', messageId: SNAPSHOT_ROW_ID },
        storedParts(),
      )

      expect(
        store.messages.find((m) => m.id === SNAPSHOT_TURN_ID)?.parts,
      ).toEqual([])
    })
  })

  describe('a local turn that missed frames while the connection was down', () => {
    const storedParts = (): AssistantMessage['parts'] => [
      { type: 'thinking', text: 'round one', state: 'done' },
      {
        type: 'tool',
        callId: 'call-add_node',
        name: 'add_node',
        state: 'done',
        ok: true,
      },
      { type: 'thinking', text: 'round two', state: 'done' },
      { type: 'text', text: 'Added it.', state: 'done' },
    ]
    const missedToolCallThenSettled = () => {
      const store = useAgentConversationStore()
      const settled: TurnId[] = []
      store.onSnapshotTurnSettled((turn) => settled.push(turn.messageId))
      store.setThreadId('th')
      store.startTurn(T1)
      store.ingest(thinking('t1', 'round one'))
      store.markActiveTurnMissedFrames()
      store.ingest(thinking('t1', 'round two'))
      store.ingest(delta('t1', 'Added it.'))
      store.ingest(done('t1'))
      return { store, settled }
    }

    it('asks for the stored row when the socket settles it first', () => {
      const { settled } = missedToolCallThenSettled()

      expect(settled).toEqual([T1])
    })

    it('renders the stored row, so the missed tool call shows and each round shows once', () => {
      const { store } = missedToolCallThenSettled()

      store.reconcileSettledTurn(
        { threadId: 'th', messageId: T1 },
        storedParts(),
      )

      expect(store.messages[0].parts).toEqual(storedParts())
    })

    it('keeps a tab link sent before the drop in front of the tool call it missed', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.startTurn(T1)
      store.ingest(activeTab('wf-1', 't1'))
      store.markActiveTurnMissedFrames()
      store.ingest(toolCall('t1', 'save', 'success'))
      store.ingest(done('t1'))

      store.reconcileSettledTurn({ threadId: 'th', messageId: T1 }, [
        {
          type: 'tool',
          callId: 'call-add_node',
          name: 'add_node',
          state: 'done',
          ok: true,
        },
        {
          type: 'tool',
          callId: 'call-save',
          name: 'save',
          state: 'done',
          ok: true,
        },
        { type: 'text', text: 'Saved it.', state: 'done' },
      ])

      expect(
        store.messages[0].parts.map((part) =>
          part.type === 'tool' ? part.name : part.type,
        ),
      ).toEqual(['tabLink', 'add_node', 'save', 'text'])
    })

    it('keeps a tab link sent after a live tool call right behind that call', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.startTurn(T1)
      store.ingest(toolCall('t1', 'add_node', 'success'))
      store.markActiveTurnMissedFrames()
      store.ingest(toolCall('t1', 'save', 'success'))
      store.ingest(activeTab('wf-1', 't1'))
      store.ingest(done('t1'))

      store.reconcileSettledTurn({ threadId: 'th', messageId: T1 }, [
        {
          type: 'tool',
          callId: 'call-add_node',
          name: 'add_node',
          state: 'done',
          ok: true,
        },
        {
          type: 'tool',
          callId: 'call-connect',
          name: 'connect',
          state: 'done',
          ok: true,
        },
        {
          type: 'tool',
          callId: 'call-save',
          name: 'save',
          state: 'done',
          ok: true,
        },
      ])

      expect(
        store.messages[0].parts.map((part) =>
          part.type === 'tool' ? part.name : part.type,
        ),
      ).toEqual(['add_node', 'connect', 'save', 'tabLink'])
    })

    function confirmedLiveAddNode() {
      const workflowId = 'f2b4c6d8-1a3e-4b5c-9d7e-0f1a2b3c4d5e'
      const store = useAgentConversationStore()
      store.setCanvasSyncGate(() => 'awaiting')
      store.setThreadId('th')
      store.startTurn(T1)
      store.markActiveTurnMissedFrames()
      store.ingest(
        toolCall('t1', 'add_node', 'success', {
          workflow_id: workflowId,
          op_ids: ['op-add'],
        }),
      )
      store.notifyCanvasCaughtUp(liveCanvasEvidence(workflowId, ['op-add']))
      store.ingest(done('t1'))
      return store
    }
    const storedAddNode = (
      callId: string,
    ): AssistantMessage['parts'][number] => ({
      type: 'tool',
      callId,
      name: 'add_node',
      state: 'done',
      ok: true,
      canvasConfirmed: false,
    })
    const canvasVerdicts = (store: ConversationStore) =>
      store.messages[0].parts.flatMap((part) =>
        part.type === 'tool' ? [part.canvasConfirmed] : [],
      )

    it('keeps a live canvas confirmation on the stored call with the same id when an earlier call was missed', () => {
      const store = confirmedLiveAddNode()

      store.reconcileSettledTurn({ threadId: 'th', messageId: T1 }, [
        storedAddNode('call-missed'),
        storedAddNode('call-add_node'),
      ])

      expect(canvasVerdicts(store)).toEqual([false, true])
    })

    it('does not move a live canvas confirmation onto a stored call it cannot identify', () => {
      const store = confirmedLiveAddNode()

      store.reconcileSettledTurn({ threadId: 'th', messageId: T1 }, [
        storedAddNode('row-1'),
        storedAddNode('row-2'),
      ])

      expect(canvasVerdicts(store)).toEqual([false, false])
    })

    it('anchors local parts by call id when the recovery read settles a reconnected turn', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.startTurn(T1)
      store.ingest(toolCall('t1', 'add_node', 'success'))
      store.markActiveTurnMissedFrames()
      store.ingest(toolCall('t1', 'save', 'success'))
      store.ingest(activeTab('wf-1', 't1'))

      store.settleTurn({ threadId: 'th', messageId: T1 }, [
        {
          type: 'tool',
          callId: 'call-add_node',
          name: 'add_node',
          state: 'done',
          ok: true,
        },
        {
          type: 'tool',
          callId: 'call-connect',
          name: 'connect',
          state: 'done',
          ok: true,
        },
        {
          type: 'tool',
          callId: 'call-save',
          name: 'save',
          state: 'done',
          ok: true,
        },
      ])

      expect(
        store.messages[0].parts.map((part) =>
          part.type === 'tool' ? part.name : part.type,
        ),
      ).toEqual(['add_node', 'connect', 'save', 'tabLink'])
    })

    it('does not ask for the stored row when the turn kept its connection', () => {
      const store = useAgentConversationStore()
      const settled: TurnId[] = []
      store.onSnapshotTurnSettled((turn) => settled.push(turn.messageId))
      store.setThreadId('th')
      store.startTurn(T1)
      store.ingest(thinking('t1', 'round one'))
      store.ingest(done('t1'))

      expect(settled).toEqual([])
    })
  })

  it('keeps a local tab link between persisted text and tool parts', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    store.startTurn(T1)
    store.ingest(delta('t1', 'before'))
    store.ingest(activeTab('wf-1', 't1'))
    store.ingest(toolCall('t1', 'add_node', 'running'))
    store.ingest(delta('t1', 'after'))

    store.settleTurn({ threadId: 'th', messageId: T1 }, [
      { type: 'text', text: 'before', state: 'done' },
      {
        type: 'tool',
        callId: 'call-add_node',
        name: 'add_node',
        state: 'done',
        ok: true,
      },
      { type: 'text', text: 'after', state: 'done' },
    ])

    expect(store.messages[0].parts.map((part) => part.type)).toEqual([
      'text',
      'tabLink',
      'tool',
      'text',
    ])
  })

  it('keeps each live tool start time when recovery reorders persisted parts', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    store.startTurn(T1)
    vi.setSystemTime(1_234)
    store.ingest(toolCall('t1', 'add_node', 'running'))
    vi.setSystemTime(5_678)
    store.ingest(toolCall('t1', 'run_workflow', 'running'))

    store.settleTurn({ threadId: 'th', messageId: T1 }, [
      {
        type: 'tool',
        callId: 'call-run_workflow',
        name: 'run_workflow',
        state: 'done',
        ok: true,
      },
      {
        type: 'tool',
        callId: 'call-add_node',
        name: 'add_node',
        state: 'done',
        ok: true,
      },
    ])

    expect(store.messages[0].parts).toEqual([
      {
        type: 'tool',
        callId: 'call-run_workflow',
        name: 'run_workflow',
        state: 'done',
        ok: true,
        startedAtMs: 5_678,
      },
      {
        type: 'tool',
        callId: 'call-add_node',
        name: 'add_node',
        state: 'done',
        ok: true,
        startedAtMs: 1_234,
      },
    ])
  })

  it('finalizes locally streaming parts when an empty successful row settles the turn', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    store.startTurn(T1)
    store.ingest(delta('t1', 'partial'))
    store.ingest(toolCall('t1', 'add_node', 'running'))

    store.settleTurn({ threadId: 'th', messageId: T1 }, undefined)

    expect(store.messages[0].parts).toMatchObject([
      { type: 'text', text: 'partial', state: 'done' },
      { type: 'tool', name: 'add_node', state: 'done' },
    ])
    expect(store.messages[0].parts[1]).not.toHaveProperty('ok')
  })

  it('drops a provisional draft before preserving an empty successful row', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    store.startTurn(T1)
    store.ingest(
      chat({
        type: 'agent_message_draft',
        data: { text: 'provisional', message_id: 't1', thread_id: 'th' },
      }),
    )

    store.settleTurn({ threadId: 'th', messageId: T1 }, undefined)

    expect(store.messages[0].parts).toEqual([])
  })

  it('keeps a successful tool pending until canvas catch-up after background settlement', () => {
    const store = useAgentConversationStore()
    const workflowId = 'f2b4c6d8-1a3e-4b5c-9d7e-0f1a2b3c4d5e'
    const laterWorkflowId = '8c6d5e4f-3a2b-4c1d-9e8f-7a6b5c4d3e2f'
    store.setThreadId('th')
    store.setCanvasSyncGate(() => 'awaiting')
    store.startTurn(T1)
    store.ingest(
      toolCall('t1', 'add_node', 'success', {
        workflow_id: workflowId,
        op_ids: ['op-add'],
      }),
    )
    store.ingest(activeTab(laterWorkflowId, 't1'))
    store.stashActiveTurn()

    store.settleTurn({ threadId: 'th', messageId: T1 }, undefined)

    expect(store.messages[0].parts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'tool',
          name: 'add_node',
          state: 'streaming',
          ok: true,
        }),
      ]),
    )
    store.notifyCanvasCaughtUp(liveCanvasEvidence(workflowId, ['op-add']))
    expect(store.messages[0].parts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'tool',
          name: 'add_node',
          state: 'done',
          ok: true,
        }),
      ]),
    )
  })

  it.for<{
    name: string
    persisted: AssistantMessage['parts'] | undefined
    kept: string[]
  }>([
    {
      name: 'a persisted reply',
      persisted: [{ type: 'text', text: 'done', state: 'done' }],
      kept: ['askUser', 'text'],
    },
    { name: 'an empty terminal row', persisted: undefined, kept: ['askUser'] },
  ])(
    'keeps an answered question but drops pending questions, delete approvals and stand-ins when $name settles the turn',
    ({ persisted, kept }) => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.startTurn(T1)
      const ask = {
        message_id: 't1',
        thread_id: 'th',
        prompt: 'Which style?',
        options: [{ id: 'oil', label: 'Oil' }],
        min_selections: 1,
        max_selections: 1,
        allow_other: false,
      }
      store.ingest(
        chat({
          type: 'agent_ask',
          data: { ...ask, ask_id: 'q-0', kind: 'ask_user' },
        }),
      )
      store.ingest(
        chat({
          type: 'agent_ask_resolved',
          data: {
            message_id: 't1',
            thread_id: 'th',
            ask_id: 'q-0',
            status: 'answered',
            selected: ['oil'],
          },
        }),
      )
      store.ingest(
        chat({
          type: 'agent_ask',
          data: { ...ask, ask_id: 'q-1', kind: 'ask_user' },
        }),
      )
      store.ingest(
        chat({
          type: 'agent_ask',
          data: { ...ask, ask_id: 'q-2', kind: 'something_new' },
        }),
      )
      store.ingest(
        chat({
          type: 'agent_ask',
          data: {
            ...ask,
            ask_id: 'q-3',
            kind: 'delete_approval',
            options: [
              { id: 'delete', label: 'Delete' },
              { id: 'keep', label: 'Keep' },
            ],
            context: {
              action: 'delete_nodes',
              nodes: [{ id: '12', type: 'KSampler' }],
            },
          },
        }),
      )
      expect(store.messages[0].parts.map((part) => part.type)).toEqual([
        'askUser',
        'askUser',
        'askUnavailable',
        'deleteApproval',
      ])

      store.settleTurn({ threadId: 'th', messageId: T1 }, persisted)

      expect(store.messages[0].parts.map((part) => part.type)).toEqual(kept)
    },
  )

  it.for([
    {
      name: 'persisted thinking replaces the streamed thinking',
      persisted: [
        { type: 'thinking', text: 'planning the whole turn', state: 'done' },
        { type: 'text', text: 'done', state: 'done' },
      ] satisfies AssistantMessage['parts'],
      expected: ['planning the whole turn', 'done'],
    },
    {
      name: 'a row without thinking keeps the streamed thinking',
      persisted: [
        { type: 'text', text: 'done', state: 'done' },
      ] satisfies AssistantMessage['parts'],
      expected: ['planning', 'done'],
    },
  ])('settles a recovered turn so $name', ({ persisted, expected }) => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    store.startTurn(T1)
    store.ingest(thinking('t1', 'planning'))

    store.settleTurn({ threadId: 'th', messageId: T1 }, persisted)

    expect(
      store.messages[0].parts.map((part) =>
        part.type === 'thinking' || part.type === 'text'
          ? part.text
          : part.type,
      ),
    ).toEqual(expected)
  })

  it('splits persisted text around a local tab link when there is no tool', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    store.startTurn(T1)
    store.ingest(delta('t1', 'before'))
    store.ingest(activeTab('wf-1', 't1'))
    store.ingest(delta('t1', 'after'))

    store.settleTurn({ threadId: 'th', messageId: T1 }, [
      { type: 'text', text: 'beforeafter', state: 'done' },
    ])

    expect(store.messages[0].parts).toMatchObject([
      { type: 'text', text: 'before' },
      { type: 'tabLink', workflowId: 'wf-1' },
      { type: 'text', text: 'after' },
    ])
  })

  it('keeps consecutive local tab links in order at one text boundary', () => {
    const store = useAgentConversationStore()
    store.setThreadId('th')
    store.startTurn(T1)
    store.ingest(delta('t1', 'before'))
    store.ingest(activeTab('wf-1', 't1'))
    store.ingest(activeTab('wf-2', 't1'))
    store.ingest(delta('t1', 'after'))

    store.settleTurn({ threadId: 'th', messageId: T1 }, [
      { type: 'text', text: 'beforeafter', state: 'done' },
    ])

    expect(store.messages[0].parts).toMatchObject([
      { type: 'text', text: 'before' },
      { type: 'tabLink', workflowId: 'wf-1' },
      { type: 'tabLink', workflowId: 'wf-2' },
      { type: 'text', text: 'after' },
    ])
  })

  it('resolves existing paywalls without resurrecting them', () => {
    const store = useAgentConversationStore()
    store.recordPaywall(T1, 'subscribe')
    store.resolvePaywalls()

    expect(store.entries).toMatchObject([{ role: 'user', text: 'subscribe' }])
    expect(store.messages[0].parts).toEqual([
      { type: 'paywall', message: undefined },
    ])

    store.recordPaywall(T2, 'continue')
    expect(store.entries.map((entry) => entry.role)).toEqual([
      'user',
      'user',
      'assistant',
    ])
  })
  describe('a dropped approval ask is reported', () => {
    it.for<{
      departedBy: string
      depart: (store: ReturnType<typeof useAgentConversationStore>) => void
    }>([
      { departedBy: 'abort', depart: (store) => store.abortActiveTurn() },
      {
        departedBy: 'panel-teardown',
        depart: (store) => store.abortActiveTurn('panel-teardown'),
      },
      { departedBy: 'hydrate', depart: (store) => store.hydrate([]) },
      {
        departedBy: 'background-dropped',
        depart: (store) => {
          store.stashActiveTurn()
          store.dropBackgroundTurns()
        },
      },
      { departedBy: 'settled', depart: (store) => store.ingest(done('t1')) },
    ])(
      'says which ask was lost, how its turn left ($departedBy) and how long ago',
      ({ departedBy, depart }) => {
        vi.useFakeTimers()
        const store = useAgentConversationStore()
        store.setThreadId('th')
        store.startTurn(T1)
        depart(store)
        vi.advanceTimersByTime(10_000)

        store.ingest(runApproval('t1', 'turn-1:call-1'))

        expect(reportError).toHaveBeenCalledExactlyOnceWith(
          expect.any(Error),
          expect.objectContaining({
            tags: expect.objectContaining({ departed_by: departedBy }),
            context: expect.objectContaining({
              askId: 'turn-1:call-1',
              msSinceTurnDeparted: 10_000,
            }),
          }),
        )
        vi.useRealTimers()
      },
    )

    it('reports once when a lost approval later reaches the user', () => {
      vi.useFakeTimers()
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.startTurn(T1)
      store.abortActiveTurn()
      store.ingest(runApproval('t1', 'turn-1:call-1'))
      vi.mocked(reportError).mockClear()
      vi.advanceTimersByTime(4_000)

      store.recordApprovalShown('turn-1:call-1', T1, Date.now())
      store.recordApprovalShown('turn-1:call-1', T1, Date.now())

      expect(reportError).toHaveBeenCalledExactlyOnceWith(
        expect.any(Error),
        expect.objectContaining({
          errorType: 'agent_undeliverable_approval_ask_shown',
          level: 'warning',
          tags: { reason: 'no-live-turn' },
          context: { askId: 'turn-1:call-1', msSinceLost: 4_000 },
        }),
      )
      vi.useRealTimers()
    })

    function lose(
      store: ReturnType<typeof useAgentConversationStore>,
      overrides: Record<string, unknown> = {},
    ) {
      store.setThreadId('th')
      store.startTurn(T1)
      store.abortActiveTurn()
      store.ingest(runApproval('t1', 'turn-1:call-1', overrides))
      vi.mocked(reportError).mockClear()
    }

    it('still says a lost approval was shown after a new chat', () => {
      const store = useAgentConversationStore()
      lose(store)
      store.reset()

      store.recordApprovalShown('turn-1:call-1', T1, Date.now())

      expect(reportError).toHaveBeenCalledExactlyOnceWith(
        expect.any(Error),
        expect.objectContaining({
          errorType: 'agent_undeliverable_approval_ask_shown',
        }),
      )
    })

    it('does not count a replayed frame for an on-screen card as lost', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.recordApprovalShown('turn-1:call-1', T1, Date.now())
      lose(store)
      store.reset()

      store.recordApprovalShown('turn-1:call-1', T1, Date.now())

      expect(reportError).not.toHaveBeenCalled()
    })

    it('does not await a card for a question that is not a run approval', () => {
      const store = useAgentConversationStore()
      lose(store, { kind: 'ask_user', context: undefined })

      store.recordApprovalShown('turn-1:call-1', T1, Date.now())

      expect(reportError).not.toHaveBeenCalled()
    })

    it('stays quiet when an approval that was never lost is shown', () => {
      const store = useAgentConversationStore()

      store.recordApprovalShown('turn-1:call-1', T1, Date.now())

      expect(reportError).not.toHaveBeenCalled()
    })

    it('reports when the socket-drop teardown left nothing to route the ask to', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.startTurn(T1)
      store.ingest(delta('t1', 'building your workflow'))

      // What onStatus(false) does today: settle the active turn locally and
      // empty the background map, while the server keeps running the turn.
      store.abortActiveTurn()
      store.dropBackgroundTurns()

      // The server, still running, now asks the user to approve the run.
      store.ingest(runApproval('t1', 'turn-1:call-1'))

      expect(
        store.messages.some((message) =>
          message.parts.some((part) => part.type === 'runApproval'),
        ),
      ).toBe(false)
      expect(reportError).toHaveBeenCalledTimes(1)
      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          errorType: 'failure_delivering_agent_approval_ask',
          level: 'warning',
          tags: expect.objectContaining({
            reason: 'no-live-turn',
            ask_kind: 'run_approval',
          }),
        }),
      )
    })

    it('stays quiet when the ask reaches its turn', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.startTurn(T1)
      store.ingest(delta('t1', 'building your workflow'))

      store.ingest(runApproval('t1', 'turn-1:call-1'))

      expect(store.messages[0].parts).toContainEqual(
        expect.objectContaining({
          type: 'runApproval',
          askId: 'turn-1:call-1',
        }),
      )
      expect(reportError).not.toHaveBeenCalled()
    })

    it('stays quiet for every non-ask frame the same routing drops', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.startTurn(T1)
      store.abortActiveTurn()
      store.dropBackgroundTurns()

      store.ingest(delta('t1', 'more text'))
      store.ingest(thinking('t1', 'still thinking'))
      store.ingest(done('t1'))

      expect(reportError).not.toHaveBeenCalled()
    })

    it('stays quiet for an ask belonging to an untracked thread', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.startTurn(T1)
      store.abortActiveTurn()

      store.ingest(
        chat({
          ...runApproval('t1', 'turn-1:call-1'),
          data: {
            ...runApproval('t1', 'turn-1:call-1').data,
            thread_id: 'another-thread',
          },
        }),
      )

      expect(reportError).not.toHaveBeenCalled()
    })

    it('reports the same dropped ask only once', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.startTurn(T1)
      store.abortActiveTurn()

      const ask = runApproval('t1', 'turn-1:call-1')
      store.ingest(ask)
      store.ingest(ask)

      expect(reportError).toHaveBeenCalledTimes(1)
    })

    it('dedupes one ask across the transport and store routing paths', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.startTurn(T1)
      store.stashActiveTurn()
      store.ingest(done('t1'))

      const ask = runApproval('t1', 'turn-1:call-1')
      store.ingest(ask)
      store.dropBackgroundTurns()
      store.ingest(ask)

      expect(reportError).toHaveBeenCalledTimes(1)
    })

    it('reports a late ask after hydrate retires an active turn', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.startTurn(T1)

      store.hydrate([])
      store.ingest(runApproval('t1', 'turn-1:call-1'))

      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          tags: expect.objectContaining({ reason: 'no-live-turn' }),
        }),
      )
    })

    it('reports a late ask after resume discards a settled turn', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.startTurn(T1)
      store.stashActiveTurn()
      store.ingest(done('t1'))

      store.hydrate([])
      store.resumeBackgroundTurn()
      store.ingest(runApproval('t1', 'turn-1:call-1'))

      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          tags: expect.objectContaining({ reason: 'settled-turn' }),
        }),
      )
    })

    it('reports after a dropped background turn', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.startTurn(T1)
      store.stashActiveTurn()
      store.dropBackgroundTurns()

      store.ingest(runApproval('t1', 'turn-1:call-1'))

      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          tags: expect.objectContaining({ reason: 'no-live-turn' }),
        }),
      )
    })

    it('preserves the settled reason when dropping background turns', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.startTurn(T1)
      store.stashActiveTurn()
      store.ingest(done('t1'))
      store.dropBackgroundTurns()

      store.ingest(runApproval('t1', 'turn-1:call-1'))

      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          tags: expect.objectContaining({ reason: 'settled-turn' }),
        }),
      )
    })

    it('records malformed background settlement before deleting the turn', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.startTurn(T1)
      store.stashActiveTurn()
      store.settleBackgroundTurn(T1)

      store.ingest(runApproval('t1', 'turn-1:call-1'))

      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          tags: expect.objectContaining({ reason: 'settled-turn' }),
        }),
      )
    })

    it('reports after a settled active turn', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.startTurn(T1)
      store.ingest(done('t1'))

      store.ingest(runApproval('t1', 'turn-1:call-1'))

      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          tags: expect.objectContaining({ reason: 'settled-turn' }),
        }),
      )
    })

    it('reports a late ask after REST settlement as a settled turn', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.startTurn(T1)
      store.settleTurn({ threadId: 'th', messageId: T1 }, [])

      store.ingest(runApproval('t1', 'turn-1:call-1'))

      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          tags: expect.objectContaining({ reason: 'settled-turn' }),
        }),
      )
    })

    it('keeps an aborted identity after an unrelated turn starts', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.startTurn(T1)
      store.abortActiveTurn()
      store.startTurn(T2)

      store.ingest(runApproval('t1', 'turn-1:call-1'))

      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          tags: expect.objectContaining({ reason: 'no-live-turn' }),
        }),
      )
    })

    it('records an aborted turn under the thread that owns its transport', () => {
      const store = useAgentConversationStore()
      store.setThreadId('original-thread')
      store.startTurn(T1)
      store.setThreadId('replacement-thread')
      store.abortActiveTurn()

      store.ingest(
        chat({
          ...runApproval('t1', 'turn-1:call-1'),
          data: {
            ...runApproval('t1', 'turn-1:call-1').data,
            thread_id: 'original-thread',
          },
        }),
      )

      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          tags: expect.objectContaining({ reason: 'no-live-turn' }),
        }),
      )
    })

    it('reports an ask kind the panel has no card for', () => {
      const store = useAgentConversationStore()
      const tab = fromPartial<LoadedComfyWorkflow>({
        path: 'workflows/a.json',
        instanceId: 'workflows/a.json',
      })
      useWorkflowStore().attachWorkflow(tab, 0)
      store.setThreadId('th')
      store.setTurnTabResolver(() => ({
        status: 'known',
        workflowInstanceId: 'workflows/a.json',
      }))
      store.startTurn(T1)
      store.ingest(delta('t1', 'building your workflow'))

      store.ingest(runApproval('t1', 'turn-1:call-1', { kind: 'pick_a_model' }))

      expect(
        store.messages[0].parts.some((part) => part.type === 'runApproval'),
      ).toBe(false)
      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          errorType: 'failure_delivering_agent_approval_ask',
          tags: expect.objectContaining({
            reason: 'unknown-kind',
            ask_kind: 'unknown',
          }),
        }),
      )
      expect(store.turnTabs).toEqual([
        { path: 'workflows/a.json', awaitingApproval: false },
      ])
      expect(store.awaitingApproval).toBe(false)
    })
  })

  describe('turn tabs', () => {
    type Store = ReturnType<typeof useAgentConversationStore>

    function openTab(path: string): LoadedComfyWorkflow {
      const tab = fromPartial<LoadedComfyWorkflow>({ path, instanceId: path })
      tab.unload = vi.fn()
      tab.rename = vi.fn(async (newPath: string) =>
        Object.assign(tab, { path: newPath }),
      )
      const workflowStore = useWorkflowStore()
      workflowStore.attachWorkflow(tab, workflowStore.openWorkflows.length)
      return tab
    }

    function knownTab(path: string): TurnTab {
      return { status: 'known', workflowInstanceId: path }
    }

    function storeWithTurnOn(tab: TurnTab, stashed: boolean): Store {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.setTurnTabResolver(() => tab)
      store.startTurn(T1)
      store.setTurnTabResolver(() => ({ status: 'unknown' }))
      if (stashed) {
        store.stashActiveTurn()
        store.setThreadId('th-other')
        store.hydrate([])
      }
      return store
    }

    function completedTabs(store: Store): string[] {
      const tabs: string[] = []
      store.onTurnCompleted((path) => tabs.push(path))
      return tabs
    }

    function spinningPaths(store: Store): string[] {
      return store.turnTabs.map(({ path }) => path)
    }

    it('keeps a turn on its tab while it moves to the background and back', () => {
      openTab('workflows/a.json')
      const store = storeWithTurnOn(knownTab('workflows/a.json'), true)
      expect(store.activeTurnTabPath).toBeNull()
      expect(store.turnTabs).toEqual([
        { path: 'workflows/a.json', awaitingApproval: false },
      ])

      store.setThreadId('th')
      store.hydrate([])
      store.resumeBackgroundTurn()

      expect(store.activeTurnTabPath).toBe('workflows/a.json')
      expect(store.turnTabs).toEqual([
        { path: 'workflows/a.json', awaitingApproval: false },
      ])
    })

    const recovered = (ending: 'completed' | 'failed') => (store: Store) =>
      store.settleTurn({ threadId: 'th', messageId: T1 }, undefined, ending)

    const endings = [
      {
        ending: 'its done frame',
        open: (store: Store) => store.ingest(done('t1')),
        background: (store: Store) => store.ingest(done('t1')),
        completes: true,
      },
      {
        ending: 'a completed recovery',
        open: recovered('completed'),
        background: recovered('completed'),
        completes: true,
      },
      {
        ending: 'a failed recovery',
        open: recovered('failed'),
        background: recovered('failed'),
        completes: false,
      },
      {
        ending: 'a malformed done frame',
        open: (store: Store) => store.abortActiveTurn(),
        background: (store: Store) => store.settleBackgroundTurn(T1),
        completes: false,
      },
      {
        ending: 'the session stopping',
        open: (store: Store) => store.abortActiveTurn(),
        background: (store: Store) => store.dropBackgroundTurns(),
        completes: false,
      },
    ]

    it.for(
      endings.flatMap((row) =>
        (['open', 'background'] as const).map((chat) => ({
          ...row,
          chat,
          end: row[chat],
        })),
      ),
    )(
      'ends a $chat turn through $ending (completed: $completes)',
      ({ chat, end, completes }) => {
        openTab('workflows/a.json')
        const store = storeWithTurnOn(
          knownTab('workflows/a.json'),
          chat === 'background',
        )
        const completed = completedTabs(store)

        end(store)

        expect(store.turnTabs).toEqual([])
        expect(completed).toEqual(completes ? ['workflows/a.json'] : [])
      },
    )

    it('keeps a known tab when a refetch re-adopts the same live turn', () => {
      openTab('workflows/a.json')
      openTab('workflows/b.json')
      const store = storeWithTurnOn(knownTab('workflows/a.json'), false)
      store.moveTurnToTab(T1, 'workflows/b.json')

      store.hydrate([
        historyRow(1, 'user', 'turn-1', 'go', 'u1'),
        {
          ...historyRow(2, 'assistant', 'turn-1', '', 't1'),
          status: 'streaming',
        },
      ])

      expect(store.activeTurnId).toBe(T1)
      expect(spinningPaths(store)).toEqual(['workflows/b.json'])
    })

    it('reports a background turn as completed once when its done frame repeats', () => {
      openTab('workflows/a.json')
      const store = storeWithTurnOn(knownTab('workflows/a.json'), true)
      const completed = completedTabs(store)

      store.ingest(done('t1'))
      store.ingest(done('t1'))

      expect(completed).toEqual(['workflows/a.json'])
    })

    it.for([false, true])(
      'stops awaiting approval once the ask is being answered (stashed: %s)',
      (stashed) => {
        openTab('workflows/a.json')
        const store = storeWithTurnOn(knownTab('workflows/a.json'), stashed)

        store.ingest(runApproval('t1', 'ask-1'))
        expect(store.turnTabs).toEqual([
          { path: 'workflows/a.json', awaitingApproval: true },
        ])

        store.setAskAnswering('ask-1', true)
        expect(store.turnTabs).toEqual([
          { path: 'workflows/a.json', awaitingApproval: false },
        ])

        store.setAskAnswering('ask-1', false)
        expect(store.turnTabs).toEqual([
          { path: 'workflows/a.json', awaitingApproval: true },
        ])

        store.retireAsk('ask-1', { status: 'retired' }, 'th')
        expect(store.turnTabs).toEqual([
          { path: 'workflows/a.json', awaitingApproval: false },
        ])
      },
    )

    it.for([false, true])(
      'lists pending asks, including one being answered, until retired (stashed: %s)',
      (stashed) => {
        openTab('workflows/a.json')
        const store = storeWithTurnOn(knownTab('workflows/a.json'), stashed)

        store.ingest(runApproval('t1', 'ask-1'))
        expect(store.pendingAskIds).toEqual(['ask-1'])

        store.setAskAnswering('ask-1', true)
        expect(store.pendingAskIds).toEqual(['ask-1'])

        store.setAskAnswering('ask-1', false)
        store.retireAsk('ask-1', { status: 'retired' }, 'th')
        expect(store.pendingAskIds).toEqual([])
      },
    )

    it('lists a background question again when recovery confirms it is still pending', () => {
      openTab('workflows/a.json')
      const store = storeWithTurnOn(knownTab('workflows/a.json'), true)
      store.ingest(
        runApproval('t1', 'ask-1', {
          kind: 'ask_user',
          prompt: 'Allow network access to github.com?',
          options: [
            { id: 'allow', label: 'Allow' },
            { id: 'deny', label: 'Deny' },
          ],
        }),
      )
      store.retireAsk('ask-1', { status: 'retired' }, 'th', false)
      expect(store.pendingAskIds).toEqual([])

      store.confirmAskPending('ask-1', 'th')

      expect(store.pendingAskIds).toEqual(['ask-1'])
    })

    const pendingAsks = [
      {
        kind: 'ask_user',
        stashed: false,
        overrides: {
          kind: 'ask_user',
          prompt: 'Allow network access to github.com?',
          options: [
            { id: 'allow', label: 'Allow' },
            { id: 'deny', label: 'Deny' },
          ],
        },
      },
      {
        kind: 'ask_user',
        stashed: true,
        overrides: {
          kind: 'ask_user',
          prompt: 'Allow network access to github.com?',
          options: [
            { id: 'allow', label: 'Allow' },
            { id: 'deny', label: 'Deny' },
          ],
        },
      },
      {
        kind: 'delete_approval',
        stashed: false,
        overrides: {
          kind: 'delete_approval',
          prompt: 'Delete 1 node you added?',
          options: [
            { id: 'delete', label: 'Delete' },
            { id: 'keep', label: 'Keep' },
          ],
          context: {
            action: 'delete_nodes',
            nodes: [{ id: '7', title: 'Load Video' }],
          },
        },
      },
    ]

    it.for(pendingAsks)(
      'awaits approval for a $kind card until it is answered (stashed: $stashed)',
      ({ stashed, overrides }) => {
        openTab('workflows/a.json')
        const store = storeWithTurnOn(knownTab('workflows/a.json'), stashed)

        store.ingest(runApproval('t1', 'ask-1', overrides))
        expect(store.turnTabs).toEqual([
          { path: 'workflows/a.json', awaitingApproval: true },
        ])
        expect(store.awaitingApproval).toBe(true)

        store.setAskAnswering('ask-1', true)
        expect(store.awaitingApproval).toBe(false)
        expect(store.turnTabs).toEqual([
          { path: 'workflows/a.json', awaitingApproval: false },
        ])
      },
    )

    it.for([
      { turn: 'live', stashed: false },
      { turn: 'stashed', stashed: true },
    ])(
      'stops awaiting approval when the asking turn ends ($turn turn)',
      ({ stashed }) => {
        openTab('workflows/a.json')
        const store = storeWithTurnOn(knownTab('workflows/a.json'), stashed)
        store.ingest(runApproval('t1', 'ask-1'))

        store.ingest(done('t1'))

        expect(store.awaitingApproval).toBe(false)
      },
    )

    it('keeps awaiting approval while an earlier background chat still waits', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.startTurn(T1)
      store.ingest(runApproval('t1', 'ask-1'))
      store.stashActiveTurn()
      store.startTurn(T2)
      store.ingest(runApproval('t2', 'ask-2'))
      store.stashActiveTurn()
      store.setThreadId('th-other')
      store.hydrate([])

      store.retireAsk('ask-2', { status: 'retired' }, 'th')
      expect(store.awaitingApproval).toBe(true)

      store.retireAsk('ask-1', { status: 'retired' }, 'th')
      expect(store.awaitingApproval).toBe(false)
    })

    it.for([
      { turn: 'live', stashed: false },
      { turn: 'stashed', stashed: true },
    ])(
      'awaits approval for a turn whose tab is not open ($turn turn)',
      ({ stashed }) => {
        const store = storeWithTurnOn({ status: 'none' }, stashed)

        store.ingest(runApproval('t1', 'ask-1'))

        expect(store.turnTabs).toEqual([])
        expect(store.awaitingApproval).toBe(true)

        store.retireAsk('ask-1', { status: 'retired' }, 'th')
        expect(store.awaitingApproval).toBe(false)
      },
    )

    it.for([false, true])(
      'follows the tab of a live turn through a move, a rename and a close (stashed: %s)',
      async (stashed) => {
        openTab('workflows/a.json')
        const other = openTab('workflows/b.json')
        const store = storeWithTurnOn(knownTab('workflows/a.json'), stashed)
        const workflowStore = useWorkflowStore()

        store.moveTurnToTab(T1, 'workflows/b.json')
        expect(spinningPaths(store)).toEqual(['workflows/b.json'])

        await workflowStore.renameWorkflow(other, 'workflows/renamed.json')
        expect(spinningPaths(store)).toEqual(['workflows/renamed.json'])

        await workflowStore.closeWorkflow(other)
        expect(spinningPaths(store)).toEqual([])
      },
    )

    const adoptions: { tab: TurnTab; before: string[]; after: string[] }[] = [
      { tab: { status: 'unknown' }, before: [], after: ['workflows/b.json'] },
      {
        tab: { status: 'guessed', workflowInstanceId: 'workflows/a.json' },
        before: ['workflows/a.json'],
        after: ['workflows/b.json'],
      },
      {
        tab: { status: 'known', workflowInstanceId: 'workflows/a.json' },
        before: ['workflows/a.json'],
        after: ['workflows/a.json'],
      },
      { tab: { status: 'none' }, before: [], after: [] },
    ]

    it.for(
      adoptions.flatMap((row) =>
        [false, true].map((stashed) => ({ ...row, stashed })),
      ),
    )(
      "adopts the thread's workflow tab for a $tab.status tab (stashed: $stashed)",
      ({ tab, before, after, stashed }) => {
        openTab('workflows/a.json')
        openTab('workflows/b.json')
        const store = storeWithTurnOn(tab, stashed)
        expect(spinningPaths(store)).toEqual(before)

        store.adoptThreadTab('th', 'workflows/b.json')

        expect(spinningPaths(store)).toEqual(after)
      },
    )
  })

  describe('pending sends and background acceptance (PR 0)', () => {
    it('tracks pending sends per origin, appends them after settled entries, and clears on take', () => {
      const store = useAgentConversationStore()
      const blankOrigin = store.currentOrigin()
      expect(blankOrigin.kind).toBe('blank')

      store.startPendingSend({
        clientMessageId: 'cm-blank',
        text: 'hello blank',
        attachments: [],
        tags: [],
        workflowReferences: [],
      })

      expect(store.hasSendingPendingSend).toBe(true)
      expect(store.hasSendingForOrigin(blankOrigin)).toBe(true)
      expect(store.entries).toMatchObject([
        {
          id: 'cm-blank',
          role: 'user',
          text: 'hello blank',
          pending: { clientMessageId: 'cm-blank', status: 'sending' },
        },
      ])

      store.reset()
      expect(store.isOriginOnScreen(blankOrigin)).toBe(false)
      expect(store.hasSendingPendingSend).toBe(false)
      expect(store.hasSendingForOrigin(blankOrigin)).toBe(true)
      expect(store.entries).toEqual([])

      expect(
        store.failPendingSend('cm-blank', {
          kind: 'network',
          message: 'offline',
        }),
      ).toBe(true)
      expect(store.hasSendingForOrigin(blankOrigin)).toBe(false)
      expect(store.getPendingSend('cm-blank')).toMatchObject({
        status: 'failed',
        failure: { kind: 'network', message: 'offline' },
      })
      expect(store.takePendingSend('cm-blank')?.clientMessageId).toBe(
        'cm-blank',
      )
      expect(store.getPendingSend('cm-blank')).toBeUndefined()
    })

    it('only adopts certain failed sends from the accepted blank chat, preserves chronology, and clears preceding order on retry', () => {
      const store = useAgentConversationStore()
      const blankOrigin = store.currentOrigin()
      expect(blankOrigin.kind).toBe('blank')

      for (const [clientMessageId, workspaceId] of [
        ['cm-certain', 'ws-a'],
        ['cm-uncertain', 'ws-a'],
        ['cm-sending', 'ws-a'],
        ['cm-other-workspace', 'ws-b'],
      ] as const) {
        store.startPendingSend({
          clientMessageId,
          text: clientMessageId,
          attachments: [],
          tags: [],
          workflowReferences: [],
          workspaceId,
        })
      }
      store.failPendingSend('cm-certain', {
        kind: 'request',
        message: 'Rejected',
      })
      store.failPendingSend('cm-uncertain', {
        kind: 'network',
        message: 'Connection lost',
        uncertain: true,
      })
      store.failPendingSend('cm-other-workspace', {
        kind: 'request',
        message: 'Rejected',
      })

      const boundEvents: Array<{
        clientMessageIds: readonly string[]
        threadId: string
        acceptedTurnId: string
      }> = []
      store.onBlankChatFailuresBound((event) => {
        boundEvents.push(event)
      })

      store.bindCertainBlankChatFailures(
        blankOrigin.kind === 'blank' ? blankOrigin.blankChatId : '',
        'th-accepted',
        toTurnId('turn-accepted'),
        'ws-a',
      )

      expect(boundEvents).toEqual([
        {
          clientMessageIds: ['cm-certain'],
          threadId: 'th-accepted',
          acceptedTurnId: 'turn-accepted',
        },
      ])

      expect(store.getPendingSend('cm-certain')).toMatchObject({
        origin: { kind: 'thread', threadId: 'th-accepted' },
        precedesThreadTranscript: true,
        knownTurnIdsAtSend: new Set(['turn-accepted']),
      })
      for (const clientMessageId of [
        'cm-uncertain',
        'cm-sending',
        'cm-other-workspace',
      ]) {
        expect(store.getPendingSend(clientMessageId)?.origin).toEqual(
          blankOrigin,
        )
      }

      store.setThreadId('th-accepted')
      store.hydrate([
        historyRow(1, 'user', 'turn-accepted', 'Accepted', 'user-accepted'),
        historyRow(
          2,
          'assistant',
          'turn-accepted',
          'Response',
          'assistant-accepted',
        ),
      ])
      expect(store.entries.map(({ id }) => id)).toEqual([
        'cm-certain',
        'turn-accepted',
        'turn-accepted',
      ])

      const retried = store.retryPendingSend('cm-certain', 'cm-certain-retry')
      expect(retried).toMatchObject({
        clientMessageId: 'cm-certain-retry',
        status: 'sending',
        knownTurnIdsAtSend: new Set(['turn-accepted']),
      })
      expect(retried?.precedesThreadTranscript).toBeUndefined()
      expect(store.entries.map(({ id }) => id)).toEqual([
        'turn-accepted',
        'turn-accepted',
        'cm-certain-retry',
      ])
    })

    it('does not leak another open thread turns into knownTurnIdsAtSend during background blank-chat adoption', () => {
      const store = useAgentConversationStore()
      const blankOrigin = store.currentOrigin()
      expect(blankOrigin.kind).toBe('blank')
      store.startPendingSend({
        clientMessageId: 'cm-certain-bg',
        text: 'Failed before switch',
        attachments: [],
        tags: [],
        workflowReferences: [],
        workspaceId: 'ws-a',
      })
      store.failPendingSend('cm-certain-bg', {
        kind: 'request',
        message: 'Rejected',
      })

      store.setThreadId('th-other')
      store.hydrate([
        historyRow(1, 'user', 'turn-other', 'Other prompt', 'u-other'),
        historyRow(2, 'assistant', 'turn-other', 'Other reply', 'a-other'),
      ])

      store.bindCertainBlankChatFailures(
        blankOrigin.kind === 'blank' ? blankOrigin.blankChatId : '',
        'th-adopted-bg',
        toTurnId('turn-adopted'),
        'ws-a',
      )

      expect(store.getPendingSend('cm-certain-bg')?.knownTurnIdsAtSend).toEqual(
        new Set(['turn-adopted']),
      )
    })

    it('orders earlier failures before and later failures after the accepted transcript', () => {
      const store = useAgentConversationStore()
      const blankOrigin = store.currentOrigin()
      expect(blankOrigin.kind).toBe('blank')

      store.startPendingSend({
        clientMessageId: 'cm-before',
        text: 'Failed earlier',
        attachments: [],
        tags: [],
        workflowReferences: [],
        workspaceId: 'ws-a',
      })
      store.failPendingSend('cm-before', {
        kind: 'request',
        message: 'Rejected earlier',
      })

      store.startPendingSend({
        clientMessageId: 'cm-accepted',
        text: 'Accepted starter',
        attachments: [],
        tags: [],
        workflowReferences: [],
        workspaceId: 'ws-a',
      })

      store.startPendingSend({
        clientMessageId: 'cm-after',
        text: 'Busy while starter in flight',
        attachments: [],
        tags: [],
        workflowReferences: [],
        workspaceId: 'ws-a',
      })
      store.failPendingSend('cm-after', {
        kind: 'request',
        message: 'A message is already being sent',
      })

      const taken = store.takePendingSend('cm-accepted')

      store.bindCertainBlankChatFailures(
        blankOrigin.kind === 'blank' ? blankOrigin.blankChatId : '',
        'th-ordered',
        toTurnId('turn-accepted'),
        'ws-a',
        taken?.createdOrder,
      )

      expect(store.getPendingSend('cm-before')?.precedesThreadTranscript).toBe(
        true,
      )
      expect(
        store.getPendingSend('cm-after')?.precedesThreadTranscript,
      ).toBeUndefined()

      store.setThreadId('th-ordered')
      store.hydrate([
        historyRow(
          1,
          'user',
          'turn-accepted',
          'Accepted starter',
          'user-accepted',
        ),
        historyRow(
          2,
          'assistant',
          'turn-accepted',
          'Response',
          'assistant-accepted',
        ),
      ])
      expect(store.entries.map(({ id }) => id)).toEqual([
        'cm-before',
        'turn-accepted',
        'turn-accepted',
        'cm-after',
      ])
    })

    it('batch-adopts multiple blank-chat failures in order and deletes an adopted failure without disturbing the thread', () => {
      const store = useAgentConversationStore()
      const blankOrigin = store.currentOrigin()
      expect(blankOrigin.kind).toBe('blank')

      for (const [id, text] of [
        ['cm-fail-1', 'First failure'],
        ['cm-fail-2', 'Second failure'],
      ] as const) {
        store.startPendingSend({
          clientMessageId: id,
          text,
          attachments: [],
          tags: [],
          workflowReferences: [],
          workspaceId: 'ws-a',
        })
        store.failPendingSend(id, {
          kind: 'request',
          message: 'Rejected',
        })
      }

      const accepted = store.startPendingSend({
        clientMessageId: 'cm-starter',
        text: 'Accepted starter',
        attachments: [],
        tags: [],
        workflowReferences: [],
        workspaceId: 'ws-a',
      })
      store.takePendingSend('cm-starter')

      const boundEvents: Array<{
        clientMessageIds: readonly string[]
        threadId: string
        acceptedTurnId: string
      }> = []
      store.onBlankChatFailuresBound((event) => {
        boundEvents.push(event)
      })

      store.bindCertainBlankChatFailures(
        blankOrigin.kind === 'blank' ? blankOrigin.blankChatId : '',
        'th-batch',
        toTurnId('turn-starter'),
        'ws-a',
        accepted.createdOrder,
      )

      expect(boundEvents).toEqual([
        {
          clientMessageIds: ['cm-fail-1', 'cm-fail-2'],
          threadId: 'th-batch',
          acceptedTurnId: 'turn-starter',
        },
      ])

      store.setThreadId('th-batch')
      store.hydrate([
        historyRow(
          1,
          'user',
          'turn-starter',
          'Accepted starter',
          'user-starter',
        ),
        historyRow(
          2,
          'assistant',
          'turn-starter',
          'Response',
          'assistant-starter',
        ),
      ])
      expect(store.entries.map(({ id }) => id)).toEqual([
        'cm-fail-1',
        'cm-fail-2',
        'turn-starter',
        'turn-starter',
      ])

      expect(store.takePendingSend('cm-fail-1')?.clientMessageId).toBe(
        'cm-fail-1',
      )
      expect(store.entries.map(({ id }) => id)).toEqual([
        'cm-fail-2',
        'turn-starter',
        'turn-starter',
      ])
    })

    it('registers a background turn directly and resumes without duplicating user rows', () => {
      const store = useAgentConversationStore()
      const turnId = toTurnId('msg-bg')
      store.startBackgroundTurn({
        threadId: 'th-bg',
        turnId,
        text: 'Build background',
        attachments: [],
        tags: [],
        workflowReferences: [],
        tab: { status: 'unknown' },
      })

      expect(store.threadId).toBeNull()
      expect(store.entries).toEqual([])
      expect(store.liveTurns()).toEqual([
        { threadId: 'th-bg', messageId: turnId },
      ])

      store.setThreadId('th-bg')
      store.hydrate([
        {
          id: 'u-row',
          thread_id: 'th-bg',
          turn_id: 'msg-bg',
          seq: 1,
          role: 'user',
          content: { text: 'Build background' },
          status: 'complete',
          created_at: '2026-11-18T00:00:00Z',
        },
      ])
      store.resumeBackgroundTurn()

      expect(
        store.entries.filter((entry) => entry.role === 'user'),
      ).toHaveLength(1)
      expect(store.activeTurnId).toBe(turnId)
    })

    it('retries a failed pending send in place without moving it to the end and marks paywall pending sends resolved', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th-1')
      store.startPendingSend({
        clientMessageId: 'cm-1',
        text: 'first',
        attachments: [],
        tags: [],
        workflowReferences: [],
      })
      store.startPendingSend({
        clientMessageId: 'cm-2',
        text: 'second',
        attachments: [],
        tags: [],
        workflowReferences: [],
      })
      vi.useFakeTimers()
      vi.setSystemTime(1_700_000_000_000)
      try {
        store.failPendingSend('cm-1', {
          kind: 'paywall',
          message: 'no credits',
        })
        store.failPendingSend('cm-2', {
          kind: 'retry_after',
          message: 'wait',
          retryAfterSeconds: 10,
        })

        expect(store.entries[0]).toMatchObject({
          id: 'cm-1',
          pending: { paywallResolved: false },
        })
        expect(store.getPendingSend('cm-2')?.failure?.retryAtMs).toBe(
          1_700_000_010_000,
        )
      } finally {
        vi.useRealTimers()
      }

      store.resolvePaywalls()
      expect(store.entries[0]).toMatchObject({
        id: 'cm-1',
        pending: { paywallResolved: true },
      })

      const retried = store.retryPendingSend('cm-1', 'cm-1-retry')
      expect(retried).toMatchObject({
        clientMessageId: 'cm-1-retry',
        status: 'sending',
      })
      expect(retried?.failure).toBeUndefined()
      expect(store.getPendingSend('cm-1')).toBeUndefined()
      expect(store.entries.map((entry) => entry.id)).toEqual([
        'cm-1-retry',
        'cm-2',
      ])
    })

    it('restores a settled background turn reply when hydrate returns an empty streaming row sharing turnId (O0-07)', () => {
      const store = useAgentConversationStore()
      const turnId = toTurnId('msg-bg')
      store.startBackgroundTurn({
        threadId: 'th',
        turnId,
        text: 'Background prompt',
        tab: { status: 'unknown' },
      })
      store.ingest(delta('msg-bg', 'Background reply'))
      store.ingest(done('msg-bg'))

      store.setThreadId('th')
      store.hydrate([
        historyRow(1, 'user', 'msg-bg', 'Background prompt', 'u-bg'),
        {
          ...historyRow(2, 'assistant', 'msg-bg', '', 'msg-bg'),
          content: {},
          status: 'streaming',
        },
      ])
      store.resumeBackgroundTurn()

      expect(store.entries).toMatchObject([
        { role: 'user', text: 'Background prompt' },
        {
          role: 'assistant',
          id: 'msg-bg',
          streaming: false,
          parts: [{ type: 'text', text: 'Background reply', state: 'done' }],
        },
      ])
    })

    it('keeps a resolved pending paywall across reset and hydrate until retried', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th-pay')
      store.startPendingSend({
        clientMessageId: 'cm-pay',
        text: 'paywall prompt',
        attachments: [],
        tags: [],
        workflowReferences: [],
      })
      store.failPendingSend('cm-pay', {
        kind: 'paywall',
        message: 'no credits',
      })
      store.resolvePaywalls()
      expect(store.entries[0]).toMatchObject({
        id: 'cm-pay',
        pending: { paywallResolved: true },
      })

      store.reset()
      store.setThreadId('th-pay')
      store.hydrate([])

      expect(store.entries[0]).toMatchObject({
        id: 'cm-pay',
        pending: { paywallResolved: true },
      })

      store.retryPendingSend('cm-pay', 'cm-pay-retry')
      store.failPendingSend('cm-pay-retry', {
        kind: 'paywall',
        message: 'still out',
      })
      expect(store.entries[0]).toMatchObject({
        id: 'cm-pay-retry',
        pending: { paywallResolved: false },
      })
    })

    it('restores background user tags and attachments even when history already holds the text', () => {
      const store = useAgentConversationStore()
      store.startBackgroundTurn({
        threadId: 'th',
        turnId: toTurnId('msg-bg-meta'),
        text: 'Tag prompt',
        attachments: [{ name: 'ref.png', kind: 'image' }],
        tags: ['KSampler #1'],
        tab: { status: 'unknown' },
      })

      store.setThreadId('th')
      store.hydrate([
        historyRow(1, 'user', 'msg-bg-meta', 'Tag prompt', 'u-meta'),
        {
          ...historyRow(2, 'assistant', 'msg-bg-meta', '', 'msg-bg-meta'),
          content: {},
          status: 'streaming',
        },
      ])
      store.resumeBackgroundTurn()

      expect(store.entries[0]).toMatchObject({
        role: 'user',
        text: 'Tag prompt',
        attachments: [{ name: 'ref.png', kind: 'image' }],
        tags: ['KSampler #1'],
      })
    })

    it('drops failed cross-workspace pending sends across blank and thread origins while preserving sending entries and excluded entries', () => {
      const store = useAgentConversationStore()
      const blankId = store.activeBlankChatId
      expect(blankId).toBeTruthy()
      store.startPendingSend({
        clientMessageId: 'cm-ws-a-blank',
        text: 'Blank in A',
        attachments: [],
        tags: [],
        workflowReferences: [],
        workspaceId: 'ws-a',
      })
      store.failPendingSend('cm-ws-a-blank', {
        kind: 'network',
        message: 'Failed',
      })
      store.setThreadId('th-ws-a')
      store.startPendingSend({
        clientMessageId: 'cm-ws-a-thread',
        text: 'Thread in A',
        attachments: [],
        tags: [],
        workflowReferences: [],
        workspaceId: 'ws-a',
      })
      store.failPendingSend('cm-ws-a-thread', {
        kind: 'network',
        message: 'Failed',
      })
      store.startPendingSend({
        clientMessageId: 'cm-ws-a-in-flight',
        text: 'Still sending in A',
        attachments: [],
        tags: [],
        workflowReferences: [],
        workspaceId: 'ws-a',
      })
      store.markPendingSendStopped(
        { kind: 'thread', threadId: 'th-ws-a' },
        'button',
      )
      store.startPendingSend({
        clientMessageId: 'cm-ws-b-held',
        text: 'Held in A during switch',
        attachments: [],
        tags: [],
        workflowReferences: [],
        workspaceId: 'ws-a',
      })
      store.failPendingSend('cm-ws-b-held', {
        kind: 'network',
        message: 'Failed',
      })
      store.startPendingSend({
        clientMessageId: 'cm-ws-b-stay',
        text: 'Already in B',
        attachments: [],
        tags: [],
        workflowReferences: [],
        workspaceId: 'ws-b',
      })
      store.failPendingSend('cm-ws-b-stay', {
        kind: 'network',
        message: 'Failed',
      })

      const dropped = store.discardPendingSendsOutsideWorkspace(
        'ws-b',
        'cm-ws-b-held',
      )

      expect(dropped).toEqual(['cm-ws-a-blank', 'cm-ws-a-thread'])
      expect(store.hasPendingSendForBlankChat(blankId, 'ws-a')).toBe(false)
      expect(store.getPendingSend('cm-ws-a-blank')).toBeUndefined()
      expect(store.getPendingSend('cm-ws-a-thread')).toBeUndefined()
      expect(store.getPendingSend('cm-ws-a-in-flight')).toMatchObject({
        status: 'sending',
        stopRequested: { method: 'button' },
      })
      expect(store.getPendingSend('cm-ws-b-held')).toBeDefined()
      expect(store.getPendingSend('cm-ws-b-stay')).toBeDefined()
    })

    it('captures canvas baseline right before postTurn and keeps per-send canvas evidence across reset', () => {
      const store = useAgentConversationStore()
      let outcomeCount = 1
      store.setCanvasSyncGate(
        () => 'awaiting',
        () => outcomeCount,
      )
      store.startPendingSend({
        clientMessageId: 'cm-canvas',
        text: 'Canvas send',
        attachments: [],
        tags: [],
        workflowReferences: [],
      })
      expect(
        store.getPendingSend('cm-canvas')?.canvasOutcomeAtStart,
      ).toBeUndefined()

      store.notifyCanvasCaughtUp({
        workflowId: 'wf-before',
        opIds: ['op-before'],
        isLive: true,
      })
      expect(store.getPendingSend('cm-canvas')?.canvasEvidence).toBeUndefined()

      outcomeCount = 4
      store.capturePendingSendCanvasBaseline('cm-canvas')
      expect(store.getPendingSend('cm-canvas')?.canvasOutcomeAtStart).toBe(4)

      store.notifyCanvasCaughtUp({
        workflowId: 'wf-live',
        opIds: ['op-live'],
        isLive: true,
      })
      expect(store.getPendingSend('cm-canvas')?.canvasEvidence).toEqual([
        { workflowId: 'wf-live', opIds: ['op-live'], isLive: true },
      ])

      store.reset()
      expect(store.getPendingSend('cm-canvas')?.canvasOutcomeAtStart).toBe(4)
      expect(store.getPendingSend('cm-canvas')?.canvasEvidence).toEqual([
        { workflowId: 'wf-live', opIds: ['op-live'], isLive: true },
      ])
    })

    it('reconciles a failed pending send on hydrate once a new matching server user row appears without removing earlier-turn matches', () => {
      const store = useAgentConversationStore()
      const reconciled: string[][] = []
      const sub = store.onPendingSendsReconciled((ids) =>
        reconciled.push([...ids]),
      )
      store.setThreadId('th-dup')
      store.hydrate([
        historyRow(1, 'user', 'turn-1', 'Repeat prompt', 'u-1'),
        historyRow(2, 'assistant', 'turn-1', 'First reply', 'a-1'),
      ])

      store.startPendingSend({
        clientMessageId: 'cm-uncertain',
        text: 'Repeat prompt',
        attachments: [],
        tags: [],
        workflowReferences: [],
      })
      store.failPendingSend('cm-uncertain', {
        kind: 'request',
        message: 'uncertain',
        retryable: false,
        uncertain: true,
      })

      store.hydrate([
        historyRow(1, 'user', 'turn-1', 'Repeat prompt', 'u-1'),
        historyRow(2, 'assistant', 'turn-1', 'First reply', 'a-1'),
      ])
      expect(reconciled).toEqual([])
      expect(
        store.entries.filter((entry) => entry.role === 'user'),
      ).toHaveLength(2)

      store.hydrate([
        historyRow(1, 'user', 'turn-1', 'Repeat prompt', 'u-1'),
        historyRow(2, 'assistant', 'turn-1', 'First reply', 'a-1'),
        historyRow(3, 'user', 'turn-2', 'Repeat prompt', 'u-2'),
        historyRow(4, 'assistant', 'turn-2', 'Second reply', 'a-2'),
      ])
      expect(reconciled).toEqual([['cm-uncertain']])
      expect(store.getPendingSend('cm-uncertain')).toBeUndefined()
      expect(
        store.entries.filter((entry) => entry.role === 'user'),
      ).toHaveLength(2)
      sub.off()
    })

    it('matches each newly persisted server user turn against at most one failed pending send', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th-once')
      store.hydrate([])

      store.startPendingSend({
        clientMessageId: 'cm-first',
        text: 'Same text',
        attachments: [],
        tags: [],
        workflowReferences: [],
      })
      store.failPendingSend('cm-first', {
        kind: 'request',
        message: 'uncertain',
        retryable: false,
        uncertain: true,
      })
      store.startPendingSend({
        clientMessageId: 'cm-second',
        text: 'Same text',
        attachments: [],
        tags: [],
        workflowReferences: [],
      })
      store.failPendingSend('cm-second', {
        kind: 'request',
        message: 'uncertain',
        retryable: false,
        uncertain: true,
      })

      store.hydrate([
        historyRow(1, 'user', 'turn-1', 'Same text', 'u-1'),
        historyRow(2, 'assistant', 'turn-1', 'Reply', 'a-1'),
      ])

      expect(store.getPendingSend('cm-first')).toBeUndefined()
      expect(store.getPendingSend('cm-second')).toBeDefined()
      expect(
        store.entries.filter((entry) => entry.role === 'user'),
      ).toHaveLength(2)
    })

    it('leaves definitive failures and off-screen sends without knownTurnIdsAtSend untouched on hydrate', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th-def')
      store.hydrate([])

      store.startPendingSend({
        clientMessageId: 'cm-403',
        text: 'Rejected prompt',
        attachments: [],
        tags: [],
        workflowReferences: [],
      })
      store.failPendingSend('cm-403', {
        kind: 'request',
        message: 'Forbidden',
        retryable: false,
      })
      store.startPendingSend({
        clientMessageId: 'cm-offscreen',
        origin: { kind: 'thread', threadId: 'th-other' },
        text: 'Other thread prompt',
        attachments: [],
        tags: [],
        workflowReferences: [],
      })
      store.failPendingSend('cm-offscreen', {
        kind: 'request',
        message: 'uncertain',
        retryable: false,
        uncertain: true,
      })

      store.hydrate([
        historyRow(1, 'user', 'turn-1', 'Rejected prompt', 'u-1'),
        historyRow(2, 'assistant', 'turn-1', 'Reply', 'a-1'),
      ])
      expect(store.getPendingSend('cm-403')).toBeDefined()

      store.setThreadId('th-other')
      store.hydrate([
        historyRow(1, 'user', 'turn-old', 'Other thread prompt', 'u-old'),
      ])
      expect(store.getPendingSend('cm-offscreen')).toBeDefined()
    })

    it('reconciles an uncertain failed send whose current-workflow chip stayed inline in server text', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th-wf-chip')
      store.hydrate([])

      store.startPendingSend({
        clientMessageId: 'cm-wf-chip',
        text: ' make it blue',
        attachments: [],
        tags: [],
        workflowReferences: [
          { id: 'wf-current', name: 'Current', textOffset: 0 },
        ],
      })
      store.failPendingSend('cm-wf-chip', {
        kind: 'request',
        message: 'uncertain',
        retryable: false,
        uncertain: true,
      })

      store.hydrate([
        historyRow(
          1,
          'user',
          'turn-chip',
          '[Current](workflow://wf-current) make it blue',
          'u-chip',
        ),
      ])
      expect(store.getPendingSend('cm-wf-chip')).toBeUndefined()
      expect(
        store.entries.filter((entry) => entry.role === 'user'),
      ).toHaveLength(1)
    })

    it('tracks per-tab blank chat ids and discards only failed pending sends for an origin', () => {
      const store = useAgentConversationStore()
      store.adoptInitialBlankTab('tab-a')
      expect(store.activeBlankChatId).toBe('blank:tab-a')
      expect(store.currentOrigin()).toEqual({
        kind: 'blank',
        blankChatId: 'blank:tab-a',
      })

      store.startPendingSend({
        clientMessageId: 'cm-sending',
        text: 'still sending',
        attachments: [],
        tags: [],
        workflowReferences: [],
      })
      store.startPendingSend({
        clientMessageId: 'cm-failed',
        workspaceId: 'ws-a',
        text: 'failed',
        attachments: [],
        tags: [],
        workflowReferences: [],
      })
      store.failPendingSend('cm-failed', {
        kind: 'network',
        message: 'offline',
      })
      store.startPendingSend({
        clientMessageId: 'cm-failed-other-ws',
        origin: { kind: 'blank', blankChatId: 'blank:tab-a' },
        workspaceId: 'ws-b',
        text: 'failed in workspace b',
        attachments: [],
        tags: [],
        workflowReferences: [],
      })
      store.failPendingSend('cm-failed-other-ws', {
        kind: 'network',
        message: 'offline',
      })
      store.startPendingSend({
        clientMessageId: 'cm-failed-b',
        origin: { kind: 'blank', blankChatId: 'blank:tab-b' },
        workspaceId: 'ws-a',
        text: 'failed on tab b',
        attachments: [],
        tags: [],
        workflowReferences: [],
      })
      store.failPendingSend('cm-failed-b', {
        kind: 'network',
        message: 'offline',
      })

      expect(
        store.hasPendingSendForOrigin({
          kind: 'blank',
          blankChatId: 'blank:tab-a',
        }),
      ).toBe(true)
      expect(
        store.discardFailedPendingSends(
          {
            kind: 'blank',
            blankChatId: 'blank:tab-a',
          },
          'ws-a',
        ),
      ).toEqual(['cm-failed'])
      expect(store.getPendingSend('cm-failed')).toBeUndefined()
      expect(store.getPendingSend('cm-sending')).toBeDefined()
      expect(store.getPendingSend('cm-failed-other-ws')).toBeDefined()
      expect(store.getPendingSend('cm-failed-b')).toBeDefined()

      store.reset('blank:tab-b')
      expect(store.activeBlankChatId).toBe('blank:tab-b')
      expect(store.getPendingSend('cm-failed-b')).toBeDefined()
      expect(store.entries.map((entry) => entry.role)).toEqual(['user'])
    })

    it('preserves user attachments, tags, and workflow references when stashing an active turn and keeps blob previews alive until released', () => {
      const revoke = vi
        .spyOn(URL, 'revokeObjectURL')
        .mockImplementation(() => {})
      const store = useAgentConversationStore()
      const attachments = [
        { name: 'cat.png', ref: 'cat.png', previewUrl: 'blob:stashed-cat' },
      ]
      const tags = ['KSampler']
      const workflowReferences = [{ id: 'wf-ref', name: 'Ref', textOffset: 0 }]

      store.setThreadId('th-stash')
      store.recordUser(
        T1,
        'use this node',
        attachments,
        tags,
        workflowReferences,
      )
      store.startTurn(T1)
      store.stashActiveTurn()
      store.reset('blank:other')

      expect(revoke).not.toHaveBeenCalledWith('blob:stashed-cat')

      store.setThreadId('th-stash')
      store.hydrate([])
      expect(revoke).not.toHaveBeenCalledWith('blob:stashed-cat')

      store.resumeBackgroundTurn()

      const userEntry = store.entries.find((entry) => entry.role === 'user')
      expect(userEntry).toMatchObject({
        text: 'use this node',
        attachments,
        tags,
        workflowReferences,
      })

      store.stashActiveTurn()
      store.reset('blank:after')
      expect(revoke).not.toHaveBeenCalledWith('blob:stashed-cat')

      store.dropBackgroundTurns()
      expect(revoke).toHaveBeenCalledWith('blob:stashed-cat')
      revoke.mockRestore()
    })

    it('revokes a stashed blob preview when a settled background turn is retired by a persisted transcript copy', () => {
      const revoke = vi
        .spyOn(URL, 'revokeObjectURL')
        .mockImplementation(() => {})
      const store = useAgentConversationStore()
      store.setThreadId('th-retire')
      store.recordUser(
        T1,
        'with image',
        [{ name: 'cat.png', ref: 'cat.png', previewUrl: 'blob:persisted-cat' }],
        [],
        [],
      )
      store.startTurn(T1)
      store.stashActiveTurn()
      store.ingest({
        type: 'agent_message_done',
        data: { thread_id: 'th-retire', message_id: T1 },
      })
      store.reset('blank:other')
      expect(revoke).not.toHaveBeenCalledWith('blob:persisted-cat')

      store.setThreadId('th-retire')
      store.hydrate([
        {
          id: 'u-1',
          thread_id: 'th-retire',
          turn_id: T1,
          seq: 1,
          role: 'user',
          status: 'complete',
          content: {
            text: 'with image',
            attachments: [{ filename: 'cat.png', type: 'input' }],
          },
        },
        {
          id: T1,
          thread_id: 'th-retire',
          turn_id: T1,
          seq: 2,
          role: 'assistant',
          status: 'complete',
          content: { text: 'done' },
        },
      ])
      store.resumeBackgroundTurn()

      expect(revoke).toHaveBeenCalledWith('blob:persisted-cat')
      revoke.mockRestore()
    })

    it('keeps an off-screen accepted turn blob preview alive after the composer releases it, until the resumed turn is reset', () => {
      vi.spyOn(URL, 'createObjectURL').mockReturnValueOnce('blob:background')
      const revoke = vi
        .spyOn(URL, 'revokeObjectURL')
        .mockImplementation(() => {})
      const preview = createSharedObjectUrl(new Blob())
      const store = useAgentConversationStore()
      const turnId = toTurnId('msg-bg-blob')
      store.startBackgroundTurn({
        threadId: 'th-bg-blob',
        turnId,
        text: 'with image',
        attachments: [{ name: 'cat.png', ref: 'cat.png', previewUrl: preview }],
        tab: { status: 'unknown' },
      })
      releaseSharedObjectUrl(preview)
      expect(revoke).not.toHaveBeenCalled()

      store.setThreadId('th-bg-blob')
      store.hydrate([])
      store.resumeBackgroundTurn()
      expect(revoke).not.toHaveBeenCalled()
      expect(
        store.entries.find((entry) => entry.role === 'user'),
      ).toMatchObject({ attachments: [{ previewUrl: 'blob:background' }] })

      store.reset()
      expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:background')
    })

    it('holds only the played blob of an off-screen video turn and releases it when the chat is deleted mid-turn', () => {
      vi.spyOn(URL, 'createObjectURL')
        .mockReturnValueOnce('blob:clip')
        .mockReturnValueOnce('blob:clip-thumb')
      const revoke = vi
        .spyOn(URL, 'revokeObjectURL')
        .mockImplementation(() => {})
      const media = createSharedObjectUrl(new Blob())
      const thumbnail = createSharedObjectUrl(new Blob())
      const store = useAgentConversationStore()
      store.startBackgroundTurn({
        threadId: 'th-deleted-video',
        turnId: toTurnId('msg-deleted-video'),
        text: 'with video',
        attachments: [
          {
            name: 'clip.mp4',
            ref: 'clip.mp4',
            mediaUrl: media,
            previewUrl: thumbnail,
          },
        ],
        tab: { status: 'unknown' },
      })
      releaseSharedObjectUrl(media)
      releaseSharedObjectUrl(thumbnail)
      expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:clip-thumb')

      store.dropTurnsForThread('th-deleted-video')
      expect(revoke).toHaveBeenLastCalledWith('blob:clip')
    })

    it('releases a deleted chat blob that its background turn and pending send both reference', () => {
      vi.spyOn(URL, 'createObjectURL').mockReturnValueOnce('blob:shared')
      const revoke = vi
        .spyOn(URL, 'revokeObjectURL')
        .mockImplementation(() => {})
      const previewUrl = createSharedObjectUrl(new Blob())
      const attachments = [{ name: 'a.png', ref: 'a.png', previewUrl }]
      const store = useAgentConversationStore()
      store.startBackgroundTurn({
        threadId: 'th-deleted-shared',
        turnId: toTurnId('msg-deleted-shared'),
        text: 'running',
        attachments,
        tab: { status: 'unknown' },
      })
      store.startPendingSend({
        clientMessageId: 'cm-deleted-shared',
        origin: { kind: 'thread', threadId: 'th-deleted-shared' },
        text: 'queued',
        attachments,
        tags: [],
        workflowReferences: [],
      })
      releaseSharedObjectUrl(previewUrl)
      expect(revoke).not.toHaveBeenCalled()

      store.dropTurnsForThread('th-deleted-shared')
      expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:shared')
    })

    it('includes in-flight pending sends in turnTabs immediately, clears on failure, restores on retry, and tracks tab renames and closes', async () => {
      const workflowStore = useWorkflowStore()
      const tabA = fromPartial<LoadedComfyWorkflow>({
        instanceId: 'inst-a',
        path: 'workflows/a.json',
      })
      tabA.unload = vi.fn()
      tabA.rename = vi.fn(async (newPath: string) =>
        Object.assign(tabA, { path: newPath }),
      )
      workflowStore.attachWorkflow(tabA, 0)

      const store = useAgentConversationStore()
      store.startPendingSend({
        clientMessageId: 'cm-tab',
        text: 'hello',
        attachments: [],
        tags: [],
        workflowReferences: [],
        targetTabPath: 'workflows/a.json',
        tab: { status: 'known', workflowInstanceId: 'inst-a' },
      })
      expect(store.turnTabs).toEqual([
        { path: 'workflows/a.json', awaitingApproval: false },
      ])

      await workflowStore.renameWorkflow(tabA, 'workflows/a-saved.json')
      expect(store.turnTabs).toEqual([
        { path: 'workflows/a-saved.json', awaitingApproval: false },
      ])

      store.failPendingSend('cm-tab', {
        kind: 'network',
        message: 'offline',
      })
      expect(store.turnTabs).toEqual([])

      store.retryPendingSend('cm-tab', 'cm-tab-retry')
      expect(store.turnTabs).toEqual([
        { path: 'workflows/a-saved.json', awaitingApproval: false },
      ])

      store.takePendingSend('cm-tab-retry')
      expect(store.turnTabs).toEqual([])
    })

    it('resolves pending send tab from targetTabPath when tab is omitted and drops it when the tab closes', async () => {
      const workflowStore = useWorkflowStore()
      const tabA = fromPartial<LoadedComfyWorkflow>({
        instanceId: 'inst-path',
        path: 'workflows/path.json',
      })
      tabA.unload = vi.fn()
      workflowStore.attachWorkflow(tabA, 0)

      const store = useAgentConversationStore()
      store.startPendingSend({
        clientMessageId: 'cm-path',
        text: 'hello',
        attachments: [],
        tags: [],
        workflowReferences: [],
        targetTabPath: 'workflows/path.json',
      })
      expect(store.turnTabs).toEqual([
        { path: 'workflows/path.json', awaitingApproval: false },
      ])

      await workflowStore.closeWorkflow(tabA)
      expect(store.turnTabs).toEqual([])
    })

    it('resolves pending send tab from targetTabInstanceId when tab is omitted and tracks renames', async () => {
      const workflowStore = useWorkflowStore()
      const tabA = fromPartial<LoadedComfyWorkflow>({
        instanceId: 'inst-id-only',
        path: 'workflows/original.json',
      })
      tabA.unload = vi.fn()
      tabA.rename = vi.fn(async (newPath: string) =>
        Object.assign(tabA, { path: newPath }),
      )
      workflowStore.attachWorkflow(tabA, 0)

      const store = useAgentConversationStore()
      store.startPendingSend({
        clientMessageId: 'cm-inst-id',
        text: 'hello',
        attachments: [],
        tags: [],
        workflowReferences: [],
        targetTabPath: 'workflows/stale.json',
        targetTabInstanceId: 'inst-id-only',
      })
      expect(store.turnTabs).toEqual([
        { path: 'workflows/original.json', awaitingApproval: false },
      ])

      await workflowStore.renameWorkflow(tabA, 'workflows/renamed.json')
      expect(store.turnTabs).toEqual([
        { path: 'workflows/renamed.json', awaitingApproval: false },
      ])
    })

    it('does not duplicate or clear awaitingApproval when a live turn already covers the pending send tab', () => {
      const workflowStore = useWorkflowStore()
      const tabA = fromPartial<LoadedComfyWorkflow>({
        instanceId: 'inst-dup',
        path: 'workflows/dup.json',
      })
      workflowStore.attachWorkflow(tabA, 0)

      const store = useAgentConversationStore()
      store.setTurnTabResolver(() => ({
        status: 'known',
        workflowInstanceId: 'inst-dup',
      }))
      store.setThreadId('th-dup')
      store.startTurn(T1)
      store.ingest(runApproval('t1', 'turn-1:ask-1'))
      store.startPendingSend({
        clientMessageId: 'cm-dup',
        text: 'queued',
        attachments: [],
        tags: [],
        workflowReferences: [],
        tab: { status: 'known', workflowInstanceId: 'inst-dup' },
      })
      expect(store.turnTabs).toEqual([
        { path: 'workflows/dup.json', awaitingApproval: true },
      ])
    })

    function fillKnownChatCache(
      store: ReturnType<typeof useAgentConversationStore>,
      count: number,
    ): void {
      for (let i = 1; i <= count; i += 1) {
        const id = `th-other-${i}`
        store.setThreadId(id)
        const history: AgentMessages = [
          {
            ...historyRow(1, 'user', `turn-${i}`, `Prompt ${i}`, `u-${i}`),
            thread_id: id,
          },
        ]
        store.hydrate(history)
        store.recordHydratedChat(id, history)
      }
    }

    it('skips a chat with a live turn during known-chat eviction and keeps its stream and tab spinner intact', () => {
      const liveWorkflow = fromPartial<LoadedComfyWorkflow>({
        path: 'workflows/live.json',
        instanceId: 'workflow-live',
      })
      useWorkflowStore().attachWorkflow(liveWorkflow, 0)
      const store = useAgentConversationStore()
      store.setTurnTabResolver(() => ({
        status: 'known',
        workflowInstanceId: liveWorkflow.instanceId,
      }))

      store.setThreadId('th-live')
      const liveTurnId = toTurnId('msg-live')
      store.recordUser(liveTurnId, 'Keep streaming')
      store.startTurn(liveTurnId)
      store.recordAcceptedTurn({
        threadId: 'th-live',
        turnId: liveTurnId,
        createdHere: true,
        workflowId: 'wf-live',
        text: 'Keep streaming',
      })
      store.ingest(delta('msg-live', 'First part'))
      store.stashActiveTurn()

      fillKnownChatCache(store, 13)

      expect(store.isKnownChat('th-live')).toBe(true)
      expect(store.isKnownChat('th-other-1')).toBe(false)
      expect(store.isKnownChat('th-other-13')).toBe(true)
      expect(store.turnTabs).toEqual([
        { path: 'workflows/live.json', awaitingApproval: false },
      ])

      store.ingest(
        chat({
          type: 'agent_message_delta',
          data: {
            thread_id: 'th-live',
            message_id: 'msg-live',
            delta: ' + still alive',
          },
        }),
      )
      store.setThreadId('th-live')
      expect(store.hydrateKnownChat('th-live')).toBe(true)
      expect(store.isStreaming).toBe(true)
      expect(store.messages[0].parts).toEqual([
        { type: 'text', text: 'First part + still alive', state: 'streaming' },
      ])
      expect(store.turnTabs).toEqual([
        { path: 'workflows/live.json', awaitingApproval: false },
      ])
    })

    it('isolates known-chat snapshots from live streaming, retireAsk, reset, and active message mutations', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th')
      store.recordUser(T1, 'First prompt')
      store.startTurn(T1)
      store.ingest(delta('t1', 'Initial'))
      store.recordAcceptedTurn({
        threadId: 'th',
        turnId: T1,
        createdHere: true,
        text: 'First prompt',
      })
      store.stashActiveTurn()

      store.setThreadId('th')
      expect(store.hydrateKnownChat('th')).toBe(true)
      const resumedSnapshot = store.messages[0]
      expect(resumedSnapshot.parts).toEqual([
        { type: 'text', text: 'Initial', state: 'streaming' },
      ])

      store.ingest(delta('t1', ' + uncommitted'))
      store.ingest(runApproval('t1', 'ask-live'))
      store.retireAsk('ask-live', { status: 'closed' })
      store.reset()

      expect(resumedSnapshot.parts).toEqual([
        { type: 'text', text: 'Initial', state: 'streaming' },
      ])

      store.setThreadId('th')
      expect(store.hydrateKnownChat('th')).toBe(true)
      expect(store.messages[0]).not.toBe(resumedSnapshot)
      expect(store.messages[0].parts).not.toBe(resumedSnapshot.parts)
      expect(store.messages[0].streaming).toBe(false)
      expect(store.messages[0].parts).toEqual([
        { type: 'text', text: 'Initial', state: 'streaming' },
      ])
    })

    it('isolates settled known-chat snapshots across publishMessage and hydrateKnownChat in both directions', () => {
      const store = useAgentConversationStore()
      store.setCanvasSyncGate(() => 'awaiting')
      store.setThreadId('th')
      store.recordUser(T1, 'Run tool')
      store.startTurn(T1)
      store.recordAcceptedTurn({
        threadId: 'th',
        turnId: T1,
        createdHere: true,
        text: 'Run tool',
      })
      store.ingest(
        toolCall('t1', 'add_node', 'success', {
          workflow_id: 'wf',
          op_ids: ['op-1'],
        }),
      )
      store.ingest(delta('t1', 'Done'))
      store.ingest(runApproval('t1', 'ask-settled'))
      store.ingest(done('t1'))

      store.notifyCanvasCaughtUp(liveCanvasEvidence('wf', ['op-1']))
      const activeAfterPublish = store.messages[0]
      const textPart = activeAfterPublish.parts.find(
        (part) => part.type === 'text',
      )
      assert.exists(textPart)
      expect(textPart.text).toBe('Done')
      textPart.text = 'corrupted'
      activeAfterPublish.parts.push({
        type: 'text',
        text: 'extra',
        state: 'done',
      })

      store.reset()
      store.setThreadId('th')
      expect(store.hydrateKnownChat('th')).toBe(true)
      const hydrated = store.messages[0]
      expect(hydrated).not.toBe(activeAfterPublish)
      expect(hydrated.parts).not.toBe(activeAfterPublish.parts)
      expect(hydrated.parts).toMatchObject([
        {
          type: 'tool',
          name: 'add_node',
          state: 'done',
          canvasConfirmed: true,
        },
        { type: 'text', text: 'Done', state: 'done' },
        { type: 'runApproval', askId: 'ask-settled' },
      ])

      store.reset()
      store.retireAsk('ask-settled', { status: 'closed' }, 'th')
      expect(hydrated.parts).toMatchObject([
        {
          type: 'tool',
          name: 'add_node',
          state: 'done',
          canvasConfirmed: true,
        },
        { type: 'text', text: 'Done', state: 'done' },
        { type: 'runApproval', askId: 'ask-settled' },
      ])

      const hydratedTextPart = hydrated.parts.find(
        (part) => part.type === 'text',
      )
      assert.exists(hydratedTextPart)
      hydratedTextPart.text = 'mutated-after-hydrate'
      hydrated.parts.push({
        type: 'text',
        text: 'hydrated-extra',
        state: 'done',
      })

      store.setThreadId('th')
      expect(store.hydrateKnownChat('th')).toBe(true)
      expect(store.messages[0]).not.toBe(hydrated)
      expect(store.messages[0].parts).not.toBe(hydrated.parts)
      expect(store.messages[0].parts).toMatchObject([
        {
          type: 'tool',
          name: 'add_node',
          state: 'done',
          canvasConfirmed: true,
        },
        { type: 'text', text: 'Done', state: 'done' },
      ])
    })

    it('keeps an earlier live background turn routable when a second live turn takes the active slot on hydrateKnownChat', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th-multi')
      const firstTurn = toTurnId('msg-first')
      const secondTurn = toTurnId('msg-second')

      store.recordUser(firstTurn, 'First live prompt')
      store.startTurn(firstTurn)
      store.recordAcceptedTurn({
        threadId: 'th-multi',
        turnId: firstTurn,
        createdHere: true,
        text: 'First live prompt',
      })
      store.ingest(delta('msg-first', 'First partial'))
      store.stashActiveTurn()

      store.recordUser(secondTurn, 'Second live prompt')
      store.startTurn(secondTurn)
      store.recordAcceptedTurn({
        threadId: 'th-multi',
        turnId: secondTurn,
        createdHere: false,
        text: 'Second live prompt',
      })
      store.ingest(delta('msg-second', 'Second partial'))
      store.stashActiveTurn()

      store.setThreadId('th-multi')
      expect(store.hydrateKnownChat('th-multi')).toBe(true)
      expect(store.activeTurnId).toBe(secondTurn)
      expect(store.liveTurns().map((turn) => turn.messageId)).toEqual([
        secondTurn,
        firstTurn,
      ])

      store.ingest(
        chat({
          type: 'agent_message_delta',
          data: {
            thread_id: 'th-multi',
            message_id: 'msg-first',
            delta: ' + continued',
          },
        }),
      )
      store.ingest(
        chat({
          type: 'agent_message_done',
          data: { thread_id: 'th-multi', message_id: 'msg-first' },
        }),
      )

      expect(store.liveTurns().map((turn) => turn.messageId)).toEqual([
        secondTurn,
      ])
      store.stashActiveTurn()
      store.setThreadId('th-multi')
      expect(store.hydrateKnownChat('th-multi')).toBe(true)
      expect(store.messages[0].parts).toEqual([
        { type: 'text', text: 'First partial + continued', state: 'done' },
      ])
      expect(store.activeTurnId).toBe(secondTurn)
    })

    it('keeps a known chat blob preview alive when its settled background turn is retired and revokes it once reconciled', () => {
      const revoke = vi
        .spyOn(URL, 'revokeObjectURL')
        .mockImplementation(() => {})
      const store = useAgentConversationStore()
      const turnId = toTurnId('msg-known-bg')
      const attachments = [
        {
          name: 'cat.png',
          ref: 'cat.png',
          previewUrl: 'blob:known-bg-cat',
        },
      ]

      store.setThreadId('th-known-bg')
      store.recordUser(turnId, 'check this image', attachments, [], [])
      store.startTurn(turnId)
      store.recordAcceptedTurn({
        threadId: 'th-known-bg',
        turnId,
        createdHere: true,
        text: 'check this image',
        attachments,
      })
      store.stashActiveTurn()
      store.ingest(
        chat({
          type: 'agent_message_done',
          data: { thread_id: 'th-known-bg', message_id: turnId },
        }),
      )
      store.reset('blank:other')
      expect(revoke).not.toHaveBeenCalledWith('blob:known-bg-cat')

      store.setThreadId('th-known-bg')
      expect(store.hydrateKnownChat('th-known-bg')).toBe(true)
      expect(revoke).not.toHaveBeenCalledWith('blob:known-bg-cat')
      const userEntry = store.entries.find((entry) => entry.role === 'user')
      expect(
        userEntry?.role === 'user'
          ? userEntry.attachments?.[0]?.previewUrl
          : '',
      ).toBe('blob:known-bg-cat')

      const result = store.reconcileKnownChat(
        'th-known-bg',
        [
          {
            id: 'u-known-bg',
            thread_id: 'th-known-bg',
            turn_id: turnId,
            seq: 1,
            role: 'user',
            status: 'complete',
            content: { text: 'check this image' },
          },
          {
            id: turnId,
            thread_id: 'th-known-bg',
            turn_id: turnId,
            seq: 2,
            role: 'assistant',
            status: 'complete',
            content: { text: 'done' },
          },
        ],
        true,
      )
      expect(result.status).toBe('applied')
      expect(revoke).toHaveBeenCalledWith('blob:known-bg-cat')
      revoke.mockRestore()
    })

    it('enforces the 12-chat known-cache limit across live turns without dropping live background transports', () => {
      const store = useAgentConversationStore()

      for (let i = 1; i <= 13; i += 1) {
        const threadId = `th-live-${i}`
        const turnId = toTurnId(`msg-live-${i}`)
        store.setThreadId(threadId)
        store.recordUser(turnId, `Prompt ${i}`)
        store.startTurn(turnId)
        store.recordAcceptedTurn({
          threadId,
          turnId,
          createdHere: true,
          text: `Prompt ${i}`,
        })
        store.ingest(
          chat({
            type: 'agent_message_delta',
            data: {
              thread_id: threadId,
              message_id: turnId,
              delta: `Part ${i}`,
            },
          }),
        )
        store.stashActiveTurn()
      }

      expect(store.isKnownChat('th-live-1')).toBe(false)
      expect(store.isKnownChat('th-live-2')).toBe(true)
      expect(store.isKnownChat('th-live-13')).toBe(true)
      expect(store.liveTurns()).toHaveLength(13)

      store.ingest(
        chat({
          type: 'agent_message_delta',
          data: {
            thread_id: 'th-live-1',
            message_id: 'msg-live-1',
            delta: ' + more',
          },
        }),
      )
      store.setThreadId('th-live-1')
      store.hydrate([])
      store.resumeBackgroundTurn()
      expect(store.activeTurnId).toBe(toTurnId('msg-live-1'))
      expect(store.messages[0].parts).toEqual([
        { type: 'text', text: 'Part 1 + more', state: 'streaming' },
      ])
    })

    it('preserves reconciled turn aliases in pending sends when an off-screen warm prunes a local snapshot', () => {
      const store = useAgentConversationStore()
      const firstTurn = toTurnId('msg-1')

      store.setThreadId('th-alias')
      store.recordUser(firstTurn, 'Repeat')
      store.startTurn(firstTurn)
      store.recordAcceptedTurn({
        threadId: 'th-alias',
        turnId: firstTurn,
        createdHere: true,
        text: 'Repeat',
      })
      store.ingest(
        chat({
          type: 'agent_message_done',
          data: { thread_id: 'th-alias', message_id: firstTurn },
        }),
      )

      store.startPendingSend({
        clientMessageId: 'cm-repeat-2',
        origin: { kind: 'thread', threadId: 'th-alias' },
        rawText: 'Repeat',
        text: 'Repeat',
        attachments: [],
        sentAttachments: [],
        sentTags: [],
        tags: [],
        workflowReferences: [],
      })
      store.failPendingSend('cm-repeat-2', {
        kind: 'network',
        message: 'Network error',
        uncertain: true,
      })

      store.setThreadId('th-other')
      const warmHistory: AgentMessages = [
        {
          id: 'u-srv-1',
          thread_id: 'th-alias',
          turn_id: 'srv-1',
          seq: 1,
          role: 'user',
          status: 'complete',
          content: { text: 'Repeat' },
        },
        {
          id: 'msg-1',
          thread_id: 'th-alias',
          turn_id: 'srv-1',
          seq: 2,
          role: 'assistant',
          status: 'complete',
          content: { text: 'First reply' },
        },
      ]
      expect(
        store.reconcileKnownChat('th-alias', warmHistory, false).status,
      ).toBe('applied')

      store.setThreadId('th-alias')
      expect(store.hydrateKnownChat('th-alias')).toBe(true)
      expect(store.getPendingSend('cm-repeat-2')?.status).toBe('failed')

      const secondHistory: AgentMessages = [
        ...warmHistory,
        {
          id: 'u-srv-2',
          thread_id: 'th-alias',
          turn_id: 'srv-2',
          seq: 3,
          role: 'user',
          status: 'complete',
          content: { text: 'Repeat' },
        },
        {
          id: 'msg-2',
          thread_id: 'th-alias',
          turn_id: 'srv-2',
          seq: 4,
          role: 'assistant',
          status: 'complete',
          content: { text: 'Second reply' },
        },
      ]
      expect(
        store.reconcileKnownChat('th-alias', secondHistory, true).status,
      ).toBe('applied')
      expect(store.getPendingSend('cm-repeat-2')).toBeUndefined()
    })

    it('preserves turn identity for uncertain sends started after on-screen reconciliation prunes the local snapshot', () => {
      const store = useAgentConversationStore()
      const firstTurn = toTurnId('msg-1')

      store.setThreadId('th-post-alias')
      store.recordUser(firstTurn, 'Repeat')
      store.startTurn(firstTurn)
      store.recordAcceptedTurn({
        threadId: 'th-post-alias',
        turnId: firstTurn,
        createdHere: true,
        text: 'Repeat',
      })
      store.ingest(
        chat({
          type: 'agent_message_done',
          data: { thread_id: 'th-post-alias', message_id: firstTurn },
        }),
      )

      const firstHistory: AgentMessages = [
        {
          id: 'u-srv-1',
          thread_id: 'th-post-alias',
          turn_id: 'srv-1',
          seq: 1,
          role: 'user',
          status: 'complete',
          content: { text: 'Repeat' },
        },
        {
          id: 'msg-1',
          thread_id: 'th-post-alias',
          turn_id: 'srv-1',
          seq: 2,
          role: 'assistant',
          status: 'complete',
          content: { text: 'First reply' },
        },
      ]
      expect(
        store.reconcileKnownChat('th-post-alias', firstHistory, true).status,
      ).toBe('applied')

      store.startPendingSend({
        clientMessageId: 'cm-after-reconcile',
        origin: { kind: 'thread', threadId: 'th-post-alias' },
        rawText: 'Repeat',
        text: 'Repeat',
        attachments: [],
        sentAttachments: [],
        sentTags: [],
        tags: [],
        workflowReferences: [],
      })
      store.failPendingSend('cm-after-reconcile', {
        kind: 'network',
        message: 'Network error',
        uncertain: true,
      })

      store.setThreadId('th-other')
      store.reset('blank:other')
      store.setThreadId('th-post-alias')
      expect(store.hydrateKnownChat('th-post-alias')).toBe(true)
      expect(store.getPendingSend('cm-after-reconcile')?.status).toBe('failed')

      const secondHistory: AgentMessages = [
        ...firstHistory,
        {
          id: 'u-srv-2',
          thread_id: 'th-post-alias',
          turn_id: 'srv-2',
          seq: 3,
          role: 'user',
          status: 'complete',
          content: { text: 'Repeat' },
        },
        {
          id: 'msg-2',
          thread_id: 'th-post-alias',
          turn_id: 'srv-2',
          seq: 4,
          role: 'assistant',
          status: 'complete',
          content: { text: 'Second reply' },
        },
      ]
      expect(
        store.reconcileKnownChat('th-post-alias', secondHistory, true).status,
      ).toBe('applied')
      expect(store.getPendingSend('cm-after-reconcile')).toBeUndefined()
    })

    it('includes displayed server turn aliases when retrying a failed send that predated the reconciled turn', () => {
      const store = useAgentConversationStore()
      const firstTurn = toTurnId('msg-1')

      store.setThreadId('th-retry-alias')
      store.startPendingSend({
        clientMessageId: 'cm-early-fail',
        origin: { kind: 'thread', threadId: 'th-retry-alias' },
        rawText: 'Repeat',
        text: 'Repeat',
        attachments: [],
        sentAttachments: [],
        sentTags: [],
        tags: [],
        workflowReferences: [],
      })
      store.failPendingSend('cm-early-fail', {
        kind: 'request',
        message: 'Temporary error',
      })

      store.recordUser(firstTurn, 'Repeat')
      store.startTurn(firstTurn)
      store.recordAcceptedTurn({
        threadId: 'th-retry-alias',
        turnId: firstTurn,
        createdHere: true,
        text: 'Repeat',
      })
      store.ingest(
        chat({
          type: 'agent_message_done',
          data: { thread_id: 'th-retry-alias', message_id: firstTurn },
        }),
      )

      const firstHistory: AgentMessages = [
        {
          id: 'u-srv-1',
          thread_id: 'th-retry-alias',
          turn_id: 'srv-1',
          seq: 1,
          role: 'user',
          status: 'complete',
          content: { text: 'Repeat' },
        },
        {
          id: 'msg-1',
          thread_id: 'th-retry-alias',
          turn_id: 'srv-1',
          seq: 2,
          role: 'assistant',
          status: 'complete',
          content: { text: 'First reply' },
        },
      ]
      expect(
        store.reconcileKnownChat('th-retry-alias', firstHistory, true).status,
      ).toBe('applied')

      expect(
        store.retryPendingSend('cm-early-fail', 'cm-retry-1'),
      ).toBeDefined()
      store.failPendingSend('cm-retry-1', {
        kind: 'network',
        message: 'Network error',
        uncertain: true,
      })

      store.setThreadId('th-other')
      store.reset('blank:other')
      store.setThreadId('th-retry-alias')
      expect(store.hydrateKnownChat('th-retry-alias')).toBe(true)
      expect(store.getPendingSend('cm-retry-1')?.status).toBe('failed')

      const secondHistory: AgentMessages = [
        ...firstHistory,
        {
          id: 'u-srv-2',
          thread_id: 'th-retry-alias',
          turn_id: 'srv-2',
          seq: 3,
          role: 'user',
          status: 'complete',
          content: { text: 'Repeat' },
        },
        {
          id: 'msg-2',
          thread_id: 'th-retry-alias',
          turn_id: 'srv-2',
          seq: 4,
          role: 'assistant',
          status: 'complete',
          content: { text: 'Retry reply' },
        },
      ]
      expect(
        store.reconcileKnownChat('th-retry-alias', secondHistory, true).status,
      ).toBe('applied')
      expect(store.getPendingSend('cm-retry-1')).toBeUndefined()
    })

    it('keeps the restored reply and its prompt under the same display ID across a cold return followed by a cached return while still streaming', () => {
      const store = useAgentConversationStore()
      const ackId = toTurnId('t1')

      store.setThreadId('th-display')
      store.recordUser(ackId, 'Streaming prompt')
      store.startTurn(ackId)
      store.ingest(
        chat({
          type: 'agent_message_delta',
          data: {
            thread_id: 'th-display',
            message_id: ackId,
            delta: 'Part 1',
          },
        }),
      )
      store.stashActiveTurn()

      store.setThreadId('th-other')
      store.reset('blank:other')

      const coldHistory: AgentMessages = [
        {
          id: 'u-server',
          thread_id: 'th-display',
          turn_id: 'server-turn',
          seq: 1,
          role: 'user',
          status: 'complete',
          content: { text: 'Streaming prompt' },
        },
        {
          id: ackId,
          thread_id: 'th-display',
          turn_id: 'server-turn',
          seq: 2,
          role: 'assistant',
          status: 'streaming',
          content: { text: 'Part 1' },
        },
      ]
      store.setThreadId('th-display')
      store.hydrate(coldHistory)
      store.recordHydratedChat('th-display', coldHistory)
      store.resumeBackgroundTurn()
      expect(store.activeTurnId).toBe(ackId)

      store.stashActiveTurn()
      store.setThreadId('th-other')
      store.reset('blank:other')

      store.setThreadId('th-display')
      expect(store.hydrateKnownChat('th-display')).toBe(true)
      expect(store.activeTurnId).toBe(ackId)
      expect(
        store.entries
          .filter((entry) => entry.role === 'user')
          .map((entry) => entry.text),
      ).toEqual(['Streaming prompt'])

      store.ingest(
        chat({
          type: 'agent_message_delta',
          data: {
            thread_id: 'th-display',
            message_id: ackId,
            delta: ' + live',
          },
        }),
      )
      expect(
        store.entries
          .filter((entry) => entry.role === 'user')
          .map((entry) => entry.text),
      ).toEqual(['Streaming prompt'])
      expect(store.messages[0].parts).toEqual([
        { type: 'text', text: 'Part 1 + live', state: 'streaming' },
      ])
    })

    it('P2-05: dropTurnsForThread stops active, background, and pending turns for a deleted thread without touching other threads', () => {
      const store = useAgentConversationStore()
      const workflowStore = useWorkflowStore()
      const tabDeleted = workflowStore.createNewTemporary('workflows/del.json')
      const tabOther = workflowStore.createNewTemporary('workflows/other.json')
      workflowStore.attachWorkflow(tabDeleted, 0)
      workflowStore.attachWorkflow(tabOther, 1)
      store.setTurnTabResolver(() => ({
        status: 'known',
        workflowInstanceId: tabDeleted.instanceId,
      }))

      store.setThreadId('th-deleted')
      store.startTurn(toTurnId('msg-deleted'))
      store.startPendingSend({
        clientMessageId: 'cm-deleted',
        origin: { kind: 'thread', threadId: 'th-deleted' },
        text: 'pending on deleted',
        attachments: [],
        tags: [],
        workflowReferences: [],
      })
      store.startPendingSend({
        clientMessageId: 'cm-blank',
        origin: { kind: 'blank', blankChatId: store.activeBlankChatId },
        text: 'pending on blank',
        attachments: [],
        tags: [],
        workflowReferences: [],
      })
      store.failPendingSend('cm-blank', {
        kind: 'request',
        message: 'failed',
      })
      store.startBackgroundTurn({
        threadId: 'th-other',
        turnId: toTurnId('msg-other'),
        text: 'keep running',
        attachments: [],
        tags: [],
        workflowReferences: [],
        tab: { status: 'known', workflowInstanceId: tabOther.instanceId },
      })

      expect(store.turnTabs).toHaveLength(2)

      expect(store.dropTurnsForThread('th-deleted')).toEqual(['cm-deleted'])

      expect(store.isStreaming).toBe(false)
      expect(store.getPendingSend('cm-deleted')).toBeUndefined()
      expect(store.getPendingSend('cm-blank')).toBeDefined()
      expect(store.liveTurns()).toEqual([
        { threadId: 'th-other', messageId: toTurnId('msg-other') },
      ])
      expect(store.turnTabs).toEqual([
        { path: tabOther.path, awaitingApproval: false },
      ])

      expect(store.dropTurnsForThread('th-other')).toEqual([])
      expect(store.liveTurns()).toEqual([])
      expect(store.turnTabs).toEqual([])
    })

    it('clears latestWorkflowId when setThreadId switches to another thread', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th-first')
      store.recordAcceptedTurn({
        threadId: 'th-first',
        turnId: toTurnId('msg-1'),
        createdHere: true,
        workflowId: 'wf-first',
        text: 'hello',
      })
      expect(store.latestWorkflowId).toBe('wf-first')

      store.setThreadId('th-first')
      expect(store.latestWorkflowId).toBe('wf-first')

      store.setThreadId('th-second')
      expect(store.latestWorkflowId).toBeUndefined()
    })

    it('updates knownChats before latestWorkflowId triggers synchronous watchers in recordAcceptedTurn', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th-migrate')
      store.recordAcceptedTurn({
        threadId: 'th-migrate',
        turnId: toTurnId('msg-1'),
        createdHere: true,
        workflowId: 'wf-draft',
        text: 'first',
      })

      let observedKnown: string | undefined
      const stop = watch(
        () => store.latestWorkflowId,
        () => {
          observedKnown = store.recallKnownChat('th-migrate')?.latestWorkflowId
        },
        { flush: 'sync' },
      )
      try {
        store.recordAcceptedTurn({
          threadId: 'th-migrate',
          turnId: toTurnId('msg-2'),
          createdHere: false,
          workflowId: 'wf-saved',
          text: 'second',
        })
      } finally {
        stop()
      }

      expect(observedKnown).toBe('wf-saved')
      expect(store.latestWorkflowId).toBe('wf-saved')
      expect(store.recallKnownChat('th-migrate')?.latestWorkflowId).toBe(
        'wf-saved',
      )
    })

    it('updates knownChats before latestWorkflowId triggers synchronous watchers in recordThreadWorkflow', () => {
      const store = useAgentConversationStore()
      store.setThreadId('th-active-tab')
      store.recordAcceptedTurn({
        threadId: 'th-active-tab',
        turnId: toTurnId('msg-1'),
        createdHere: true,
        text: 'build in alpha',
      })

      let observedKnown: string | undefined
      const stop = watch(
        () => store.latestWorkflowId,
        () => {
          observedKnown =
            store.recallKnownChat('th-active-tab')?.latestWorkflowId
        },
        { flush: 'sync' },
      )
      try {
        store.recordThreadWorkflow('th-active-tab', 'wf-alpha')
      } finally {
        stop()
      }

      expect(observedKnown).toBe('wf-alpha')
      expect(store.latestWorkflowId).toBe('wf-alpha')
      expect(store.recallKnownChat('th-active-tab')?.latestWorkflowId).toBe(
        'wf-alpha',
      )

      store.setThreadId('th-other')
      store.recordThreadWorkflow('th-active-tab', 'wf-beta')
      expect(store.latestWorkflowId).toBeUndefined()
      expect(store.recallKnownChat('th-active-tab')?.latestWorkflowId).toBe(
        'wf-beta',
      )
    })
  })
})

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26084: leaving a
// conversation used to settle a tool call still waiting for its canvas
// operation as unconfirmed, so the warning stayed after the operation landed.
describe('a canvas confirmation held across leaving the conversation', () => {
  const workflowId = 'f2b4c6d8-1a3e-4b5c-9d7e-0f1a2b3c4d5e'

  function heldTurn(store: ReturnType<typeof useAgentConversationStore>): void {
    store.setCanvasSyncGate(() => 'awaiting')
    store.setThreadId('th')
    store.startTurn(T1)
    store.ingest(
      toolCall('t1', 'add_node', 'success', {
        workflow_id: workflowId,
        op_ids: ['op-add'],
      }),
    )
    store.ingest(done('t1'))
  }

  function reopen(
    store: ReturnType<typeof useAgentConversationStore>,
    targetThreadId = 'th',
  ): void {
    const assistant = historyRow(2, 'assistant', 't1', 'Added it', 't1')
    assistant.thread_id = targetThreadId
    assistant.content = {
      text: 'Added it',
      tool_calls: [
        {
          id: 'audit-add',
          tool_call_id: 'call-add_node',
          tool_name: 'add_node',
          status: 'success',
        },
      ],
    }
    const user = historyRow(1, 'user', 't1', 'Add a node')
    user.thread_id = targetThreadId
    store.setThreadId(targetThreadId)
    store.hydrate([user, assistant])
  }

  const canvasConfirmed = (
    store: ReturnType<typeof useAgentConversationStore>,
  ) => {
    const part = store.messages[0]?.parts.find((p) => p.type === 'tool')
    return part?.type === 'tool' ? part.canvasConfirmed : 'missing'
  }

  it('confirms the operation when it lands after the conversation is reopened', () => {
    const store = useAgentConversationStore()
    heldTurn(store)

    store.reset()
    reopen(store)
    store.notifyCanvasCaughtUp(liveCanvasEvidence(workflowId, ['op-add']))

    expect(canvasConfirmed(store)).toBe(true)
  })

  it('does not confirm it on a different operation', () => {
    const store = useAgentConversationStore()
    heldTurn(store)

    store.reset()
    reopen(store)
    store.notifyCanvasCaughtUp(liveCanvasEvidence(workflowId, ['op-other']))

    expect(canvasConfirmed(store)).toBeUndefined()
  })

  it('does not touch a different conversation showing a turn with the same id', () => {
    const store = useAgentConversationStore()
    heldTurn(store)

    store.reset()
    reopen(store, 'other')
    store.notifyCanvasCaughtUp(liveCanvasEvidence(workflowId, ['op-add']))

    expect(canvasConfirmed(store)).toBeUndefined()
  })

  const inThread = (event: AgentChatEvent, owner: string): AgentChatEvent =>
    chat({ ...event, data: { ...event.data, thread_id: owner } })

  const toolOutcome = (
    store: ReturnType<typeof useAgentConversationStore>,
    callId: string,
  ) => {
    const part = store.messages
      .flatMap((message) => message.parts)
      .find((p) => p.type === 'tool' && p.callId === callId)
    return part?.type === 'tool'
      ? { state: part.state, canvasConfirmed: part.canvasConfirmed }
      : 'missing'
  }

  it('keeps a live turn with the same id in another conversation when the parked operation lands', () => {
    const store = useAgentConversationStore()
    heldTurn(store)

    store.reset()
    store.setThreadId('other')
    store.hydrate([])
    store.startTurn(T1)
    store.ingest(inThread(delta('t1', 'Working on it'), 'other'))
    store.notifyCanvasCaughtUp(liveCanvasEvidence(workflowId, ['op-add']))

    expect(store.messages).toHaveLength(1)
    expect(store.messages[0].parts).toEqual([
      expect.objectContaining({ type: 'text', text: 'Working on it' }),
    ])
    expect(store.messages[0].streaming).toBe(true)
  })

  it('still confirms the operation after another conversation parks a wait for the same turn id', () => {
    const store = useAgentConversationStore()
    heldTurn(store)

    store.reset()
    store.setThreadId('other')
    store.hydrate([])
    store.startTurn(T1)
    store.ingest(
      inThread(
        toolCall('t1', 'add_node', 'success', {
          workflow_id: workflowId,
          op_ids: ['op-other-thread'],
        }),
        'other',
      ),
    )
    store.ingest(inThread(done('t1'), 'other'))
    store.reset()
    reopen(store)
    store.notifyCanvasCaughtUp(liveCanvasEvidence(workflowId, ['op-add']))

    expect(canvasConfirmed(store)).toBe(true)
  })

  it('does not publish a deleted conversation into the one on screen', () => {
    const store = useAgentConversationStore()
    heldTurn(store)

    store.reset()
    reopen(store, 'other')
    const shown = store.messages[0]
    store.dropTurnsForThread('th')

    expect(store.messages[0]).toBe(shown)
    expect(canvasConfirmed(store)).toBeUndefined()
  })

  it('confirms the operation of a turn that finished while its conversation was in the background', () => {
    const store = useAgentConversationStore()
    store.setCanvasSyncGate(() => 'awaiting')
    store.setThreadId('th')
    store.startTurn(T1)
    store.recordUser(T1, 'Add a node')
    store.ingest(
      toolCall('t1', 'add_node', 'success', {
        workflow_id: workflowId,
        op_ids: ['op-add'],
      }),
    )
    store.stashActiveTurn()
    store.setThreadId('other')
    store.hydrate([])
    store.ingest(done('t1'))

    store.setThreadId('th')
    store.hydrate([])
    store.resumeBackgroundTurn()
    expect(canvasConfirmed(store)).toBeUndefined()
    store.notifyCanvasCaughtUp(liveCanvasEvidence(workflowId, ['op-add']))

    expect(canvasConfirmed(store)).toBe(true)
  })

  it('leaves unrelated tool calls as they were when the parked operation lands', () => {
    const store = useAgentConversationStore()
    store.setCanvasSyncGate(() => 'awaiting')
    store.setThreadId('th')
    store.startTurn(T1)
    store.ingest(toolCall('t1', 'set_widget', 'success'))
    store.ingest(
      toolCall('t1', 'add_node', 'success', {
        workflow_id: workflowId,
        op_ids: ['op-add'],
      }),
    )
    store.ingest(done('t1'))

    store.reset()
    const assistant = historyRow(2, 'assistant', 't1', 'Done', 't1')
    assistant.content = {
      text: 'Done',
      tool_calls: [
        {
          id: 'audit-widget',
          tool_call_id: 'call-set_widget',
          tool_name: 'set_widget',
          status: 'success',
        },
        {
          id: 'audit-add',
          tool_call_id: 'call-add_node',
          tool_name: 'add_node',
          status: 'success',
        },
      ],
    }
    store.setThreadId('th')
    store.hydrate([historyRow(1, 'user', 't1', 'Edit it'), assistant])
    const unrelatedBefore = toolOutcome(store, 'call-set_widget')
    store.notifyCanvasCaughtUp(liveCanvasEvidence(workflowId, ['op-add']))

    expect(toolOutcome(store, 'call-add_node')).toEqual({
      state: 'done',
      canvasConfirmed: true,
    })
    expect(toolOutcome(store, 'call-set_widget')).toEqual(unrelatedBefore)
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26118#discussion_r5064725177
  // Server history carries no canvas verdict, so rebuilding the conversation
  // from it must not drop a verdict the parked wait already settled.
  it('keeps the confirmation when the conversation is rebuilt from history again', () => {
    const store = useAgentConversationStore()
    heldTurn(store)

    store.reset()
    reopen(store)
    store.notifyCanvasCaughtUp(liveCanvasEvidence(workflowId, ['op-add']))
    expect(canvasConfirmed(store)).toBe(true)
    reopen(store)

    expect(canvasConfirmed(store)).toBe(true)
  })

  it('shows the confirmation when the operation landed while another conversation was open', () => {
    const store = useAgentConversationStore()
    heldTurn(store)

    store.reset()
    store.setThreadId('other')
    store.hydrate([])
    store.notifyCanvasCaughtUp(liveCanvasEvidence(workflowId, ['op-add']))
    store.reset()
    reopen(store)

    expect(canvasConfirmed(store)).toBe(true)
  })

  it('keeps a not-confirmed verdict when the conversation is rebuilt from history', () => {
    const store = useAgentConversationStore()
    store.setCanvasSyncGate(() => 'awaiting')
    store.setThreadId('th')
    store.startTurn(T1)
    store.ingest(
      toolCall('t1', 'add_node', 'success', {
        workflow_id: workflowId,
        op_ids: ['op-add'],
      }),
    )
    store.ingest(toolCall('t1', 'set_widget', 'success'))
    store.ingest(done('t1'))

    store.reset()
    const assistant = historyRow(2, 'assistant', 't1', 'Done', 't1')
    assistant.content = {
      text: 'Done',
      tool_calls: [
        {
          id: 'audit-add',
          tool_call_id: 'call-add_node',
          tool_name: 'add_node',
          status: 'success',
        },
        {
          id: 'audit-widget',
          tool_call_id: 'call-set_widget',
          tool_name: 'set_widget',
          status: 'success',
        },
      ],
    }
    store.setThreadId('th')
    store.hydrate([historyRow(1, 'user', 't1', 'Edit it'), assistant])

    expect(toolOutcome(store, 'call-set_widget')).toEqual({
      state: 'done',
      canvasConfirmed: false,
    })
    expect(toolOutcome(store, 'call-add_node')).toEqual({
      state: 'done',
      canvasConfirmed: undefined,
    })
  })

  it('does not carry the confirmation into another conversation with the same turn and call ids', () => {
    const store = useAgentConversationStore()
    heldTurn(store)

    store.reset()
    store.setThreadId('other')
    store.hydrate([])
    store.notifyCanvasCaughtUp(liveCanvasEvidence(workflowId, ['op-add']))
    store.reset()
    reopen(store, 'other')

    expect(canvasConfirmed(store)).toBeUndefined()
  })

  it.for([
    {
      leave: 'deleting the conversation',
      discard: (store: ReturnType<typeof useAgentConversationStore>) => {
        store.dropTurnsForThread('th')
      },
    },
    {
      leave: 'changing account',
      discard: (store: ReturnType<typeof useAgentConversationStore>) => {
        store.resetForAccountChange()
      },
    },
  ])('forgets a settled confirmation after $leave', ({ discard }) => {
    const store = useAgentConversationStore()
    heldTurn(store)

    store.reset()
    reopen(store)
    store.notifyCanvasCaughtUp(liveCanvasEvidence(workflowId, ['op-add']))
    store.reset()
    discard(store)
    reopen(store)

    expect(canvasConfirmed(store)).toBeUndefined()
  })

  it.for([
    {
      leave: 'deleting the conversation',
      discard: (store: ReturnType<typeof useAgentConversationStore>) => {
        store.dropTurnsForThread('th')
      },
    },
    {
      leave: 'changing account',
      discard: (store: ReturnType<typeof useAgentConversationStore>) => {
        store.resetForAccountChange()
      },
    },
  ])('stops waiting after $leave', ({ discard }) => {
    const store = useAgentConversationStore()
    heldTurn(store)

    store.reset()
    discard(store)
    reopen(store)
    store.notifyCanvasCaughtUp(liveCanvasEvidence(workflowId, ['op-add']))

    expect(canvasConfirmed(store)).toBeUndefined()
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26118#discussion_r5066221694
  describe('when the operation lands after the wait timed out', () => {
    function timedOutAfterReopen(
      store: ReturnType<typeof useAgentConversationStore>,
    ): void {
      heldTurn(store)
      store.reset()
      reopen(store)
      vi.advanceTimersByTime(STALE_AFTER_MS)
      expect(canvasConfirmed(store)).toBe(false)
    }

    it('confirms the call and keeps it on reopening', () => {
      const store = useAgentConversationStore()
      timedOutAfterReopen(store)

      store.notifyCanvasCaughtUp(liveCanvasEvidence(workflowId, ['op-add']))
      expect(canvasConfirmed(store)).toBe(true)
      reopen(store)

      expect(canvasConfirmed(store)).toBe(true)
    })

    it('confirms the call when it landed while another conversation was open', () => {
      const store = useAgentConversationStore()
      timedOutAfterReopen(store)

      store.reset()
      store.setThreadId('other')
      store.hydrate([])
      store.notifyCanvasCaughtUp(liveCanvasEvidence(workflowId, ['op-add']))
      store.reset()
      reopen(store)

      expect(canvasConfirmed(store)).toBe(true)
    })

    it('keeps the warning when a different operation lands', () => {
      const store = useAgentConversationStore()
      timedOutAfterReopen(store)

      store.notifyCanvasCaughtUp(liveCanvasEvidence(workflowId, ['op-other']))
      reopen(store)

      expect(canvasConfirmed(store)).toBe(false)
    })

    it('keeps the warning when the operation lands after the late window', () => {
      const store = useAgentConversationStore()
      timedOutAfterReopen(store)

      vi.advanceTimersByTime(LATE_CANVAS_CONFIRMATION_MS)
      store.notifyCanvasCaughtUp(liveCanvasEvidence(workflowId, ['op-add']))
      reopen(store)

      expect(canvasConfirmed(store)).toBe(false)
    })

    it('does not confirm another conversation with the same turn and call ids', () => {
      const store = useAgentConversationStore()
      timedOutAfterReopen(store)

      store.reset()
      reopen(store, 'other')
      store.notifyCanvasCaughtUp(liveCanvasEvidence(workflowId, ['op-add']))

      expect(canvasConfirmed(store)).toBeUndefined()
    })

    it('stops waiting after an account change', () => {
      const store = useAgentConversationStore()
      timedOutAfterReopen(store)

      store.reset()
      store.resetForAccountChange()
      store.notifyCanvasCaughtUp(liveCanvasEvidence(workflowId, ['op-add']))
      reopen(store)

      expect(canvasConfirmed(store)).toBeUndefined()
    })
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26118#discussion_r5066672938
  describe('when the wait timed out while the conversation stayed open', () => {
    const liveConfirmed = (
      store: ReturnType<typeof useAgentConversationStore>,
    ) => {
      for (const message of store.messages)
        for (const part of message.parts)
          if (part.type === 'tool') return part.canvasConfirmed
      return 'missing'
    }

    function timedOutInForeground(
      store: ReturnType<typeof useAgentConversationStore>,
    ): void {
      heldTurn(store)
      vi.advanceTimersByTime(STALE_AFTER_MS)
      expect(liveConfirmed(store)).toBe(false)
    }

    it('confirms the call when the operation lands after an unrelated update', () => {
      const store = useAgentConversationStore()
      timedOutInForeground(store)

      store.notifyCanvasCaughtUp(liveCanvasEvidence(workflowId, ['op-other']))
      expect(liveConfirmed(store)).toBe(false)
      store.notifyCanvasCaughtUp(liveCanvasEvidence(workflowId, ['op-add']))

      expect(liveConfirmed(store)).toBe(true)
    })

    it('confirms the call when the operation lands after leaving, and keeps it on reopening', () => {
      const store = useAgentConversationStore()
      timedOutInForeground(store)

      store.notifyCanvasCaughtUp(liveCanvasEvidence(workflowId, ['op-other']))
      store.reset()
      store.setThreadId('other')
      store.hydrate([])
      store.notifyCanvasCaughtUp(liveCanvasEvidence(workflowId, ['op-add']))
      store.reset()
      reopen(store)

      expect(canvasConfirmed(store)).toBe(true)
    })

    it('confirms the call when the conversation is left before any other update', () => {
      const store = useAgentConversationStore()
      timedOutInForeground(store)

      store.reset()
      reopen(store)
      store.notifyCanvasCaughtUp(liveCanvasEvidence(workflowId, ['op-add']))
      expect(canvasConfirmed(store)).toBe(true)
      store.reset()
      reopen(store)

      expect(canvasConfirmed(store)).toBe(true)
    })

    it('keeps the warning when only a different operation lands before leaving', () => {
      const store = useAgentConversationStore()
      timedOutInForeground(store)

      store.notifyCanvasCaughtUp(liveCanvasEvidence(workflowId, ['op-other']))
      store.reset()
      reopen(store)
      store.notifyCanvasCaughtUp(liveCanvasEvidence(workflowId, ['op-other-2']))

      expect(liveConfirmed(store)).not.toBe(true)
    })

    it('keeps the warning when the operation lands after the late window', () => {
      const store = useAgentConversationStore()
      timedOutInForeground(store)

      store.notifyCanvasCaughtUp(liveCanvasEvidence(workflowId, ['op-other']))
      vi.advanceTimersByTime(LATE_CANVAS_CONFIRMATION_MS)
      store.notifyCanvasCaughtUp(liveCanvasEvidence(workflowId, ['op-add']))

      expect(liveConfirmed(store)).toBe(false)
    })

    it('stops waiting after an account change', () => {
      const store = useAgentConversationStore()
      timedOutInForeground(store)

      store.notifyCanvasCaughtUp(liveCanvasEvidence(workflowId, ['op-other']))
      store.resetForAccountChange()
      store.notifyCanvasCaughtUp(liveCanvasEvidence(workflowId, ['op-add']))
      reopen(store)

      expect(canvasConfirmed(store)).toBeUndefined()
    })
  })
})
