import type {
  AgentAdmissionError,
  AgentAnswerRequest,
  AgentAskResolvedData,
  UploadImageResponse
} from '@comfyorg/ingest-types'
import { zAgentPostMessageRequest } from '@comfyorg/ingest-types/zod'
import { fromPartial } from '@total-typescript/shoehorn'
import { getActivePinia } from 'pinia'
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { useTelemetry } from '@comfyorg/telemetry'
import { listSkillPacks } from '@/platform/skills/api/skillsApi'
import { useSkillPacksStore } from '@/platform/skills/stores/skillPacksStore'
vi.mock(import('@/scripts/app'))
vi.mock(import('@/platform/auth/composables/useCurrentUser'))
vi.mock(import('@/platform/skills/api/skillsApi'), { spy: true })
import { reportError } from '@comfyorg/telemetry/reportError'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type { LoadedComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'
import { api } from '@/scripts/api'
import { createNodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { serializeSkillReference } from '@/workbench/extensions/agent/utils/skillReferenceText'

import type {
  AgentAnswerAccepted,
  AgentAnswerReceipt,
  AgentCancelAccepted,
  AgentMessages,
  AgentRunModePreference,
  AgentTurnAccepted,
  TurnId
} from '@/workbench/extensions/agent/schemas/agentApiSchema'
import {
  zAgentAdmissionError,
  zAgentTurnAccepted,
  zAgentWsEvent,
  toTurnId
} from '@/workbench/extensions/agent/schemas/agentApiSchema'
import {
  AgentApiError,
  AgentResponseUnreadableError,
  createAgentRestClient
} from '@/workbench/extensions/agent/services/agent/agentRestClient'
import {
  rememberAgentRequestFailure,
  rememberSendAckTiming
} from '@/workbench/extensions/agent/services/agent/agentRequestFailure'
import type {
  AgentRestClient,
  DraftSnapshot,
  OpenTabsSnapshot,
  PostMessageInput
} from '@/workbench/extensions/agent/services/agent/agentRestClient'
import type { AskUserResolution } from '@/workbench/extensions/agent/services/agent/agentMessageParts'
import { useAgentComposerStore } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'
import { useAgentConversationStore } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import { useAgentSendGateStore } from '@/workbench/extensions/agent/stores/agent/agentSendGateStore'
import { useAgentWorkflowTabBindingStore } from '@/workbench/extensions/agent/stores/agent/agentWorkflowTabBindingStore'

import type { SelectedNode } from './useCanvasSelection'
import type {
  AgentEventSource,
  AgentSessionDeps,
  TurnOrigin,
  WorkflowTurnContext
} from './useAgentSession'
import { useAgentSession } from './useAgentSession'

vi.mock(import('@/workbench/extensions/agent/services/agent/agentAuth'))
const distribution = vi.hoisted(() => ({ isCloud: true }))
vi.mock(import('@/platform/distribution/types'), () => distribution)
vi.mock(import('@comfyorg/telemetry'))
const telemetryProvider = useTelemetry()
assert.exists(telemetryProvider)
const telemetry = vi.mocked(telemetryProvider)

function fakeRest(overrides: Partial<AgentRestClient> = {}): AgentRestClient {
  const base: AgentRestClient = {
    getUsageStatus: vi.fn(async () => ({ has_used_agent: false })),
    postMessage: vi.fn(async (): Promise<AgentTurnAccepted> => ({
      thread_id: 'th-1',
      message_id: 'msg-1',
      workflow_id: 'wf-1'
    })),
    getIdentity: vi.fn(async () => ({ userId: 'user-test' })),
    getMessages: vi.fn(async (): Promise<AgentMessages> => []),
    listThreads: vi.fn<AgentRestClient['listThreads']>(async () => ({
      status: 'complete',
      threads: []
    })),
    getRunMode: vi.fn(async (): Promise<AgentRunModePreference> => ({
      mode: 'auto',
      credit_limit: null
    })),
    putRunMode: vi.fn(
      async (
        preference: AgentRunModePreference
      ): Promise<AgentRunModePreference> => preference
    ),
    getModelFeatures: vi.fn(async () => ({
      ok: true as const,
      value: {
        schema: 1 as const,
        enabled: false,
        selections: []
      }
    })),
    putModelPreference: vi.fn(async ({ option_id }) => ({
      ok: true as const,
      value: { selection: option_id }
    })),
    putThreadModelSelection: vi.fn(async (_threadId, { option_id }) => ({
      ok: true as const,
      value: { selection: option_id }
    })),
    listCloudWorkflows: vi.fn(async () => ({
      entries: [],
      complete: true
    })),
    getCloudWorkflow: vi.fn(async (workflowId: string) => ({
      id: workflowId,
      latest_version: 1,
      created_by: 'user-1',
      created_at: '2026-09-11T10:00:00Z',
      updated_at: '2026-09-11T10:00:00Z'
    })),
    getWorkflowDraft: vi.fn(async () => ({})),
    getWorkflowContent: vi.fn(async () => ({})),
    getWorkflowSidebarFile: vi.fn(async (workflowId: string) => ({
      path: `workflows/${workflowId}.json`
    })),
    cancelMessage: vi.fn(async (): Promise<AgentCancelAccepted> => ({
      status: 'cancelling'
    })),
    answerAsk: vi.fn(async (): Promise<AgentAnswerAccepted> => ({
      status: 'answered',
      selected: []
    })),
    deleteThread: vi.fn(async () => undefined),
    refreshCredential: vi.fn(async () => {}),
    uploadImage: vi.fn(async (): Promise<UploadImageResponse> => ({
      name: 'n',
      subfolder: '',
      type: 'input'
    }))
  }
  return { ...base, ...overrides }
}

function hangingGetMessages(
  _threadId: string,
  options: { signal?: AbortSignal } = {}
): Promise<AgentMessages> {
  return new Promise((_, reject) => {
    options.signal?.addEventListener('abort', () =>
      reject(options.signal?.reason)
    )
  })
}

const storedAttachmentRef = `${'9f2c'.repeat(16)}.png`

function wireSend() {
  const fetchApi = vi
    .spyOn(api, 'fetchApi')
    .mockImplementation(async () =>
      Response.json(
        { thread_id: 'th-1', message_id: 'msg-1', workflow_id: 'wf-1' },
        { status: 202 }
      )
    )
  const session = useAgentSession({
    rest: createAgentRestClient(),
    events: fakeEvents().source
  })
  session.start()
  return {
    send: session.sendMessage,
    postedBody: (): unknown => {
      const posted = fetchApi.mock.calls.filter(
        ([route, init]) =>
          route.endsWith('/messages') && init?.method === 'POST'
      )
      assert(posted.length === 1)
      return JSON.parse(String(posted[0][1]?.body))
    }
  }
}

function fakeEvents() {
  let listener: ((raw: unknown) => void) | undefined
  let statusListener: ((live: boolean) => void) | undefined
  const source: AgentEventSource = {
    subscribe(fn) {
      listener = fn
      return () => {
        listener = undefined
      }
    },
    onStatus(fn) {
      statusListener = fn
      return () => {
        statusListener = undefined
      }
    }
  }
  return {
    source,
    emit: (raw: unknown) => listener?.(raw),
    status: (live: boolean) => statusListener?.(live)
  }
}

// Mirrors AgentPanelRoot's originWorkflow(): an explicit `null` origin means
// the send had no origin tab and must resolve to nothing, while an omitted
// origin falls back to whatever tab is active right now.
const pathFor = (
  origin: TurnOrigin | undefined,
  activePath: string | undefined
): string | undefined =>
  origin === null ? undefined : (origin?.tabPath ?? activePath)

const wire = (raw: unknown): unknown => zAgentWsEvent.parse(raw)
const thinking = (id: string, delta: string) =>
  wire({
    type: 'agent_thinking',
    data: { delta, message_id: id, thread_id: 'th-1' }
  })
const delta = (id: string, text: string) =>
  wire({
    type: 'agent_message_delta',
    data: { delta: text, message_id: id, thread_id: 'th-1' }
  })
const done = (id: string) =>
  wire({
    type: 'agent_message_done',
    data: { message_id: id, thread_id: 'th-1', usage: null }
  })
const runApproval = (id: string, askId = 'turn-1:call-1', threadId = 'th-1') =>
  wire({
    type: 'agent_ask',
    data: {
      thread_id: threadId,
      message_id: id,
      ask_id: askId,
      kind: 'run_approval',
      context: {
        workflow_id: 'workflow-1',
        workflow_name: 'Portrait workflow'
      },
      prompt: 'Run it?',
      options: [
        { id: 'run', label: 'Run' },
        { id: 'cancel', label: 'Cancel' }
      ],
      min_selections: 1,
      max_selections: 1,
      allow_other: false
    }
  })
const askResolved = (
  id: string,
  askId = 'turn-1:call-1',
  selected: AgentAskResolvedData['selected'] = ['run'],
  status: AgentAskResolvedData['status'] = 'answered'
) =>
  wire({
    type: 'agent_ask_resolved',
    data: {
      thread_id: 'th-1',
      message_id: id,
      ask_id: askId,
      status,
      selected
    }
  })
const PAST_ANSWER_RETRY_BACKOFF_MS = 5_000
function deleteApproval(id: string, askId = 'turn-1:call-1') {
  return wire({
    type: 'agent_ask',
    data: {
      thread_id: 'th-1',
      message_id: id,
      ask_id: askId,
      kind: 'delete_approval',
      context: { action: 'delete_nodes', nodes: [{ id: '12' }] },
      prompt: 'Delete these nodes?',
      options: [
        { id: 'delete', label: 'Delete' },
        { id: 'keep', label: 'Keep' }
      ],
      min_selections: 1,
      max_selections: 1,
      allow_other: false
    }
  })
}
const askUser = (id: string, askId = 'turn-1:call-1', minSelections = 1) =>
  wire({
    type: 'agent_ask',
    data: {
      thread_id: 'th-1',
      message_id: id,
      ask_id: askId,
      kind: 'ask_user',
      prompt: 'Which models?',
      options: [
        { id: 'sdxl', label: 'SDXL', description: 'Fast' },
        { id: 'flux', label: 'Flux' }
      ],
      min_selections: minSelections,
      max_selections: 2,
      allow_other: true
    }
  })
const deltaIn = (threadId: string, id: string, text: string) =>
  wire({
    type: 'agent_message_delta',
    data: { delta: text, message_id: id, thread_id: threadId }
  })
const doneIn = (threadId: string, id: string) =>
  wire({
    type: 'agent_message_done',
    data: { message_id: id, thread_id: threadId, usage: null }
  })

function emitDeltaBurst(emit: (raw: unknown) => void, count: number): void {
  for (let index = 0; index < count; index++)
    emit(delta('msg-1', `chunk-${index} `))
}
const historyRow = (
  seq: number,
  role: 'user' | 'assistant',
  turnId: string,
  text: string,
  id: string = `row-${seq}`,
  threadId = 'th-1'
): AgentMessages[number] => ({
  id,
  thread_id: threadId,
  seq,
  role,
  status: 'complete',
  turn_id: turnId,
  content: { text }
})

const pendingApprovalRow = (
  seq: number,
  turnId: string,
  id: string,
  askId?: string
): AgentMessages[number] => ({
  ...historyRow(seq, 'assistant', turnId, '', id),
  status: 'streaming',
  ...(askId !== undefined && {
    pending_ask: {
      message_id: id,
      ask_id: askId,
      kind: 'run_approval',
      context: { workflow_id: 'wf-1' },
      prompt: 'Run it?',
      options: [
        { id: 'run', label: 'Run' },
        { id: 'cancel', label: 'Cancel' }
      ],
      min_selections: 1,
      max_selections: 1,
      allow_other: false
    }
  })
})

type AgentAdmissionReason = AgentAdmissionError['error']['reason']

function admissionError(
  reason: AgentAdmissionReason,
  message: string,
  retryAfterSeconds?: number
): AgentApiError {
  const serviceUnavailable = reason === 'funds_unavailable'
  const body = zAgentAdmissionError.parse({
    error: {
      message,
      type: serviceUnavailable ? 'SERVICE_UNAVAILABLE' : 'PAYMENT_REQUIRED',
      reason
    }
  })
  return new AgentApiError(
    message,
    serviceUnavailable ? 503 : 402,
    body,
    retryAfterSeconds
  )
}

type SettleCapMailbox = (history: AgentMessages) => void

const capThread = (index: number) => `cap-thread-${index}`
const capMessage = (index: number) => `cap-message-${index}`

/**
 * Arms `count` hydrates that never resolve, lets each hand off to a mailbox
 * holding its own terminal frame, and stops every owner. Returns the resolvers
 * so the caller can settle them all at once -- which is the moment the cap can
 * finally evict, since nothing pending is a candidate.
 */
async function armStoppedCapMailboxes(
  conversation: ReturnType<typeof useAgentConversationStore>,
  count: number
): Promise<SettleCapMailbox[]> {
  const settles: SettleCapMailbox[] = []
  for (let index = 0; index < count; index++) {
    const thread = capThread(index)
    let resolveHistory: SettleCapMailbox | undefined
    const rest = fakeRest({
      getMessages: vi.fn(
        () =>
          new Promise<AgentMessages>((resolve) => {
            resolveHistory = resolve
          })
      )
    })
    const { source, emit } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    conversation.setThreadId(thread)
    session.start()
    await vi.waitFor(() => expect(rest.getMessages).toHaveBeenCalledOnce())
    await vi.advanceTimersByTimeAsync(30_001)
    emit(doneIn(thread, capMessage(index)))
    session.stop()
    assert(resolveHistory !== undefined)
    settles.push(resolveHistory)
  }
  return settles
}

async function settleCapMailboxes(settles: SettleCapMailbox[]): Promise<void> {
  for (const settle of settles) settle([])
  for (let flush = 0; flush < 5; flush++) await Promise.resolve()
}

async function restoredTurnStaysStreaming(
  conversation: ReturnType<typeof useAgentConversationStore>,
  index: number
): Promise<boolean> {
  const thread = capThread(index)
  conversation.setThreadId(thread)
  const successor = useAgentSession({
    rest: fakeRest({
      getMessages: vi.fn(async (): Promise<AgentMessages> => [
        {
          ...historyRow(1, 'user', `cap-turn-${index}`, 'go'),
          thread_id: thread
        },
        {
          ...historyRow(
            2,
            'assistant',
            `cap-turn-${index}`,
            '',
            capMessage(index)
          ),
          thread_id: thread,
          content: {},
          status: 'streaming'
        }
      ])
    }),
    events: fakeEvents().source
  })
  successor.start()
  await vi.advanceTimersByTimeAsync(0)
  const streaming = successor.isStreaming.value
  successor.stop()
  conversation.abortActiveTurn()
  return streaming
}

function sendOverCard(
  session: ReturnType<typeof useAgentSession>,
  text: string
): Promise<boolean> {
  return session.sendMessage(
    text,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    true
  )
}

describe('useAgentSession (v1 composition root)', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    vi.mocked(reportError).mockClear()
    telemetry.trackAgentStopClicked.mockClear()
  })

  it.for<{
    kind: string
    content: string
    duringTurn: (turn: {
      session: ReturnType<typeof useAgentSession>
      emit: (raw: unknown) => void
    }) => void | Promise<void>
    firstEndEvent: unknown
    listings: number
  }>([
    {
      kind: 'skill reference',
      content:
        '[Use the saved skill /portrait](skill://portrait?description=Original)',
      duringTurn: ({ emit }) => emitDeltaBurst(emit, 3),
      firstEndEvent: done('msg-1'),
      listings: 2
    },
    {
      kind: 'load_skill',
      content: 'ordinary text',
      duringTurn: ({ emit }) => {
        emit(
          wire({
            type: 'agent_tool_call',
            data: {
              tool_call_id: 'load',
              tool_name: 'load_skill',
              status: 'running',
              message_id: 'msg-1',
              thread_id: 'th-1'
            }
          })
        )
        emitDeltaBurst(emit, 3)
      },
      firstEndEvent: done('msg-1'),
      listings: 2
    },
    {
      kind: 'cancelled',
      content:
        '[Use the saved skill /portrait](skill://portrait?description=Original)',
      duringTurn: async ({ session, emit }) => {
        emitDeltaBurst(emit, 3)
        await session.stopTurn()
      },
      firstEndEvent: done('msg-1'),
      listings: 2
    },
    {
      kind: 'errored',
      content:
        '[Use the saved skill /portrait](skill://portrait?description=Original)',
      duringTurn: ({ emit }) => emitDeltaBurst(emit, 3),
      firstEndEvent: {
        type: 'agent_message_done',
        data: { message_id: 'msg-1' }
      },
      listings: 2
    },
    {
      kind: 'backgrounded',
      content:
        '[Use the saved skill /portrait](skill://portrait?description=Original)',
      duringTurn: ({ session, emit }) => {
        emitDeltaBurst(emit, 3)
        session.newChat()
      },
      firstEndEvent: done('msg-1'),
      listings: 2
    },
    {
      kind: 'unrelated',
      content: 'ordinary text',
      duringTurn: ({ emit }) => emitDeltaBurst(emit, 3),
      firstEndEvent: done('msg-1'),
      listings: 1
    }
  ])(
    'lists saved skills $listings times in all around a live $kind turn, ignoring a duplicate end event',
    async ({ content, duringTurn, firstEndEvent, listings }) => {
      const skills = useSkillPacksStore()
      skills.flagsEnabled = true
      vi.mocked(listSkillPacks).mockResolvedValue([])
      await skills.refreshPacks()
      const { source, emit } = fakeEvents()
      const session = useAgentSession({ rest: fakeRest(), events: source })
      session.start()
      await session.sendMessage(content)
      await duringTurn({ session, emit })
      expect(listSkillPacks).toHaveBeenCalledOnce()
      emit(firstEndEvent)
      await Promise.resolve()
      expect(listSkillPacks).toHaveBeenCalledTimes(listings)
      emit(done('msg-1'))
      await Promise.resolve()
      expect(listSkillPacks).toHaveBeenCalledTimes(listings)
      session.stop()
    }
  )

  it('refreshes a referenced turn recovered as failed only once', async () => {
    const skills = useSkillPacksStore()
    skills.flagsEnabled = true
    vi.mocked(listSkillPacks).mockResolvedValue([])
    await skills.refreshPacks()
    const text =
      '[Use the saved skill /portrait](skill://portrait?description=Original)'
    const rest = fakeRest({
      getMessages: vi.fn(async (): Promise<AgentMessages> => [
        historyRow(1, 'user', 'msg-1', text),
        {
          ...historyRow(2, 'assistant', 'msg-1', '', 'msg-1'),
          status: 'error'
        }
      ])
    })
    const { source, status } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()
    status(true)
    await session.sendMessage(text)
    status(false)
    status(true)
    await vi.waitFor(() => expect(session.isStreaming.value).toBe(false))
    expect(listSkillPacks).toHaveBeenCalledTimes(2)
    status(false)
    status(true)
    await Promise.resolve()
    expect(listSkillPacks).toHaveBeenCalledTimes(2)
    session.stop()
  })

  it('initializes when legacy storage cleanup fails', () => {
    vi.spyOn(localStorage, 'removeItem').mockImplementationOnce(() => {
      throw new DOMException('Storage unavailable', 'SecurityError')
    })

    expect(() =>
      useAgentSession({
        rest: fakeRest(),
        events: fakeEvents().source
      })
    ).not.toThrow()
  })

  it('(a) posts to new, adopts ids, records the user turn, and renders a settled reply', async () => {
    const rest = fakeRest()
    const { source, emit } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()

    await session.sendMessage('make me a cat')

    expect(rest.postMessage).toHaveBeenCalledWith('new', {
      content: 'make me a cat',
      workflowReferences: [],
      selection: undefined,
      attachments: undefined
    })
    expect(session.threadId.value).toBe('th-1')

    emit(thinking('msg-1', 'planning'))
    emit(delta('msg-1', 'A cat.'))
    emit(done('msg-1'))

    const roles = session.entries.value.map((e) => e.role)
    expect(roles).toEqual(['user', 'assistant'])
    const assistant = session.entries.value[1]
    expect(assistant).toMatchObject({
      role: 'assistant',
      streaming: false
    })
    expect(session.isStreaming.value).toBe(false)
  })

  it('tracks each durable thread start once with its initiating source', async () => {
    const onThreadStarted = vi.fn()
    const { source } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest(),
      events: source,
      onThreadStarted
    })
    session.start()

    await session.sendMessage('first')
    expect(onThreadStarted).toHaveBeenCalledExactlyOnceWith('first_open')

    session.newChat('new_chat_button')
    await session.sendMessage('second')
    expect(onThreadStarted.mock.calls).toEqual([
      ['first_open'],
      ['new_chat_button']
    ])
  })

  it('reports an agent event for a hydrating thread before the hydrate settles', async () => {
    const onAgentEvent = vi.fn()
    const rest = fakeRest({ getMessages: vi.fn(hangingGetMessages) })
    const { source, emit } = fakeEvents()
    useAgentConversationStore().setThreadId('th-1')
    const session = useAgentSession({ rest, events: source, onAgentEvent })
    session.start()
    await vi.waitFor(() => expect(rest.getMessages).toHaveBeenCalledOnce())
    const restartSucceeded = wire({
      type: 'agent_tool_call',
      data: {
        tool_call_id: 'call-restart',
        tool_name: 'restart_comfyui',
        status: 'success',
        duration_ms: 900,
        thread_id: 'th-1',
        message_id: 'msg-1'
      }
    })

    emit(restartSucceeded)

    expect(onAgentEvent).toHaveBeenCalledExactlyOnceWith(restartSucceeded)
  })

  it.for(['success', 'failure', 'new-chat', 'newer-chat', 'cancelled'])(
    'activates only a ready current selection after %s',
    async (outcome) => {
      let activeThreadId: string | null = null
      let finishRestoration = (_ready: boolean) => {}
      const restoration = new Promise<boolean>((resolve) => {
        finishRestoration = resolve
      })
      let startRestoration = () => {}
      const restorationStarted = new Promise<void>((resolve) => {
        startRestoration = resolve
      })
      const restored = vi
        .fn(async () => true)
        .mockImplementationOnce(() => {
          startRestoration()
          return restoration
        })
      const session = useAgentSession({
        rest: fakeRest(),
        events: fakeEvents().source,
        onThreadActivated: (id) => {
          activeThreadId = id
        },
        workflow: { current: () => undefined, adopted: vi.fn(), restored }
      })
      session.start()
      await session.sendMessage('First chat')
      expect(activeThreadId).toBe('th-1')

      let navigationCurrent = true
      const opening = session.loadThread('th-pending', () => navigationCurrent)
      await restorationStarted
      expect(activeThreadId).toBe('th-1')

      if (outcome === 'new-chat') session.newChat()
      if (outcome === 'newer-chat') await session.loadThread('th-newer')
      if (outcome === 'cancelled') navigationCurrent = false
      finishRestoration(outcome !== 'failure')
      expect(await opening).toBe(outcome === 'success')
      expect(activeThreadId).toBe(
        outcome === 'success'
          ? 'th-pending'
          : outcome === 'new-chat'
            ? null
            : outcome === 'newer-chat'
              ? 'th-newer'
              : 'th-1'
      )
      session.stop()
    }
  )

  it.for(['loads', 'fails'])(
    'keeps the open chat until a kept-open load %s',
    async (outcome) => {
      let answer = (_loaded: boolean) => {}
      const getMessages = vi.fn((threadId: string): Promise<AgentMessages> =>
        threadId === 'th-next'
          ? new Promise((resolve, reject) => {
              answer = (loaded) =>
                loaded ? resolve([]) : reject(new Error('unavailable'))
            })
          : Promise.resolve([])
      )
      const session = useAgentSession({
        rest: fakeRest({ getMessages }),
        events: fakeEvents().source
      })
      session.start()
      await session.sendMessage('First chat')

      const opening = session.loadThread('th-next', () => true, {
        keepOpenChatUntilLoaded: true
      })
      expect(session.threadId.value).toBe('th-1')
      expect(session.isTranscriptReady.value).toBe(true)

      answer(outcome === 'loads')

      expect(await opening).toBe(outcome === 'loads')
      expect(session.threadId.value).toBe(
        outcome === 'loads' ? 'th-next' : 'th-1'
      )
      expect(session.notices.value).toEqual([])
      session.stop()
    }
  )

  function keptOpenSession(
    restored: (isCurrent: () => boolean) => Promise<boolean> | boolean
  ) {
    const onThreadActivated = vi.fn()
    const session = useAgentSession({
      rest: fakeRest(),
      events: fakeEvents().source,
      onThreadActivated,
      workflow: {
        current: () => undefined,
        adopted: vi.fn(),
        restored: (_workflowId, isCurrent) => restored(isCurrent)
      }
    })
    session.start()
    return { session, onThreadActivated }
  }

  it.for([
    { restore: 'fails', restored: () => false },
    {
      restore: 'throws',
      restored: (): boolean => {
        throw new Error('restore failed')
      }
    }
  ])(
    'reports a kept-open switch whose workflow restore $restore as failed, without activating it',
    async ({ restored }) => {
      const { session, onThreadActivated } = keptOpenSession(restored)

      const opened = await session.loadThread('th-next', () => true, {
        keepOpenChatUntilLoaded: true
      })

      expect(opened).toBe(false)
      expect(onThreadActivated).not.toHaveBeenCalledWith('th-next')
      expect(
        localStorage.getItem(StorageKeys.agentThread('personal'))
      ).toBeNull()
      expect(session.notices.value).toEqual([])
      session.stop()
    }
  )

  it('finishes, but no longer navigates for, a kept-open switch the user moved on from', async () => {
    let navigationCurrent = true
    let restoreWasCurrent: boolean | undefined
    const { session, onThreadActivated } = keptOpenSession((isCurrent) => {
      navigationCurrent = false
      restoreWasCurrent = isCurrent()
      return true
    })

    const opened = await session.loadThread(
      'th-next',
      () => navigationCurrent,
      { keepOpenChatUntilLoaded: true }
    )

    expect(restoreWasCurrent).toBe(false)
    expect(opened).toBe(false)
    expect(session.threadId.value).toBe('th-next')
    expect(onThreadActivated).toHaveBeenLastCalledWith('th-next')
    expect(localStorage.getItem(StorageKeys.agentThread('personal'))).toBe(
      'th-next'
    )
    session.stop()
  })

  it('(b) a second send posts to the adopted threadId, not new', async () => {
    const postMessage = vi
      .fn<
        (threadId: string, req: PostMessageInput) => Promise<AgentTurnAccepted>
      >()
      .mockResolvedValueOnce({ thread_id: 'th-9', message_id: 'msg-1' })
      .mockResolvedValueOnce({ thread_id: 'th-9', message_id: 'msg-2' })
    const rest = fakeRest({ postMessage })
    const { source } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()

    await session.sendMessage('first')
    await session.sendMessage('second')

    expect(postMessage.mock.calls[0][0]).toBe('new')
    expect(postMessage.mock.calls[1][0]).toBe('th-9')
  })

  it('keeps an earlier failed message visible when a later send adopts the blank chat thread', async () => {
    const postMessage = vi
      .fn<AgentRestClient['postMessage']>()
      .mockRejectedValueOnce(
        new AgentApiError('Server failed before accepting', 500, undefined)
      )
      .mockResolvedValueOnce({ thread_id: 'th-9', message_id: 'msg-2' })
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source
    })
    session.start()

    expect(
      await session.sendMessage(
        'Failed first message',
        undefined,
        undefined,
        undefined,
        undefined,
        'cm-failed'
      )
    ).toBe(false)
    expect(session.entries.value).toContainEqual(
      expect.objectContaining({
        id: 'cm-failed',
        role: 'user',
        text: 'Failed first message',
        pending: expect.objectContaining({ status: 'failed' })
      })
    )

    expect(
      await session.sendMessage(
        'Accepted second message',
        undefined,
        undefined,
        undefined,
        undefined,
        'cm-accepted'
      )
    ).toBe(true)
    expect(session.threadId.value).toBe('th-9')
    expect(session.entries.value).toMatchObject([
      {
        id: 'cm-failed',
        role: 'user',
        text: 'Failed first message',
        pending: { status: 'failed' }
      },
      { id: 'msg-2', role: 'user', text: 'Accepted second message' },
      { id: 'msg-2', role: 'assistant' }
    ])
  })

  it('keeps an earlier failed blank-chat message bound to the new thread when the second send finishes in the background', async () => {
    let resolveSecond!: (ack: AgentTurnAccepted) => void
    const secondPost = new Promise<AgentTurnAccepted>((resolve) => {
      resolveSecond = resolve
    })
    const postMessage = vi
      .fn<AgentRestClient['postMessage']>()
      .mockRejectedValueOnce(
        new AgentApiError('Server failed before accepting', 500, undefined)
      )
      .mockImplementationOnce(() => secondPost)
    const getMessages = vi
      .fn<AgentRestClient['getMessages']>()
      .mockResolvedValue([
        {
          id: 'u-2',
          thread_id: 'th-bg-adopted',
          turn_id: 'msg-2',
          seq: 1,
          role: 'user',
          status: 'complete',
          content: { text: 'Accepted offscreen' }
        },
        {
          id: 'a-2',
          thread_id: 'th-bg-adopted',
          turn_id: 'msg-2',
          seq: 2,
          role: 'assistant',
          status: 'complete',
          content: { text: 'Done' }
        }
      ])
    const session = useAgentSession({
      rest: fakeRest({ postMessage, getMessages }),
      events: fakeEvents().source
    })
    session.start()

    expect(
      await session.sendMessage(
        'Failed first offscreen',
        undefined,
        undefined,
        undefined,
        undefined,
        'cm-failed-bg'
      )
    ).toBe(false)

    const inFlight = session.sendMessage(
      'Accepted offscreen',
      undefined,
      undefined,
      undefined,
      undefined,
      'cm-accepted-bg'
    )
    session.newChat()
    resolveSecond({ thread_id: 'th-bg-adopted', message_id: 'msg-2' })
    expect(await inFlight).toBe(true)

    expect(await session.loadThread('th-bg-adopted')).toBe(true)
    expect(session.entries.value).toMatchObject([
      {
        id: 'cm-failed-bg',
        role: 'user',
        text: 'Failed first offscreen',
        pending: { status: 'failed' }
      },
      { id: 'msg-2', role: 'user', text: 'Accepted offscreen' },
      { id: 'msg-2', role: 'assistant' }
    ])
  })

  it('(b2) a remounted session continues the persisted thread, not a new one', async () => {
    const postMessage = vi
      .fn<
        (threadId: string, req: PostMessageInput) => Promise<AgentTurnAccepted>
      >()
      .mockResolvedValueOnce({ thread_id: 'th-9', message_id: 'msg-1' })
      .mockResolvedValueOnce({ thread_id: 'th-9', message_id: 'msg-2' })
    const rest = fakeRest({ postMessage })

    const first = useAgentSession({ rest, events: fakeEvents().source })
    first.start()
    await first.sendMessage('first')
    first.stop()

    const second = useAgentSession({ rest, events: fakeEvents().source })
    second.start()
    await second.sendMessage('second')

    expect(postMessage.mock.calls[0][0]).toBe('new')
    expect(postMessage.mock.calls[1][0]).toBe('th-9')
  })

  it('(b3) a stale stop() from a superseded session leaves the live turn untouched', async () => {
    const rest = fakeRest()
    const conversation = useAgentConversationStore()

    const first = useAgentSession({ rest, events: fakeEvents().source })
    first.start()
    conversation.startTurn('turn-live' as TurnId)

    const second = useAgentSession({ rest, events: fakeEvents().source })
    second.start()
    first.stop()
    await Promise.resolve()
    expect(conversation.activeTurnId).toBe('turn-live')

    second.stop()
    await Promise.resolve()
    expect(conversation.activeTurnId).toBeNull()
  })

  it('(b4) a close with no successor still aborts once the microtask flushes', async () => {
    const conversation = useAgentConversationStore()
    const session = useAgentSession({
      rest: fakeRest(),
      events: fakeEvents().source
    })
    session.start()
    conversation.startTurn('turn-live' as TurnId)

    session.stop()
    expect(conversation.activeTurnId).toBe('turn-live')

    await Promise.resolve()
    expect(conversation.activeTurnId).toBeNull()
  })

  // PM-1776 / PM-1682. (b4) above is the minimize, which abandons the turn
  // locally while the server keeps running it; this is the reopen.
  it('(b4a) a reopen over a turn the server still runs restores it as live', async () => {
    const conversation = useAgentConversationStore()
    const rest = fakeRest({
      getMessages: vi.fn(async (): Promise<AgentMessages> => [
        historyRow(1, 'user', 'turn-1', 'add an audio output node'),
        {
          ...historyRow(2, 'assistant', 'turn-1', '', 'msg-1'),
          content: {},
          status: 'streaming'
        }
      ])
    })

    const minimized = useAgentSession({ rest, events: fakeEvents().source })
    minimized.start()
    await minimized.sendMessage('add an audio output node')
    minimized.stop()
    await Promise.resolve()
    expect(conversation.activeTurnId).toBeNull()

    const reopened = useAgentSession({ rest, events: fakeEvents().source })
    reopened.start()

    await vi.waitFor(() => expect(reopened.isStreaming.value).toBe(true))
    expect(conversation.activeTurnId).toBe('msg-1')
  })

  it('keeps socket parts and releases the composer when a settled snapshot read fails', async () => {
    const readFailure = new AgentApiError('history unavailable', 503, undefined)
    let rejectSettledRead: ((error: AgentApiError) => void) | undefined
    const getMessages = vi
      .fn<AgentRestClient['getMessages']>()
      .mockResolvedValueOnce([
        historyRow(1, 'user', 'turn-1', 'add an audio output node'),
        {
          ...historyRow(2, 'assistant', 'turn-1', '', 'msg-1'),
          content: {},
          status: 'streaming'
        }
      ])
      .mockImplementationOnce(hangingGetMessages)
      .mockImplementationOnce(
        () =>
          new Promise<AgentMessages>((_resolve, reject) => {
            rejectSettledRead = reject
          })
      )
      .mockRejectedValue(readFailure)
    const conversation = useAgentConversationStore()
    conversation.setThreadId('th-1')
    const { source, emit } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ getMessages }),
      events: source
    })
    session.start()
    await vi.waitFor(() => expect(getMessages).toHaveBeenCalledTimes(2))

    emit(thinking('msg-1', 'live after reload'))
    emit(done('msg-1'))

    expect(session.isStreaming.value).toBe(false)
    expect(session.entries.value.at(-1)).toMatchObject({
      role: 'assistant',
      parts: [
        {
          type: 'thinking',
          text: 'live after reload',
          state: 'done'
        }
      ]
    })
    await vi.waitFor(() => expect(getMessages).toHaveBeenCalledTimes(3))
    assert.exists(rejectSettledRead)
    vi.useFakeTimers()
    try {
      rejectSettledRead(readFailure)
      await vi.advanceTimersByTimeAsync(40_000)
    } finally {
      vi.useRealTimers()
    }

    expect(getMessages).toHaveBeenCalledTimes(8)
    expect(reportError).toHaveBeenCalledTimes(1)
    expect(reportError).toHaveBeenCalledWith(readFailure, {
      surface: 'agent',
      errorType: 'failure_recovering_agent_turn'
    })
    expect(session.entries.value.at(-1)).toMatchObject({
      role: 'assistant',
      parts: [
        {
          type: 'thinking',
          text: 'live after reload',
          state: 'done'
        }
      ]
    })

    conversation.reconcileSettledTurn(
      { threadId: 'th-1', messageId: toTurnId('msg-1') },
      [{ type: 'text', text: 'a later read', state: 'done' }]
    )
    expect(session.entries.value.at(-1)).toMatchObject({
      parts: [{ type: 'thinking', text: 'live after reload' }]
    })
  })

  it('does not retry a settled snapshot read the server refused', async () => {
    const refused = new AgentApiError('unauthorized', 401, undefined)
    const getMessages = vi
      .fn<AgentRestClient['getMessages']>()
      .mockResolvedValueOnce([
        historyRow(1, 'user', 'turn-1', 'add an audio output node'),
        {
          ...historyRow(2, 'assistant', 'turn-1', '', 'msg-1'),
          content: {},
          status: 'streaming'
        }
      ])
      .mockImplementationOnce(hangingGetMessages)
      .mockRejectedValue(refused)
    const conversation = useAgentConversationStore()
    conversation.setThreadId('th-1')
    const { source, emit } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ getMessages }),
      events: source
    })
    session.start()
    await vi.waitFor(() => expect(getMessages).toHaveBeenCalledTimes(2))

    vi.useFakeTimers()
    try {
      emit(thinking('msg-1', 'live after reload'))
      emit(done('msg-1'))
      await vi.advanceTimersByTimeAsync(40_000)
    } finally {
      vi.useRealTimers()
    }

    expect(getMessages).toHaveBeenCalledTimes(3)
    expect(reportError).toHaveBeenCalledTimes(1)
    expect(reportError).toHaveBeenCalledWith(refused, {
      surface: 'agent',
      errorType: 'failure_recovering_agent_turn'
    })
  })

  it('reports a settled snapshot read that is still failing when its deadline passes', async () => {
    const slowFailure = new AgentApiError('gateway timeout', 504, undefined)
    const getMessages = vi
      .fn<AgentRestClient['getMessages']>()
      .mockResolvedValueOnce([
        historyRow(1, 'user', 'turn-1', 'add an audio output node'),
        {
          ...historyRow(2, 'assistant', 'turn-1', '', 'msg-1'),
          content: {},
          status: 'streaming'
        }
      ])
      .mockImplementationOnce(hangingGetMessages)
      .mockImplementation(
        () =>
          new Promise<AgentMessages>((_resolve, reject) => {
            setTimeout(() => reject(slowFailure), 25_000)
          })
      )
    const conversation = useAgentConversationStore()
    conversation.setThreadId('th-1')
    const { source, emit } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ getMessages }),
      events: source
    })
    session.start()
    await vi.waitFor(() => expect(getMessages).toHaveBeenCalledTimes(2))

    vi.useFakeTimers()
    try {
      emit(thinking('msg-1', 'live after reload'))
      emit(done('msg-1'))
      await vi.advanceTimersByTimeAsync(90_000)
    } finally {
      vi.useRealTimers()
    }

    expect(reportError).toHaveBeenCalledTimes(1)
    expect(reportError).toHaveBeenCalledWith(slowFailure, {
      surface: 'agent',
      errorType: 'failure_recovering_agent_turn'
    })
  })

  it('reads a settled snapshot turn again after a transient read failure', async () => {
    const getMessages = vi
      .fn<AgentRestClient['getMessages']>()
      .mockResolvedValueOnce([
        historyRow(1, 'user', 'turn-1', 'add an audio output node'),
        {
          ...historyRow(2, 'assistant', 'turn-1', '', 'msg-1'),
          content: {},
          status: 'streaming'
        }
      ])
      .mockImplementationOnce(hangingGetMessages)
      .mockRejectedValueOnce(
        new AgentApiError('history unavailable', 503, undefined)
      )
      .mockResolvedValueOnce([
        historyRow(1, 'user', 'turn-1', 'add an audio output node'),
        {
          ...historyRow(2, 'assistant', 'turn-1', 'Added it.', 'msg-1'),
          content: {
            text: 'Added it.',
            thinking: [{ text: 'before the reload' }]
          }
        }
      ])
    const conversation = useAgentConversationStore()
    conversation.setThreadId('th-1')
    const { source, emit } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ getMessages }),
      events: source
    })
    session.start()
    await vi.waitFor(() => expect(getMessages).toHaveBeenCalledTimes(2))

    emit(thinking('msg-1', 'live after reload'))
    emit(done('msg-1'))

    await vi.waitFor(
      () =>
        expect(session.entries.value.at(-1)).toMatchObject({
          role: 'assistant',
          parts: [{ type: 'thinking', text: 'before the reload' }, {}]
        }),
      { timeout: 5000 }
    )
    expect(reportError).not.toHaveBeenCalled()
  })

  it('reads a settled snapshot turn again while its row still reads as streaming', async () => {
    const streamingRow = {
      ...historyRow(2, 'assistant', 'turn-1', '', 'msg-1'),
      content: {},
      status: 'streaming' as const
    }
    const getMessages = vi
      .fn<AgentRestClient['getMessages']>()
      .mockResolvedValueOnce([
        historyRow(1, 'user', 'turn-1', 'add an audio output node'),
        streamingRow
      ])
      .mockImplementationOnce(hangingGetMessages)
      .mockResolvedValueOnce([
        historyRow(1, 'user', 'turn-1', 'add an audio output node'),
        streamingRow
      ])
      .mockResolvedValueOnce([
        historyRow(1, 'user', 'turn-1', 'add an audio output node'),
        {
          ...historyRow(2, 'assistant', 'turn-1', 'Added it.', 'msg-1'),
          content: {
            text: 'Added it.',
            thinking: [{ text: 'before the reload' }]
          }
        }
      ])
    const conversation = useAgentConversationStore()
    conversation.setThreadId('th-1')
    const { source, emit } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ getMessages }),
      events: source
    })
    session.start()
    await vi.waitFor(() => expect(getMessages).toHaveBeenCalledTimes(2))

    emit(thinking('msg-1', 'live after reload'))
    emit(done('msg-1'))

    await vi.waitFor(
      () => {
        const last = session.entries.value.at(-1)
        expect(
          last?.role === 'assistant'
            ? last.parts.flatMap((part) =>
                part.type === 'thinking' ? [part.text] : []
              )
            : []
        ).toContain('before the reload')
      },
      { timeout: 5000 }
    )
  })

  it('honors a hydrate deferred behind an in-flight settled snapshot read', async () => {
    const restored: AgentMessages = [
      historyRow(1, 'user', 'turn-1', 'add an audio output node'),
      {
        ...historyRow(2, 'assistant', 'turn-1', '', 'msg-1'),
        content: {},
        status: 'streaming'
      }
    ]
    const finished: AgentMessages = [
      historyRow(1, 'user', 'turn-1', 'add an audio output node'),
      {
        ...historyRow(2, 'assistant', 'turn-1', 'Added it.', 'msg-1'),
        content: {
          text: 'Added it.',
          thinking: [{ text: 'before the reload' }]
        }
      }
    ]
    let settleRead: ((history: AgentMessages) => void) | undefined
    const getMessages = vi
      .fn<AgentRestClient['getMessages']>()
      .mockResolvedValueOnce(restored)
      .mockImplementationOnce(hangingGetMessages)
      .mockImplementationOnce(
        () =>
          new Promise<AgentMessages>((resolve) => {
            settleRead = resolve
          })
      )
      .mockResolvedValueOnce(restored)
      .mockResolvedValue(finished)
    const conversation = useAgentConversationStore()
    conversation.setThreadId('th-1')
    const { source, emit } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ getMessages }),
      events: source
    })
    session.start()
    await vi.waitFor(() => expect(getMessages).toHaveBeenCalledTimes(2))

    emit(thinking('msg-1', 'live after reload'))
    emit(done('msg-1'))
    await vi.waitFor(() => expect(getMessages).toHaveBeenCalledTimes(3))

    session.newChat('new_chat_button')
    void session.loadThread('th-1')
    await vi.waitFor(() => expect(session.isStreaming.value).toBe(true))

    assert.exists(settleRead)
    settleRead(finished)

    await vi.waitFor(() => expect(session.isStreaming.value).toBe(false), {
      timeout: 2000
    })
    expect(conversation.activeTurnId).toBeNull()
  })

  it('re-attaches to the running turn when a send is refused with TURN_IN_PROGRESS', async () => {
    const conversation = useAgentConversationStore()
    const postMessage = vi
      .fn<
        (threadId: string, req: PostMessageInput) => Promise<AgentTurnAccepted>
      >()
      .mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-1' })
      .mockRejectedValue(
        new AgentApiError(
          'a turn is already in progress for this thread',
          409,
          {
            error: 'a turn is already in progress for this thread',
            type: 'TURN_IN_PROGRESS',
            active_message_id: 'msg-2',
            turn_id: 'turn-2'
          }
        )
      )
    const rest = fakeRest({
      postMessage,
      getMessages: vi.fn(async (): Promise<AgentMessages> => [
        historyRow(1, 'user', 'turn-1', 'add an audio output node'),
        historyRow(2, 'assistant', 'turn-1', 'Done.', 'msg-1'),
        historyRow(3, 'user', 'turn-2', 'run it again', 'row-3'),
        {
          ...historyRow(4, 'assistant', 'turn-2', '', 'msg-2'),
          content: {},
          status: 'streaming'
        }
      ])
    })
    const { source, emit } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()

    await session.sendMessage('add an audio output node')
    emit({
      type: 'agent_message_done',
      data: { message_id: 'msg-1', thread_id: 'th-1' }
    })
    expect(session.isStreaming.value).toBe(false)

    expect(await session.sendMessage('and now add a save node')).toBe(false)

    await vi.waitFor(() => expect(session.isStreaming.value).toBe(true))
    expect(conversation.activeTurnId).toBe('msg-2')
    expect(session.entries.value.at(-1)).toMatchObject({
      role: 'user',
      text: 'and now add a save node',
      pending: {
        status: 'failed',
        failure: {
          kind: 'turn_in_progress',
          message:
            'This chat still has a response running. Wait for it to finish, or stop it, then send again.'
        }
      }
    })
    expect(reportError).toHaveBeenCalledWith(expect.any(AgentApiError), {
      surface: 'agent',
      errorType: 'agent_send_message_failed',
      tags: expect.objectContaining({ status: 409, reattached: true })
    })
  })

  it('does not let a timed-out re-attachment replace a newer turn', async () => {
    vi.useFakeTimers()
    try {
      let resolveHistory: ((history: AgentMessages) => void) | undefined
      const postMessage = vi
        .fn<
          (
            threadId: string,
            req: PostMessageInput
          ) => Promise<AgentTurnAccepted>
        >()
        .mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-1' })
        .mockRejectedValueOnce(
          new AgentApiError('turn in progress', 409, {
            error: 'turn in progress',
            type: 'TURN_IN_PROGRESS',
            active_message_id: 'msg-2',
            turn_id: 'turn-2'
          })
        )
        .mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-3' })
      const getMessages = vi.fn(
        () =>
          new Promise<AgentMessages>((resolve) => {
            resolveHistory = resolve
          })
      )
      const { source, emit } = fakeEvents()
      const session = useAgentSession({
        rest: fakeRest({ postMessage, getMessages }),
        events: source
      })
      session.start()
      await session.sendMessage('first')
      emit(done('msg-1'))

      const refused = session.sendMessage('refused')
      await vi.waitFor(() => expect(getMessages).toHaveBeenCalledOnce())
      await vi.advanceTimersByTimeAsync(5_000)
      await refused
      expect(session.entries.value.at(-1)).toMatchObject({
        role: 'user',
        text: 'refused',
        pending: {
          status: 'failed',
          failure: {
            kind: 'turn_in_progress',
            message: 'A reply was still running in this chat.'
          }
        }
      })
      expect(reportError).toHaveBeenCalledWith(expect.any(AgentApiError), {
        surface: 'agent',
        errorType: 'agent_send_message_failed',
        tags: expect.objectContaining({ status: 409, reattached: false })
      })
      await session.sendMessage('newer')

      resolveHistory?.([
        historyRow(1, 'user', 'turn-2', 'other client'),
        {
          ...historyRow(2, 'assistant', 'turn-2', '', 'msg-2'),
          content: {},
          status: 'streaming'
        }
      ])
      await Promise.resolve()

      expect(useAgentConversationStore().activeTurnId).toBe('msg-3')
      expect(
        session.entries.value
          .filter((entry) => entry.role === 'user')
          .map((entry) => entry.text)
      ).toEqual(['first', 'newer', 'refused'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('records no failed send when the re-read finds the refused thread deleted', async () => {
    const postMessage = vi
      .fn<
        (threadId: string, req: PostMessageInput) => Promise<AgentTurnAccepted>
      >()
      .mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-1' })
      .mockRejectedValue(
        new AgentApiError('turn in progress', 409, {
          error: 'turn in progress',
          type: 'TURN_IN_PROGRESS',
          active_message_id: 'msg-2'
        })
      )
    const getMessages = vi.fn(async (): Promise<AgentMessages> => {
      throw new AgentApiError('thread not found', 404, {
        error: 'thread not found'
      })
    })
    const { source, emit } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ postMessage, getMessages }),
      events: source
    })
    session.start()
    await session.sendMessage('first')
    emit(done('msg-1'))

    await session.sendMessage('refused')

    expect(
      session.entries.value.filter((entry) => entry.role === 'user')
    ).not.toContainEqual(expect.objectContaining({ text: 'refused' }))
  })

  it('leaves an undiscriminated 409 on an existing thread as a plain failure', async () => {
    const postMessage = vi
      .fn<
        (threadId: string, req: PostMessageInput) => Promise<AgentTurnAccepted>
      >()
      .mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-1' })
      .mockRejectedValue(
        new AgentApiError('conflict', 409, { error: 'conflict' })
      )
    const rest = fakeRest({ postMessage })
    const { source, emit } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()

    await session.sendMessage('make a cat')
    emit({
      type: 'agent_message_done',
      data: { message_id: 'msg-1', thread_id: 'th-1' }
    })

    await session.sendMessage('make it orange')

    expect(rest.getMessages).not.toHaveBeenCalled()
    expect(session.isStreaming.value).toBe(false)
    expect(session.entries.value.at(-1)).toMatchObject({
      role: 'user',
      text: 'make it orange',
      pending: {
        status: 'failed',
        failure: {
          kind: 'request',
          message: 'Message failed to send: conflict'
        }
      }
    })
  })

  // The other half of (b4a): `subscribe()` runs before the GET resolves, and
  // the reopen dropped its background turns, so a done arriving in that window
  // has nowhere to land. Lost, it would leave the restored turn running for
  // good -- Stop answered 409 and swallowed, Send never offered.
  it('(b4b) a done that lands while the reopen is hydrating still settles the turn', async () => {
    const conversation = useAgentConversationStore()
    let deliverHistory: ((history: AgentMessages) => void) | undefined
    const rest = fakeRest({
      getMessages: vi.fn(
        () =>
          new Promise<AgentMessages>((resolve) => {
            deliverHistory = resolve
          })
      )
    })

    const minimized = useAgentSession({ rest, events: fakeEvents().source })
    minimized.start()
    await minimized.sendMessage('add an audio output node')
    minimized.stop()
    await Promise.resolve()

    const { source, emit } = fakeEvents()
    const reopened = useAgentSession({ rest, events: source })
    reopened.start()

    emit(done('msg-1'))
    assert(deliverHistory !== undefined)
    deliverHistory([
      historyRow(1, 'user', 'turn-1', 'add an audio output node'),
      {
        ...historyRow(2, 'assistant', 'turn-1', '', 'msg-1'),
        content: {},
        status: 'streaming'
      }
    ])

    await vi.waitFor(() =>
      expect(conversation.messages.map((message) => message.id)).toEqual([
        'turn-1'
      ])
    )
    expect(reopened.isStreaming.value).toBe(false)
    expect(conversation.activeTurnId).toBeNull()
  })

  it('(b4u) routes a terminal frame to a background turn before hydration capture', async () => {
    const conversation = useAgentConversationStore()
    const rest = fakeRest({ getMessages: vi.fn(hangingGetMessages) })
    const { source, emit } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()

    conversation.setThreadId('th-1')
    conversation.startTurn('msg-1' as TurnId)
    conversation.stashActiveTurn()
    void session.loadThread('th-1')
    conversation.setThreadId('th-2')

    emit(done('msg-1'))

    expect(conversation.liveTurns()).toEqual([])
  })

  // (b4u)'s same-thread sibling. The store deliberately leaves an older stash
  // routable when a newer turn takes the slot on the thread being displayed, so
  // the frame has a transport here too -- capturing it defers delivery onto a
  // drain that a mailbox expiry can cancel outright.
  it('(b4v) routes a terminal frame to a same-thread stash before hydration capture', async () => {
    const conversation = useAgentConversationStore()
    const rest = fakeRest({ getMessages: vi.fn(hangingGetMessages) })
    const { source, emit } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()

    conversation.setThreadId('th-1')
    conversation.startTurn('msg-1' as TurnId)
    conversation.stashActiveTurn()
    void session.loadThread('th-1')
    conversation.startTurn('msg-2' as TurnId)

    emit(done('msg-1'))

    expect(conversation.liveTurns()).toEqual([
      { threadId: 'th-1', messageId: 'msg-2' }
    ])
  })

  // Reopening over a turn this client never started is the state that buffers a
  // frame: nothing is live locally, so `ingest` has nowhere to route it. A
  // local turn would not do -- a stash keeps its transport, and a frame it can
  // still receive is delivered rather than held ((b4v)).
  it('(b4n) isolates a failed replay frame and still delivers the terminal frame after it', async () => {
    const conversation = useAgentConversationStore()
    let deliverHistory: ((history: AgentMessages) => void) | undefined
    const rest = fakeRest({
      getMessages: vi.fn(
        () =>
          new Promise<AgentMessages>((resolve) => {
            deliverHistory = resolve
          })
      )
    })
    const { source, emit } = fakeEvents()
    const session = useAgentSession({
      rest,
      events: source,
      workflow: {
        current: () => undefined,
        adopted: () => undefined,
        activeTab: () => {
          throw new Error('panel was torn down')
        }
      }
    })
    conversation.setThreadId('th-1')
    session.start()
    await vi.waitFor(() => expect(rest.getMessages).toHaveBeenCalledOnce())

    emit(
      wire({
        type: 'agent_active_tab',
        data: {
          thread_id: 'th-1',
          message_id: 'msg-1',
          workflow_id: 'wf-1'
        }
      })
    )
    emit(done('msg-1'))
    assert(deliverHistory !== undefined)
    deliverHistory([
      historyRow(1, 'user', 'turn-1', 'go'),
      {
        ...historyRow(2, 'assistant', 'turn-1', '', 'msg-1'),
        content: {},
        status: 'streaming'
      }
    ])

    await vi.waitFor(() => expect(conversation.activeTurnId).toBeNull())
    expect(session.isStreaming.value).toBe(false)
    expect(
      vi
        .mocked(reportError)
        .mock.calls.filter(
          ([, metadata]) =>
            metadata.errorType === 'agent_hydration_replay_failed'
        )
    ).toHaveLength(1)
    expect(reportError).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ errorType: 'agent_history_load_failed' })
    )
  })

  // A buffered frame defers, it does not disappear: the hydrate that armed the
  // buffer may never reach its own replay, and the background turn waiting on
  // that done is the one `resumeBackgroundTurn` would otherwise restore as
  // permanently running.
  it('(b4c) a superseded hydrate still delivers the done its stashed turn waits on', async () => {
    const conversation = useAgentConversationStore()
    let deliverHistory: ((history: AgentMessages) => void) | undefined
    const rest = fakeRest({
      getMessages: vi.fn(
        () =>
          new Promise<AgentMessages>((resolve) => {
            deliverHistory = resolve
          })
      )
    })
    const { source, emit } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()
    await session.sendMessage('add an audio output node')
    emit(thinking('msg-1', 'planning'))
    expect(session.isStreaming.value).toBe(true)

    // Re-selecting the open thread stashes the live turn and starts a hydrate;
    // New chat abandons that hydrate while its GET is still in flight.
    const reselect = session.loadThread('th-1')
    session.newChat('new_chat_button')

    emit(done('msg-1'))
    assert(deliverHistory !== undefined)
    deliverHistory([])
    await reselect

    conversation.setThreadId('th-1')
    conversation.resumeBackgroundTurn()

    expect(conversation.isStreaming).toBe(false)
  })

  // A panel can close after the terminal frame was buffered but before its
  // history request installs a transport. The successor must own that frame:
  // replaying it during stop has no active turn to settle.
  it('(b4d) hands a buffered done to the successor when the panel closes mid-fetch', async () => {
    const conversation = useAgentConversationStore()
    const rest = fakeRest({
      getMessages: vi.fn(() => new Promise<AgentMessages>(() => {}))
    })
    const { source, emit } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()
    await session.sendMessage('go')
    emit(thinking('msg-1', 'planning'))

    void session.loadThread('th-1')
    emit(done('msg-1'))
    session.stop()
    await Promise.resolve()
    expect(conversation.activeTurnId).toBeNull()

    const reopened = useAgentSession({
      rest: fakeRest({
        getMessages: vi.fn(async (): Promise<AgentMessages> => [
          historyRow(1, 'user', 'turn-1', 'go'),
          {
            ...historyRow(2, 'assistant', 'turn-1', '', 'msg-1'),
            content: {},
            status: 'streaming'
          }
        ])
      }),
      events: fakeEvents().source
    })
    reopened.start()

    await vi.waitFor(() => {
      expect(conversation.messages.map((message) => message.id)).toEqual([
        'turn-1'
      ])
      expect(reopened.isStreaming.value).toBe(false)
      expect(conversation.activeTurnId).toBeNull()
    })
  })

  it('(b4j) captures a terminal frame after handoff expiry while hydration is pending', async () => {
    vi.useFakeTimers()
    try {
      const conversation = useAgentConversationStore()
      let deliverHistory: ((history: AgentMessages) => void) | undefined
      const rest = fakeRest({
        getMessages: vi.fn(
          () =>
            new Promise<AgentMessages>((resolve) => {
              deliverHistory = resolve
            })
        )
      })
      const { source, emit } = fakeEvents()
      conversation.setThreadId('th-1')
      const session = useAgentSession({ rest, events: source })
      session.start()
      await vi.waitFor(() => expect(rest.getMessages).toHaveBeenCalledOnce())

      await vi.advanceTimersByTimeAsync(30_001)
      emit(done('msg-1'))
      assert(deliverHistory !== undefined)
      deliverHistory([
        historyRow(1, 'user', 'turn-1', 'go'),
        {
          ...historyRow(2, 'assistant', 'turn-1', '', 'msg-1'),
          content: {},
          status: 'streaming'
        }
      ])

      await vi.waitFor(() => expect(conversation.activeTurnId).toBeNull())
      expect(session.isStreaming.value).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('(b4p) captures a terminal frame past the mailbox TTL while hydration is pending', async () => {
    vi.useFakeTimers()
    try {
      const conversation = useAgentConversationStore()
      let deliverHistory: ((history: AgentMessages) => void) | undefined
      const rest = fakeRest({
        getMessages: vi.fn(
          () =>
            new Promise<AgentMessages>((resolve) => {
              deliverHistory = resolve
            })
        )
      })
      const { source, emit } = fakeEvents()
      conversation.setThreadId('th-1')
      const session = useAgentSession({ rest, events: source })
      session.start()
      await vi.waitFor(() => expect(rest.getMessages).toHaveBeenCalledOnce())

      // Past the handoff into the mailbox, then past the mailbox's own TTL --
      // the GET has still not come back, so there is nothing else left to
      // settle the turn the transcript is about to report as streaming.
      await vi.advanceTimersByTimeAsync(30_001)
      await vi.advanceTimersByTimeAsync(5 * 60_000 + 1)
      emit(done('msg-1'))
      assert(deliverHistory !== undefined)
      deliverHistory([
        historyRow(1, 'user', 'turn-1', 'go'),
        {
          ...historyRow(2, 'assistant', 'turn-1', '', 'msg-1'),
          content: {},
          status: 'streaming'
        }
      ])

      await vi.waitFor(() => expect(conversation.activeTurnId).toBeNull())
      expect(session.isStreaming.value).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('(b4o) keeps a pending mailbox when later threads overflow the cap', async () => {
    vi.useFakeTimers()
    try {
      const conversation = useAgentConversationStore()
      const deliver = new Map<string, (history: AgentMessages) => void>()
      const rest = fakeRest({
        getMessages: vi.fn(
          (threadId: string) =>
            new Promise<AgentMessages>((resolve) => {
              deliver.set(threadId, resolve)
            })
        )
      })
      const { source, emit } = fakeEvents()
      conversation.setThreadId('th-1')
      const session = useAgentSession({ rest, events: source })
      session.start()
      await vi.waitFor(() => expect(rest.getMessages).toHaveBeenCalledOnce())

      // A second session for the filler loads: `loadGeneration` is per
      // session, so driving them through this one would supersede th-1's own
      // hydrate and it would never install the transcript at all. Never
      // started, so `sessionGeneration` stays with the session under test.
      const filler = useAgentSession({ rest, events: fakeEvents().source })
      const loads = Array.from({ length: 33 }, (_, i) =>
        filler.loadThread(`filler-${i}`)
      )
      await vi.advanceTimersByTimeAsync(0)
      await vi.advanceTimersByTimeAsync(30_001)
      for (const [threadId, resolve] of deliver)
        if (threadId !== 'th-1') resolve([])
      await Promise.all(loads)

      conversation.setThreadId('th-1')
      emit(done('msg-1'))
      const deliverHistory = deliver.get('th-1')
      assert(deliverHistory !== undefined)
      deliverHistory([
        historyRow(1, 'user', 'turn-1', 'go'),
        {
          ...historyRow(2, 'assistant', 'turn-1', '', 'msg-1'),
          content: {},
          status: 'streaming'
        }
      ])

      await vi.waitFor(() => expect(conversation.activeTurnId).toBeNull())
      expect(session.isStreaming.value).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('(b4q) hands a stopped expired mailbox to the successor once it settles', async () => {
    vi.useFakeTimers()
    try {
      const conversation = useAgentConversationStore()
      let deliverFirst: ((history: AgentMessages) => void) | undefined
      const first = fakeRest({
        getMessages: vi.fn(
          () =>
            new Promise<AgentMessages>((resolve) => {
              deliverFirst = resolve
            })
        )
      })
      const { source, emit } = fakeEvents()
      conversation.setThreadId('th-1')
      const stopping = useAgentSession({ rest: first, events: source })
      stopping.start()
      await vi.waitFor(() => expect(first.getMessages).toHaveBeenCalledOnce())

      // Into the mailbox, holding a terminal frame, then past the TTL that
      // its own pending GET makes it skip -- so settling is the only thing
      // left that can unregister it.
      await vi.advanceTimersByTimeAsync(30_001)
      emit(done('msg-1'))
      await vi.advanceTimersByTimeAsync(5 * 60_000 + 1)
      stopping.stop()
      assert(deliverFirst !== undefined)
      deliverFirst([])
      await vi.advanceTimersByTimeAsync(0)

      // The successor restores that same turn as streaming, so the captured
      // `done` is owed to it -- dropping it is the stranded turn this whole
      // change is against, and (b4d) states the same invariant.
      const second = fakeRest({
        getMessages: vi.fn(async (): Promise<AgentMessages> => [
          historyRow(1, 'user', 'turn-1', 'go'),
          {
            ...historyRow(2, 'assistant', 'turn-1', '', 'msg-1'),
            content: {},
            status: 'streaming'
          }
        ])
      })
      conversation.setThreadId('th-1')
      const successor = useAgentSession({
        rest: second,
        events: fakeEvents().source
      })
      successor.start()
      await vi.waitFor(() => expect(second.getMessages).toHaveBeenCalledOnce())
      await vi.advanceTimersByTimeAsync(0)

      await vi.waitFor(() => expect(conversation.activeTurnId).toBeNull())
      expect(successor.isStreaming.value).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  // The other side of (b4q): parking those frames restores the bounds that
  // were suspended while the GET was outstanding, so the mailbox they wait in
  // is a bounded one rather than a permanent registration.
  it('(b4r) expires a stopped mailbox on the TTL its settlement re-arms', async () => {
    vi.useFakeTimers()
    try {
      const conversation = useAgentConversationStore()
      let deliverFirst: ((history: AgentMessages) => void) | undefined
      const first = fakeRest({
        getMessages: vi.fn(
          () =>
            new Promise<AgentMessages>((resolve) => {
              deliverFirst = resolve
            })
        )
      })
      const { source, emit } = fakeEvents()
      conversation.setThreadId('th-1')
      const stopping = useAgentSession({ rest: first, events: source })
      stopping.start()
      await vi.waitFor(() => expect(first.getMessages).toHaveBeenCalledOnce())

      await vi.advanceTimersByTimeAsync(30_001)
      emit(done('msg-1'))
      await vi.advanceTimersByTimeAsync(5 * 60_000 + 1)
      stopping.stop()
      assert(deliverFirst !== undefined)
      deliverFirst([])
      await vi.advanceTimersByTimeAsync(5 * 60_000 + 1)

      const second = fakeRest({
        getMessages: vi.fn(async (): Promise<AgentMessages> => [
          historyRow(1, 'user', 'turn-1', 'go'),
          {
            ...historyRow(2, 'assistant', 'turn-1', '', 'msg-1'),
            content: {},
            status: 'streaming'
          }
        ])
      })
      conversation.setThreadId('th-1')
      const successor = useAgentSession({
        rest: second,
        events: fakeEvents().source
      })
      successor.start()
      await vi.waitFor(() => expect(second.getMessages).toHaveBeenCalledOnce())
      await vi.advanceTimersByTimeAsync(0)

      expect(conversation.activeTurnId).toBe('msg-1')
      expect(successor.isStreaming.value).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('(b4t) evicts the oldest stopped mailbox when pending hydrates settle over the cap', async () => {
    vi.useFakeTimers()
    try {
      const conversation = useAgentConversationStore()
      const stopped = await armStoppedCapMailboxes(conversation, 33)
      await settleCapMailboxes(stopped)

      expect(await restoredTurnStaysStreaming(conversation, 0)).toBe(true)
      expect(await restoredTurnStaysStreaming(conversation, 32)).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('(b4k) retires stopped thread A while its successor hydrates thread B', async () => {
    vi.useFakeTimers()
    try {
      const conversation = useAgentConversationStore()
      conversation.setThreadId('thread-a')
      const historyFor = (threadId: string): AgentMessages => {
        const suffix = threadId === 'thread-a' ? 'a' : 'b'
        return [
          {
            ...historyRow(1, 'user', `turn-${suffix}`, 'go'),
            thread_id: threadId
          },
          {
            ...historyRow(
              2,
              'assistant',
              `turn-${suffix}`,
              '',
              `msg-${suffix}`
            ),
            thread_id: threadId,
            content: {},
            status: 'streaming'
          }
        ]
      }
      let historyCalls = 0
      const rest = fakeRest({
        getMessages: vi.fn((threadId: string) =>
          threadId === 'thread-a' && ++historyCalls === 1
            ? new Promise<AgentMessages>(() => {})
            : Promise.resolve(historyFor(threadId))
        )
      })
      const first = useAgentSession({ rest, events: fakeEvents().source })
      first.start()
      first.stop()
      await Promise.resolve()

      conversation.setThreadId('thread-b')
      const { source, emit } = fakeEvents()
      const reopened = useAgentSession({ rest, events: source })
      reopened.start()
      await vi.waitFor(() => expect(conversation.activeTurnId).toBe('msg-b'))

      emit(doneIn('thread-a', 'msg-a'))
      await vi.advanceTimersByTimeAsync(30_001)
      await reopened.loadThread('thread-a')

      expect(conversation.activeTurnId).toBeNull()
      expect(reopened.isStreaming.value).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('(b4l) preserves a same-thread handoff through 29,999 ms', async () => {
    vi.useFakeTimers()
    try {
      const conversation = useAgentConversationStore()
      const rest = fakeRest({
        getMessages: vi
          .fn<(threadId: string) => Promise<AgentMessages>>()
          .mockImplementationOnce(() => new Promise(() => {}))
          .mockResolvedValueOnce([
            historyRow(1, 'user', 'turn-1', 'go'),
            {
              ...historyRow(2, 'assistant', 'turn-1', '', 'msg-1'),
              content: {},
              status: 'streaming'
            }
          ])
      })
      const { source, emit } = fakeEvents()
      const first = useAgentSession({ rest, events: source })
      first.start()
      await first.sendMessage('go')
      void first.loadThread('th-1')
      emit(done('msg-1'))
      first.stop()

      await vi.advanceTimersByTimeAsync(29_999)
      const reopened = useAgentSession({ rest, events: fakeEvents().source })
      reopened.start()

      await vi.waitFor(() => {
        expect(conversation.messages).toHaveLength(1)
        expect(conversation.activeTurnId).toBeNull()
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('(b4m) bounds a hung hydrate queue without dropping its terminal frame', async () => {
    const conversation = useAgentConversationStore()
    let deliverHistory: ((history: AgentMessages) => void) | undefined
    const rest = fakeRest({
      getMessages: vi.fn(
        () =>
          new Promise<AgentMessages>((resolve) => {
            deliverHistory = resolve
          })
      )
    })
    const { source, emit } = fakeEvents()
    conversation.setThreadId('th-1')
    const session = useAgentSession({ rest, events: source })
    session.start()
    await vi.waitFor(() => expect(rest.getMessages).toHaveBeenCalledOnce())
    emit(done('msg-1'))
    emitDeltaBurst(emit, 300)

    assert(deliverHistory !== undefined)
    deliverHistory([
      historyRow(1, 'user', 'turn-1', 'go'),
      {
        ...historyRow(2, 'assistant', 'turn-1', '', 'msg-1'),
        content: {},
        status: 'streaming'
      }
    ])

    await vi.waitFor(() => expect(conversation.activeTurnId).toBeNull())
    expect(session.isStreaming.value).toBe(false)
  })

  it('(b4s) retains the newest delta window when a hung hydrate queue overflows', async () => {
    const conversation = useAgentConversationStore()
    let deliverHistory: ((history: AgentMessages) => void) | undefined
    const rest = fakeRest({
      getMessages: vi.fn(
        () =>
          new Promise<AgentMessages>((resolve) => {
            deliverHistory = resolve
          })
      )
    })
    const { source, emit } = fakeEvents()
    conversation.setThreadId('th-1')
    const session = useAgentSession({ rest, events: source })
    session.start()
    await vi.waitFor(() => expect(rest.getMessages).toHaveBeenCalledOnce())
    emitDeltaBurst(emit, 300)

    assert(deliverHistory !== undefined)
    deliverHistory([
      historyRow(1, 'user', 'turn-1', 'go'),
      {
        ...historyRow(2, 'assistant', 'turn-1', '', 'msg-1'),
        content: {},
        status: 'streaming'
      }
    ])

    await vi.waitFor(() => expect(session.isStreaming.value).toBe(true))
    expect(conversation.messages[0]).toMatchObject({
      parts: [
        {
          type: 'text',
          text: Array.from(
            { length: 256 },
            (_, index) => `chunk-${index + 44} `
          ).join('')
        }
      ]
    })
  })

  it('(b4i) replays a buffered done after history hydration rejects', async () => {
    const conversation = useAgentConversationStore()
    let rejectHistory: ((error: Error) => void) | undefined
    const rest = fakeRest({
      getMessages: vi.fn(
        () =>
          new Promise<AgentMessages>((_, reject) => {
            rejectHistory = reject
          })
      )
    })
    const { source, emit } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()
    await session.sendMessage('go')
    emit(thinking('msg-1', 'planning'))

    void session.loadThread('th-1')
    emit(done('msg-1'))
    assert(rejectHistory !== undefined)
    rejectHistory(new Error('history unavailable'))

    await vi.waitFor(() => expect(reportError).toHaveBeenCalled())
    conversation.setThreadId('th-1')
    conversation.resumeBackgroundTurn()
    expect(conversation.isStreaming).toBe(false)
    expect(conversation.activeTurnId).toBeNull()
  })

  // Both halves of the hazard at once, which (b4c)/(b4d) and (b4e) only cover
  // apart: a stash owns the turn, so the replay is a candidate for buffering
  // again, and hydrates of that thread are stacked with only the newest
  // resolving. Nothing bounds the older ones -- `loadThread` discards a stale
  // response but never aborts its request.
  it('(b4f) delivers a done through stacked hydrates of a stashed turn', async () => {
    const conversation = useAgentConversationStore()
    const deliver: ((history: AgentMessages) => void)[] = []
    const rest = fakeRest({
      getMessages: vi.fn(
        () =>
          new Promise<AgentMessages>((resolve) => {
            deliver.push(resolve)
          })
      )
    })
    const { source, emit } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()
    await session.sendMessage('go')
    emit(thinking('msg-1', 'planning'))

    // Each re-select stashes the live turn and stacks another hydrate of the
    // same thread on the one still fetching.
    const reselects = [
      session.loadThread('th-1'),
      session.loadThread('th-1'),
      session.loadThread('th-1')
    ]
    emit(done('msg-1'))

    deliver[2]([
      historyRow(1, 'user', 'turn-1', 'go'),
      {
        ...historyRow(2, 'assistant', 'turn-1', '', 'msg-1'),
        content: {},
        status: 'streaming'
      }
    ])
    await reselects[2]

    expect(conversation.isStreaming).toBe(false)
    expect(conversation.activeTurnId).toBeNull()
  })

  // Two overlapping hydrates of one thread, which `onSelectHistory` reaches on
  // a double-click. Both resolution orders assert the same outcome, and that
  // symmetry is the point: arming moves the superseded buffer's frames, so
  // neither GET resolving first may change what is replayed. (b4g) below is
  // what fails if that move degrades to a copy; these two only fail together.
  it.for([
    ['superseded hydrate first', [0, 1]],
    ['newer hydrate first', [1, 0]]
  ] as const)(
    '(b4e) replays both hydrates in arrival order, %s',
    async ([, [first, second]]) => {
      const deliver: ((history: AgentMessages) => void)[] = []
      const history: AgentMessages = [
        historyRow(1, 'user', 'turn-1', 'go'),
        {
          ...historyRow(2, 'assistant', 'turn-1', '', 'msg-1'),
          content: {},
          status: 'streaming'
        }
      ]
      const rest = fakeRest({
        getMessages: vi.fn(
          () =>
            new Promise<AgentMessages>((resolve) => {
              deliver.push(resolve)
            })
        )
      })

      const minimized = useAgentSession({ rest, events: fakeEvents().source })
      minimized.start()
      await minimized.sendMessage('go')
      minimized.stop()
      await Promise.resolve()

      const { source, emit } = fakeEvents()
      const session = useAgentSession({ rest, events: source })
      session.start()
      emit(delta('msg-1', 'first half'))

      const reselect = session.loadThread('th-1')
      emit(done('msg-1'))

      deliver[first](history)
      deliver[second](history)
      await reselect

      const assistant = session.entries.value.at(-1)
      assert(assistant !== undefined && 'parts' in assistant)
      expect(
        assistant.parts
          .flatMap((part) => (part.type === 'text' ? [part.text] : []))
          .join('')
      ).toBe('first half')
      expect(session.isStreaming.value).toBe(false)
    }
  )

  // (b4e) cannot see a frame left behind on the superseded buffer: whichever
  // order it resolves in, the stray replay is either re-buffered and then
  // dropped past the done, or arrives with nothing to land on. Here the stash
  // is resumed between the two drains, so the turn is live and accepts it.
  it('(b4g) does not replay a frame the superseding hydrate already took', async () => {
    const deliver: ((history: AgentMessages) => void)[] = []
    const history: AgentMessages = [
      historyRow(1, 'user', 'turn-1', 'go'),
      {
        ...historyRow(2, 'assistant', 'turn-1', '', 'msg-1'),
        content: {},
        status: 'streaming'
      }
    ]
    const rest = fakeRest({
      getMessages: vi.fn(
        () =>
          new Promise<AgentMessages>((resolve) => {
            deliver.push(resolve)
          })
      )
    })

    const { source, emit } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()
    await session.sendMessage('go')

    const superseded = session.loadThread('th-1')
    emit(delta('msg-1', 'half '))
    const reselect = session.loadThread('th-1')

    deliver[1](history)
    await reselect
    deliver[0](history)
    await superseded

    const assistant = session.entries.value.at(-1)
    assert(assistant !== undefined && 'parts' in assistant)
    expect(
      assistant.parts
        .flatMap((part) => (part.type === 'text' ? [part.text] : []))
        .join('')
    ).toBe('half ')
  })

  // The mirror of (b4g): there the superseding hydrate drains first, here the
  // superseded one does, while its replacement is still fetching. Retiring a
  // thread's registration on that drain takes the live buffer with it, and the
  // `done` arriving in the window left behind reaches a turn that is stashed
  // rather than active, so `ingest` drops it -- restoring the turn for good.
  it('(b4h) keeps buffering for a hydrate whose superseded twin drained first', async () => {
    const conversation = useAgentConversationStore()
    const deliver: ((history: AgentMessages) => void)[] = []
    const history: AgentMessages = [
      historyRow(1, 'user', 'turn-1', 'go'),
      {
        ...historyRow(2, 'assistant', 'turn-1', '', 'msg-1'),
        content: {},
        status: 'streaming'
      }
    ]
    const rest = fakeRest({
      getMessages: vi.fn(
        () =>
          new Promise<AgentMessages>((resolve) => {
            deliver.push(resolve)
          })
      )
    })

    const minimized = useAgentSession({ rest, events: fakeEvents().source })
    minimized.start()
    await minimized.sendMessage('go')
    minimized.stop()
    await Promise.resolve()

    const { source, emit } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()
    const superseded = session.loadThread('th-1')
    const reselect = session.loadThread('th-1')

    deliver[1](history)
    await superseded

    emit(done('msg-1'))

    deliver[2](history)
    await reselect

    expect(conversation.isStreaming).toBe(false)
    expect(conversation.activeTurnId).toBeNull()
  })

  it('does not persist a send that resolves after the session stops', async () => {
    let resolvePost: (value: AgentTurnAccepted) => void = () => {}
    const postMessage = vi.fn(
      () =>
        new Promise<AgentTurnAccepted>((resolve) => {
          resolvePost = resolve
        })
    )
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source
    })
    session.start()
    const onAccepted = vi.fn()

    const send = session.sendMessage(
      'late reply',
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      onAccepted
    )
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledOnce())
    session.stop()
    resolvePost({ thread_id: 'th-late', message_id: 'msg-late' })

    await expect(send).resolves.toBe(false)
    expect(onAccepted).toHaveBeenCalledOnce()
    expect(localStorage.getItem(StorageKeys.agentThread('personal'))).toBeNull()
  })

  it('(b5) a stop followed by a successor start in the same microtask window skips the abort', async () => {
    const rest = fakeRest()
    const conversation = useAgentConversationStore()

    const first = useAgentSession({ rest, events: fakeEvents().source })
    first.start()
    conversation.startTurn('turn-live' as TurnId)

    first.stop()
    const second = useAgentSession({ rest, events: fakeEvents().source })
    second.start()

    await Promise.resolve()
    await Promise.resolve()
    expect(conversation.activeTurnId).toBe('turn-live')
  })

  it.for([
    ['stale hydrate resolves first', [0, 1]] as const,
    ['current hydrate resolves first', [1, 0]] as const
  ])(
    '(b6) a double toggle within one hydrate round trip keeps the live turn (%s)',
    async ([, resolutionOrder]) => {
      const conversation = useAgentConversationStore()
      const resolvers: Array<(rows: []) => void> = []
      const getMessages = vi.fn(
        () =>
          new Promise<[]>((resolve) => {
            resolvers.push(resolve)
          })
      )
      const rest = fakeRest({ getMessages })

      const s1 = useAgentSession({ rest, events: fakeEvents().source })
      s1.start()
      conversation.setThreadId('th-9')
      conversation.startTurn('turn-live' as TurnId)

      const s2 = useAgentSession({ rest, events: fakeEvents().source })
      s2.start()
      s1.stop()
      const s3 = useAgentSession({ rest, events: fakeEvents().source })
      s3.start()
      s2.stop()
      expect(resolvers).toHaveLength(2)

      for (const index of resolutionOrder) {
        resolvers[index]([])
        await Promise.resolve()
        await Promise.resolve()
      }
      await vi.waitFor(() =>
        expect(conversation.activeTurnId).toBe('turn-live')
      )
    }
  )

  it('(b8) a stale boot hydrate cannot kill a turn started after a remount', async () => {
    const conversation = useAgentConversationStore()
    localStorage.setItem(StorageKeys.agentThread('personal'), 'th-9')
    const resolvers: Array<(rows: []) => void> = []
    const getMessages = vi.fn(
      () =>
        new Promise<[]>((resolve) => {
          resolvers.push(resolve)
        })
    )
    const rest = fakeRest({ getMessages })

    const s1 = useAgentSession({ rest, events: fakeEvents().source })
    s1.start()
    expect(conversation.threadId).toBe('th-9')

    const s2 = useAgentSession({ rest, events: fakeEvents().source })
    s2.start()
    s1.stop()
    expect(resolvers).toHaveLength(2)

    resolvers[1]([])
    await vi.waitFor(() => expect(getMessages).toHaveBeenCalledTimes(2))
    conversation.startTurn('turn-live' as TurnId)

    resolvers[0]([])
    await Promise.resolve()
    await Promise.resolve()
    await vi.waitFor(() => expect(conversation.activeTurnId).toBe('turn-live'))
  })

  it('(b7) a transient hydrate failure on rehost resumes the live turn instead of stranding it', async () => {
    const conversation = useAgentConversationStore()
    const getMessages = vi
      .fn<() => Promise<[]>>()
      .mockRejectedValue(new AgentApiError('backend blip', 500, undefined))
    const rest = fakeRest({ getMessages })

    const s1 = useAgentSession({ rest, events: fakeEvents().source })
    s1.start()
    conversation.setThreadId('th-9')
    conversation.startTurn('turn-live' as TurnId)

    const s2 = useAgentSession({ rest, events: fakeEvents().source })
    s2.start()
    s1.stop()

    await vi.waitFor(() => expect(conversation.activeTurnId).toBe('turn-live'))
    expect(conversation.threadId).toBe('th-9')
  })

  it('(c) a postMessage AgentApiError surfaces inline only (no toast) and opens no live turn', async () => {
    const postMessage = vi
      .fn<
        (threadId: string, req: PostMessageInput) => Promise<AgentTurnAccepted>
      >()
      .mockRejectedValue(new AgentApiError('server exploded', 500, undefined))
    const rest = fakeRest({ postMessage })
    const { source } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()

    const ok = await session.sendMessage('boom')
    expect(ok).toBe(false)

    expect(session.notices.value).toHaveLength(0)
    expect(session.entries.value).toMatchObject([
      {
        role: 'user',
        text: 'boom',
        pending: {
          status: 'failed',
          failure: {
            kind: 'request',
            message: 'Message failed to send: server exploded'
          }
        }
      }
    ])
    expect(session.isStreaming.value).toBe(false)
  })

  it('answers a run approval once and stays busy until its resolution event', async () => {
    const answerAsk = vi.fn(async (): Promise<AgentAnswerAccepted> => ({
      status: 'answered',
      selected: ['run']
    }))
    const rest = fakeRest({ answerAsk })
    const { source, emit } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()
    await session.sendMessage('build it')
    emit(runApproval('msg-1'))

    const first = session.answerAsk('turn-1:call-1', { selected: ['run'] })
    const duplicate = session.answerAsk('turn-1:call-1', { selected: ['run'] })

    expect(session.answeringAskIds.value.has('turn-1:call-1')).toBe(true)
    await expect(Promise.all([first, duplicate])).resolves.toEqual([
      true,
      false
    ])
    expect(answerAsk).toHaveBeenCalledTimes(1)
    expect(answerAsk).toHaveBeenCalledWith('th-1', 'turn-1:call-1', {
      selected: ['run']
    })
    expect(session.answeringAskIds.value.has('turn-1:call-1')).toBe(true)

    emit(askResolved('msg-1'))
    expect(session.answeringAskIds.value.has('turn-1:call-1')).toBe(false)
    expect(
      useAgentConversationStore().messages[0].parts.some(
        (part) => part.type === 'runApproval'
      )
    ).toBe(false)
  })

  describe('superseded-answer report names the ask kind', () => {
    async function parkedOn(
      frame: unknown,
      receipt: AgentAnswerReceipt | Promise<AgentAnswerReceipt> = {
        status: 'answered'
      }
    ) {
      const answerAsk = vi.fn<AgentRestClient['answerAsk']>(() =>
        Promise.resolve(receipt)
      )
      const { source, emit } = fakeEvents()
      const session = useAgentSession({
        rest: fakeRest({ answerAsk }),
        events: source
      })
      session.start()
      await session.sendMessage('go on')
      emit(frame)
      return { session, emit }
    }

    it.for([
      ['run_approval', runApproval('msg-1'), ['run'], ['cancel']],
      ['ask_user', askUser('msg-1'), ['sdxl'], ['flux']],
      ['delete_approval', deleteApproval('msg-1'), ['keep'], ['delete']]
    ] as const)(
      'tags a lost %s answer with its kind',
      async ([kind, frame, sent, won]) => {
        const { session, emit } = await parkedOn(frame)
        await session.answerAsk('turn-1:call-1', { selected: [...sent] })

        emit(askResolved('msg-1', 'turn-1:call-1', [...won]))

        expect(reportError).toHaveBeenCalledWith(
          expect.any(Error),
          expect.objectContaining({
            errorType: 'agent_ask_answer_superseded',
            tags: expect.objectContaining({ ask_kind: kind })
          })
        )
      }
    )

    it('tags an answer to an ask with no card on screen as unknown', async () => {
      const { session } = await parkedOn(askUser('msg-1'), {
        status: 'answered',
        selected: ['flux']
      })

      await session.answerAsk('turn-1:call-9', { selected: ['sdxl'] })

      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          errorType: 'agent_ask_answer_superseded',
          tags: expect.objectContaining({ ask_kind: 'unknown' })
        })
      )
    })

    it('keeps the kind when a new chat starts before the answer settles', async () => {
      let resolve: (receipt: AgentAnswerReceipt) => void = () => {}
      const promise = new Promise<AgentAnswerReceipt>((settle) => {
        resolve = settle
      })
      const { session } = await parkedOn(askUser('msg-1'), promise)
      const answered = session.answerAsk('turn-1:call-1', {
        selected: ['sdxl']
      })

      session.newChat()
      resolve({ status: 'answered', selected: ['flux'] })
      await answered

      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          errorType: 'agent_ask_answer_superseded',
          tags: expect.objectContaining({ ask_kind: 'ask_user' })
        })
      )
    })
  })

  describe('ask_user', () => {
    const parkedOnQuestion = async (
      receipt: AgentAnswerReceipt = { status: 'answered' },
      minSelections = 1
    ) => {
      const answerAsk = vi.fn<AgentRestClient['answerAsk']>(async () => receipt)
      const { source, emit, status } = fakeEvents()
      const session = useAgentSession({
        rest: fakeRest({ answerAsk }),
        events: source
      })
      session.start()
      await session.sendMessage('pick for me')
      emit(askUser('msg-1', 'turn-1:call-1', minSelections))
      return { session, answerAsk, emit, status }
    }
    const card = () =>
      useAgentConversationStore().messages[0].parts.find(
        (part) => part.type === 'askUser'
      )
    const answerPastBackoff = async (
      session: ReturnType<typeof useAgentSession>,
      answer: AgentAnswerRequest
    ) => {
      const answered = session.answerAsk('turn-1:call-1', answer)
      await vi.advanceTimersByTimeAsync(PAST_ANSWER_RETRY_BACKOFF_MS)
      await answered
    }

    it('posts the answer, free text included, against the ask it was given for', async () => {
      const { session, answerAsk, emit } = await parkedOnQuestion()

      await session.answerAsk('turn-1:call-1', {
        selected: ['sdxl'],
        other_text: 'a LoRA'
      })

      expect(answerAsk).toHaveBeenCalledWith('th-1', 'turn-1:call-1', {
        selected: ['sdxl'],
        other_text: 'a LoRA'
      })
      expect(session.answeringAskIds.value.has('turn-1:call-1')).toBe(true)

      emit(
        wire({
          type: 'agent_ask_resolved',
          data: {
            thread_id: 'th-1',
            message_id: 'msg-1',
            ask_id: 'turn-1:call-1',
            status: 'answered',
            selected: ['sdxl'],
            other_text: 'a LoRA'
          }
        })
      )

      expect(session.answeringAskIds.value.has('turn-1:call-1')).toBe(false)
      expect(card()).toMatchObject({
        resolution: {
          status: 'answered',
          selected: ['sdxl'],
          otherText: 'a LoRA'
        }
      })
      expect(session.notices.value).toEqual([])
    })

    it('shows the free text the server committed, not the text this tab sent', async () => {
      const { session, emit } = await parkedOnQuestion()
      await session.answerAsk('turn-1:call-1', {
        selected: [],
        other_text: 'a LoRA'
      })

      emit(
        wire({
          type: 'agent_ask_resolved',
          data: {
            thread_id: 'th-1',
            message_id: 'msg-1',
            ask_id: 'turn-1:call-1',
            status: 'answered',
            selected: [],
            other_text: 'a ControlNet'
          }
        })
      )

      expect(card()).toMatchObject({
        resolution: {
          status: 'answered',
          selected: [],
          otherText: 'a ControlNet'
        }
      })
    })

    it('shows the answer the 202 committed when no frame follows', async () => {
      const { session } = await parkedOnQuestion({
        status: 'answered',
        selected: ['sdxl'],
        other_text: 'a LoRA'
      })

      await session.answerAsk('turn-1:call-1', {
        selected: ['sdxl'],
        other_text: 'a LoRA'
      })
      await vi.advanceTimersByTimeAsync(60_000)

      expect(card()).toMatchObject({
        resolution: {
          status: 'answered',
          selected: ['sdxl'],
          otherText: 'a LoRA'
        }
      })
      expect(session.notices.value).toEqual([])
    })

    it('reports the answer the 202 committed when another one won', async () => {
      const { session, emit } = await parkedOnQuestion({
        status: 'answered',
        selected: ['flux']
      })
      emit(done('msg-1'))

      await session.answerAsk('turn-1:call-1', { selected: ['sdxl'] })

      expect(card()).toMatchObject({
        resolution: { status: 'answered', selected: ['flux'] }
      })
      expect(reportError).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'agent ask resolved with a different answer'
        }),
        expect.objectContaining({
          errorType: 'agent_ask_answer_superseded',
          tags: {
            selection_changed: true,
            other_text_changed: false,
            selection_known: true,
            committed_selected_count: 1,
            submitted_selected_count: 1,
            ask_kind: 'ask_user'
          }
        })
      )
    })

    it('warns once when the 202 and the frame both name another answer', async () => {
      const { session, emit } = await parkedOnQuestion({
        status: 'answered',
        selected: ['flux']
      })
      await session.answerAsk('turn-1:call-1', { selected: ['sdxl'] })

      emit(askResolved('msg-1', 'turn-1:call-1', ['flux']))

      expect(session.notices.value).toEqual([
        {
          level: 'error',
          text: enMessages.agent.runApproval.answerSuperseded
        }
      ])
    })

    it('shows the answer a 409 reports as already committed', async () => {
      const { session, answerAsk } = await parkedOnQuestion()
      answerAsk.mockRejectedValue(
        new AgentApiError('already answered', 409, {
          error: 'already answered',
          status: 'answered',
          selected: ['flux']
        })
      )

      await session.answerAsk('turn-1:call-1', { selected: ['sdxl'] })

      expect(card()).toMatchObject({
        resolution: { status: 'answered', selected: ['flux'] }
      })
      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({ errorType: 'agent_ask_answer_superseded' })
      )
    })

    it.for([
      ['no selection', { error: 'already answered', status: 'answered' }],
      [
        'a null selection',
        { error: 'already answered', status: 'answered', selected: null }
      ],
      [
        'a statusless selection',
        { error: 'already answered', selected: ['flux'] }
      ]
    ] as const)(
      'does not report a 409 with %s as another answer winning',
      async ([, body]) => {
        const { session, answerAsk, status } = await parkedOnQuestion()
        status(true)
        answerAsk.mockRejectedValue(
          new AgentApiError('already answered', 409, body)
        )

        await session.answerAsk('turn-1:call-1', { selected: ['sdxl'] })

        expect(reportError).not.toHaveBeenCalledWith(
          expect.any(Error),
          expect.objectContaining({ errorType: 'agent_ask_answer_superseded' })
        )
        expect(session.notices.value).toEqual([])
      }
    )

    it.for([
      [
        'a null selection',
        {
          error: 'already answered',
          status: 'answered',
          selected: null,
          other_text: 'someone else'
        }
      ],
      [
        'no selection',
        {
          error: 'already answered',
          status: 'answered',
          other_text: 'someone else'
        }
      ]
    ] as const)(
      'reports a 409 whose free text alone shows another answer won (%s)',
      async ([, body]) => {
        const { session, answerAsk } = await parkedOnQuestion()
        answerAsk.mockRejectedValue(
          new AgentApiError('already answered', 409, body)
        )

        await session.answerAsk('turn-1:call-1', { selected: ['sdxl'] })

        expect(card()).toMatchObject({
          resolution: {
            status: 'answered',
            selected: [],
            otherText: 'someone else'
          }
        })
        expect(reportError).toHaveBeenCalledWith(
          expect.any(Error),
          expect.objectContaining({
            errorType: 'agent_ask_answer_superseded',
            tags: {
              selection_changed: false,
              other_text_changed: true,
              selection_known: false,
              committed_selected_count: undefined,
              submitted_selected_count: 1,
              ask_kind: 'ask_user'
            }
          })
        )
        expect(session.notices.value).toEqual([
          {
            level: 'error',
            text: enMessages.agent.runApproval.answerSuperseded
          }
        ])
      }
    )

    it.for([
      ['reports', 'someone else', true],
      ['does not report', 'a LoRA', false]
    ] as const)(
      '%s a 202 that names only free text (%s)',
      async ([, otherText, superseded]) => {
        const { session } = await parkedOnQuestion({
          status: 'answered',
          other_text: otherText
        })

        await session.answerAsk('turn-1:call-1', {
          selected: [],
          other_text: 'a LoRA'
        })

        expect(session.notices.value).toHaveLength(superseded ? 1 : 0)
      }
    )

    it.for([
      ['reports', 'someone else', true],
      ['does not report', 'a LoRA', false]
    ] as const)(
      '%s a free-text-only frame (%s)',
      async ([, otherText, superseded]) => {
        const { session, emit } = await parkedOnQuestion()
        await session.answerAsk('turn-1:call-1', {
          selected: [],
          other_text: 'a LoRA'
        })

        emit(
          wire({
            type: 'agent_ask_resolved',
            data: {
              thread_id: 'th-1',
              message_id: 'msg-1',
              ask_id: 'turn-1:call-1',
              status: 'answered',
              selected: [],
              other_text: otherText
            }
          })
        )

        expect(session.notices.value).toHaveLength(superseded ? 1 : 0)
      }
    )

    it('does not report a 409 naming only the same free text as another answer winning', async () => {
      const { session, answerAsk } = await parkedOnQuestion()
      answerAsk.mockRejectedValue(
        new AgentApiError('already answered', 409, {
          error: 'already answered',
          status: 'answered',
          other_text: 'a LoRA'
        })
      )

      await session.answerAsk('turn-1:call-1', {
        selected: ['sdxl'],
        other_text: 'a LoRA'
      })

      expect(session.notices.value).toEqual([])
    })

    it('does not report an answered frame with a null selection as another answer winning', async () => {
      const { session, emit } = await parkedOnQuestion()
      await session.answerAsk('turn-1:call-1', { selected: ['sdxl'] })

      emit(askResolved('msg-1', 'turn-1:call-1', null))

      expect(reportError).not.toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({ errorType: 'agent_ask_answer_superseded' })
      )
      expect(session.notices.value).toEqual([])
    })

    it('puts the card back in service when the server rejects the selection', async () => {
      const { session, answerAsk } = await parkedOnQuestion()
      const rejection = new AgentApiError(
        'selection is invalid',
        422,
        undefined
      )
      answerAsk
        .mockRejectedValueOnce(rejection)
        .mockRejectedValueOnce(rejection)

      await session.answerAsk('turn-1:call-1', { selected: ['sdxl'] })

      expect(card()).not.toHaveProperty('resolution')
      expect(session.notices.value).toEqual([
        {
          level: 'error',
          text: enMessages.agent.askUser.answerRejected
        }
      ])

      await session.answerAsk('turn-1:call-1', { selected: ['flux'] })
      expect(card()).not.toHaveProperty('resolution')
      expect(session.notices.value.map((notice) => notice.text)).toEqual([
        enMessages.agent.askUser.answerRejected,
        enMessages.agent.askUser.answerRejected
      ])

      await session.answerAsk('turn-1:call-1', { selected: ['flux'] })
      expect(answerAsk).toHaveBeenLastCalledWith('th-1', 'turn-1:call-1', {
        selected: ['flux']
      })
    })

    it('does not report a rejected answer as superseded by a later one', async () => {
      const { session, answerAsk, emit } = await parkedOnQuestion()
      answerAsk.mockRejectedValueOnce(
        new AgentApiError('selection is invalid', 422, undefined)
      )
      await session.answerAsk('turn-1:call-1', { selected: ['sdxl'] })

      emit(askResolved('msg-1', 'turn-1:call-1', ['flux']))

      expect(card()).toMatchObject({
        resolution: { status: 'answered', selected: ['flux'] }
      })
      expect(reportError).not.toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({ errorType: 'agent_ask_answer_superseded' })
      )
    })

    it('retains the submitted answer through an empty status-only resolution', async () => {
      const { session, emit } = await parkedOnQuestion()
      await session.answerAsk('turn-1:call-1', { selected: ['sdxl'] })

      emit(askResolved('msg-1', 'turn-1:call-1', []))

      expect(card()?.resolution).toBeUndefined()
      expect(reportError).not.toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({ errorType: 'agent_ask_answer_superseded' })
      )
      expect(session.notices.value).toEqual([])

      emit(askResolved('msg-1', 'turn-1:call-1', ['flux']))

      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({ errorType: 'agent_ask_answer_superseded' })
      )
      expect(session.notices.value).toEqual([
        {
          level: 'error',
          text: enMessages.agent.runApproval.answerSuperseded
        }
      ])
    })

    it('keeps an empty resolution unconfirmed when it precedes the answer receipt', async () => {
      const { session, emit, status, answerAsk } = await parkedOnQuestion()
      let accept: (receipt: AgentAnswerReceipt) => void = () => {}
      answerAsk.mockImplementationOnce(
        () =>
          new Promise<AgentAnswerReceipt>((resolve) => {
            accept = resolve
          })
      )
      status(true)
      const answering = session.answerAsk('turn-1:call-1', {
        selected: ['sdxl']
      })

      emit(askResolved('msg-1', 'turn-1:call-1', []))
      accept({ status: 'answered' })
      await answering

      expect(card()?.resolution).toEqual({ status: 'unconfirmed' })
    })

    it('treats an empty required-answer receipt as status-only', async () => {
      const { session } = await parkedOnQuestion({
        status: 'answered',
        selected: []
      })

      const committed = await session.answerAsk('turn-1:call-1', {
        selected: []
      })
      await vi.advanceTimersByTimeAsync(15_000)

      expect(committed).toBe(true)
      expect(card()).toMatchObject({
        resolution: { status: 'unconfirmed' }
      })
      expect(session.notices.value).toEqual([
        {
          level: 'error',
          text: enMessages.agent.runApproval.answerAcceptedUnconfirmed
        }
      ])
    })

    it('accepts an explicitly empty answer when the ask allows it', async () => {
      const { session } = await parkedOnQuestion(
        { status: 'answered', selected: [] },
        0
      )

      const committed = await session.answerAsk('turn-1:call-1', {
        selected: []
      })
      await vi.advanceTimersByTimeAsync(15_000)

      expect(committed).toBe(true)
      expect(card()).toMatchObject({
        resolution: { status: 'answered', selected: [] }
      })
      expect(session.notices.value).toEqual([])
    })

    it('treats an empty optional receipt as status-only after a nonempty answer', async () => {
      const { session } = await parkedOnQuestion(
        { status: 'answered', selected: [] },
        0
      )

      const committed = await session.answerAsk('turn-1:call-1', {
        selected: ['sdxl']
      })
      await vi.advanceTimersByTimeAsync(15_000)

      expect(committed).toBe(true)
      expect(card()).toMatchObject({
        resolution: { status: 'unconfirmed' }
      })
      expect(reportError).not.toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({ errorType: 'agent_ask_answer_superseded' })
      )
    })

    it('treats an empty optional receipt as status-only after free text', async () => {
      const { session } = await parkedOnQuestion(
        { status: 'answered', selected: [] },
        0
      )

      await session.answerAsk('turn-1:call-1', {
        selected: [],
        other_text: 'A custom model'
      })
      await vi.advanceTimersByTimeAsync(15_000)

      expect(card()).toMatchObject({
        resolution: { status: 'unconfirmed' }
      })
      expect(reportError).not.toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({ errorType: 'agent_ask_answer_superseded' })
      )
    })

    it('leaves a status-only 202 to the frame to report', async () => {
      const { session, emit } = await parkedOnQuestion()
      await session.answerAsk('turn-1:call-1', { selected: ['sdxl'] })

      expect(session.notices.value).toEqual([])

      emit(askResolved('msg-1', 'turn-1:call-1', ['flux']))

      expect(session.notices.value).toEqual([
        {
          level: 'error',
          text: enMessages.agent.runApproval.answerSuperseded
        }
      ])
    })

    it('keeps a pre-open accepted answer tracked until a later socket drop', async () => {
      const { session, status } = await parkedOnQuestion()
      await session.answerAsk('turn-1:call-1', { selected: ['sdxl'] })

      status(true)
      status(false)

      expect(session.notices.value).toEqual([
        {
          level: 'error',
          text: enMessages.agent.runApproval.answerAcceptedUnconfirmed
        }
      ])
    })

    it.for([400, 500])(
      'marks the outcome unconfirmed when the answer may have landed (%i)',
      async (status) => {
        const { session, answerAsk } = await parkedOnQuestion()
        answerAsk.mockRejectedValue(
          new AgentApiError('blip', status, undefined)
        )

        await answerPastBackoff(session, { selected: ['flux'] })

        expect(card()).toMatchObject({ resolution: { status: 'unconfirmed' } })
      }
    )

    it('lets the server cancel replace an unconfirmed answer', async () => {
      const { session, answerAsk, emit } = await parkedOnQuestion()
      answerAsk.mockRejectedValue(
        new AgentApiError('backend blip', 500, undefined)
      )
      await answerPastBackoff(session, { selected: ['flux'] })

      emit(askResolved('msg-1', 'turn-1:call-1', null, 'cancelled'))

      expect(card()).toMatchObject({ resolution: { status: 'closed' } })
      expect(
        useAgentConversationStore().submittedAskAnswer('turn-1:call-1')
      ).toBeUndefined()
    })

    it.for<{
      name: string
      committed: Pick<AgentAskResolvedData, 'selected' | 'other_text'>
      expected: AskUserResolution
      changes: { selection_changed: boolean; other_text_changed: boolean }
    }>([
      {
        name: 'a different option',
        changes: { selection_changed: true, other_text_changed: true },
        committed: { selected: ['flux'] },
        expected: { status: 'answered', selected: ['flux'] }
      },
      {
        name: 'a superset of it',
        changes: { selection_changed: true, other_text_changed: false },
        committed: { selected: ['sdxl', 'flux'], other_text: 'a LoRA' },
        expected: {
          status: 'answered',
          selected: ['sdxl', 'flux'],
          otherText: 'a LoRA'
        }
      },
      {
        name: 'a subset of it',
        changes: { selection_changed: true, other_text_changed: false },
        committed: { selected: [], other_text: 'a LoRA' },
        expected: { status: 'answered', selected: [], otherText: 'a LoRA' }
      },
      {
        name: 'free text alone',
        changes: { selection_changed: true, other_text_changed: true },
        committed: { selected: [], other_text: 'someone else' },
        expected: {
          status: 'answered',
          selected: [],
          otherText: 'someone else'
        }
      },
      {
        name: 'the same option with other free text',
        changes: { selection_changed: false, other_text_changed: true },
        committed: { selected: ['sdxl'], other_text: 'a VAE' },
        expected: {
          status: 'answered',
          selected: ['sdxl'],
          otherText: 'a VAE'
        }
      }
    ])(
      'shows the committed answer when $name won',
      async ({ committed, expected, changes }) => {
        const { session, emit } = await parkedOnQuestion()
        await session.answerAsk('turn-1:call-1', {
          selected: ['sdxl'],
          other_text: 'a LoRA'
        })

        emit(
          wire({
            type: 'agent_ask_resolved',
            data: {
              thread_id: 'th-1',
              message_id: 'msg-1',
              ask_id: 'turn-1:call-1',
              status: 'answered',
              ...committed
            }
          })
        )

        const shown = card()
        assert(shown?.type === 'askUser')
        expect(shown.resolution).toEqual(expected)
        expect(reportError).toHaveBeenCalledWith(
          expect.any(Error),
          expect.objectContaining({
            errorType: 'agent_ask_answer_superseded',
            tags: expect.objectContaining(changes)
          })
        )
      }
    )

    it.for([403, 404, 501])(
      'shows the card as no longer open here when the answer is refused with %i',
      async (status) => {
        const { session, answerAsk } = await parkedOnQuestion()
        answerAsk.mockRejectedValueOnce(
          new AgentApiError('refused', status, undefined)
        )

        await session.answerAsk('turn-1:call-1', { selected: ['flux'] })

        expect(card()).toMatchObject({ resolution: { status: 'retired' } })
        expect(session.answeringAskIds.value.has('turn-1:call-1')).toBe(false)
      }
    )
  })

  it('retires a first-attempt live-socket 409 without false uncertainty', async () => {
    vi.useFakeTimers()
    try {
      const answerAsk = vi
        .fn<AgentRestClient['answerAsk']>()
        .mockRejectedValue(
          new AgentApiError('already answered', 409, undefined)
        )
      const { source, emit, status } = fakeEvents()
      const session = useAgentSession({
        rest: fakeRest({ answerAsk }),
        events: source
      })
      session.start()
      status(true)
      await session.sendMessage('build it')
      emit(runApproval('msg-1'))

      await session.answerAsk('turn-1:call-1', { selected: ['cancel'] })

      await vi.advanceTimersByTimeAsync(15_001)
      expect(reportError).not.toHaveBeenCalled()
      status(false)

      expect(reportError).not.toHaveBeenCalled()
      expect(session.answeringAskIds.value.has('turn-1:call-1')).toBe(false)
      expect(
        useAgentConversationStore().messages[0].parts.some(
          (part) => part.type === 'runApproval'
        )
      ).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('reports a deferred first-attempt conflict if the socket drops', async () => {
    const answerAsk = vi
      .fn<AgentRestClient['answerAsk']>()
      .mockRejectedValue(new AgentApiError('already answered', 409, undefined))
    const events = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ answerAsk }),
      events: events.source
    })
    session.start()
    events.status(true)
    await session.sendMessage('build it')
    events.emit(runApproval('msg-1'))
    await session.answerAsk('turn-1:call-1', { selected: ['cancel'] })

    events.status(false)

    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ errorType: 'agent_ask_answer_unconfirmed' })
    )
    expect(session.notices.value).toEqual([
      {
        level: 'error',
        text: enMessages.agent.runApproval.answerUncertain
      }
    ])
  })

  it('keeps a first-attempt 409 submission for the winning resolution frame', async () => {
    const answerAsk = vi
      .fn<AgentRestClient['answerAsk']>()
      .mockRejectedValue(new AgentApiError('already answered', 409, undefined))
    const { source, emit, status } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ answerAsk }),
      events: source
    })
    session.start()
    status(true)
    await session.sendMessage('build it')
    emit(runApproval('msg-1'))

    await session.answerAsk('turn-1:call-1', { selected: ['cancel'] })
    emit(askResolved('msg-1', 'turn-1:call-1', ['run']))

    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ errorType: 'agent_ask_answer_superseded' })
    )
    expect(session.notices.value).toEqual([
      {
        level: 'error',
        text: enMessages.agent.runApproval.answerSuperseded
      }
    ])
  })

  it('shows the same resolution notice for two different approvals', async () => {
    const answerAsk = vi.fn<AgentRestClient['answerAsk']>().mockResolvedValue({
      status: 'answered',
      selected: ['run']
    })
    const { source, emit, status } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ answerAsk }),
      events: source
    })
    session.start()
    status(true)
    await session.sendMessage('build it')

    for (const askId of ['turn-1:call-1', 'turn-1:call-2']) {
      emit(runApproval('msg-1', askId))
      await session.answerAsk(askId, { selected: ['cancel'] })
    }

    expect(session.notices.value.map((notice) => notice.text)).toEqual([
      enMessages.agent.runApproval.answerSuperseded,
      enMessages.agent.runApproval.answerSuperseded
    ])
  })

  it('routes a stopped session answer notice to its live successor', async () => {
    let resolveAnswer: ((receipt: AgentAnswerAccepted) => void) | undefined
    const answerAsk = vi.fn<AgentRestClient['answerAsk']>(
      () =>
        new Promise<AgentAnswerAccepted>((resolve) => {
          resolveAnswer = resolve
        })
    )
    const firstEvents = fakeEvents()
    const first = useAgentSession({
      rest: fakeRest({ answerAsk }),
      events: firstEvents.source
    })
    first.start()
    firstEvents.status(true)
    await first.sendMessage('build it')
    firstEvents.emit(runApproval('msg-1'))
    const answering = first.answerAsk('turn-1:call-1', {
      selected: ['cancel']
    })
    await vi.waitFor(() => expect(answerAsk).toHaveBeenCalledOnce())

    first.stop()
    const second = useAgentSession({
      rest: fakeRest(),
      events: fakeEvents().source
    })
    second.start({ restore: false })
    resolveAnswer?.({ status: 'answered', selected: ['run'] })
    await answering

    expect(first.notices.value).toEqual([])
    expect(second.notices.value).toEqual([
      {
        level: 'error',
        text: enMessages.agent.runApproval.answerSuperseded
      }
    ])
  })

  it('reports a status-only conflict to the successor after the first session stops', async () => {
    let reject: (error: AgentApiError) => void = () => {}
    const answerAsk = vi.fn(
      () =>
        new Promise<AgentAnswerAccepted>((_resolve, rejectAnswer) => {
          reject = rejectAnswer
        })
    )
    const events = fakeEvents()
    const first = useAgentSession({
      rest: fakeRest({ answerAsk }),
      events: events.source
    })
    first.start()
    events.status(true)
    await first.sendMessage('build it')
    events.emit(runApproval('msg-1'))
    const answering = first.answerAsk('turn-1:call-1', { selected: ['run'] })

    first.stop()
    const successor = useAgentSession({
      rest: fakeRest(),
      events: fakeEvents().source
    })
    successor.start({ restore: false })
    reject(new AgentApiError('already answered', 409, undefined))
    await answering

    expect(successor.notices.value.map((notice) => notice.text)).toEqual([
      enMessages.agent.runApproval.answerUncertain
    ])
  })

  it('keeps a pending answer through optimistic deletion and discards it on commit', async () => {
    let accept: (receipt: AgentAnswerAccepted) => void = () => {}
    const answerAsk = vi.fn(
      () =>
        new Promise<AgentAnswerAccepted>((resolve) => {
          accept = resolve
        })
    )
    const events = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ answerAsk }),
      events: events.source
    })
    const store = useAgentConversationStore()
    const askId = 'turn-1:call-1'
    session.start()
    events.status(true)
    await session.sendMessage('build it')
    events.emit(runApproval('msg-1'))
    const answering = session.answerAsk(askId, { selected: ['run'] })

    session.newChat('history_delete')
    expect(store.submittedAskAnswer(askId)).toEqual({ selected: ['run'] })
    session.discardThread('th-1')
    accept({ status: 'answered', selected: ['run'] })
    await expect(answering).resolves.toBe(false)
    expect(store.submittedAskAnswer(askId)).toBeUndefined()
    expect(store.isAskRetired(askId, 'th-1')).toBe(false)
  })

  it('removes the Resume card when an accepted answer expires without a frame', async () => {
    vi.useFakeTimers()
    try {
      const events = fakeEvents()
      const session = useAgentSession({
        rest: fakeRest({
          answerAsk: vi.fn(async () => ({ status: 'answered' as const }))
        }),
        events: events.source
      })
      session.start()
      events.status(true)
      await session.sendMessage('build it')
      events.emit(
        wire({
          type: 'agent_ask',
          data: {
            thread_id: 'th-1',
            message_id: 'msg-1',
            ask_id: 'turn-1:call-1',
            kind: 'paused',
            prompt: 'Paused until credits are added.',
            options: [{ id: 'resume', label: 'Resume' }],
            context: {
              message: 'Paused until credits are added.',
              reason: 'no_funds',
              recheck_after_seconds: 60
            },
            min_selections: 1,
            max_selections: 1,
            allow_other: false
          }
        })
      )
      const store = useAgentConversationStore()
      const hasPausedCard = () =>
        store.messages.some((message) =>
          message.parts.some((part) => part.type === 'paused')
        )
      expect(hasPausedCard()).toBe(true)

      await session.answerAsk('turn-1:call-1', { selected: ['resume'] })
      await vi.advanceTimersByTimeAsync(15_000)

      expect(hasPausedCard()).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('reports a 409 after a retry because the first attempt may have landed', async () => {
    vi.useFakeTimers()
    try {
      const answerAsk = vi
        .fn<AgentRestClient['answerAsk']>()
        .mockRejectedValueOnce(new TypeError('connection reset'))
        .mockRejectedValueOnce(
          new AgentApiError('already answered', 409, undefined)
        )
      const { source, emit, status } = fakeEvents()
      const session = useAgentSession({
        rest: fakeRest({ answerAsk }),
        events: source
      })
      session.start()
      status(true)
      await session.sendMessage('build it')
      emit(runApproval('msg-1'))

      const answering = session.answerAsk('turn-1:call-1', {
        selected: ['cancel']
      })
      await vi.advanceTimersByTimeAsync(PAST_ANSWER_RETRY_BACKOFF_MS)
      await answering
      await vi.advanceTimersByTimeAsync(15_001)

      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({ errorType: 'agent_ask_answer_unconfirmed' })
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps a retried refusal unconfirmed for a later resolution frame', async () => {
    const answerAsk = vi
      .fn<AgentRestClient['answerAsk']>()
      .mockRejectedValueOnce(new TypeError('connection reset'))
      .mockRejectedValueOnce(new AgentApiError('gone', 404, undefined))
    const { source, emit, status } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ answerAsk }),
      events: source
    })
    session.start()
    status(true)
    await session.sendMessage('build it')
    emit(runApproval('msg-1'))

    await session.answerAsk('turn-1:call-1', { selected: ['cancel'] })
    expect(
      useAgentConversationStore().messages[0].parts.some(
        (part) => part.type === 'runApproval'
      )
    ).toBe(false)
    emit(askResolved('msg-1', 'turn-1:call-1', ['run']))

    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ errorType: 'agent_ask_answer_superseded' })
    )
  })

  // A 500 here is ambiguous, not a clean miss: `asks.go` CASes the answer onto
  // the row and only then tries to wake the turn, reporting 500 for the wake
  // alone. Re-offering the card would invite the opposite click, which the
  // server answers by replaying the FIRST selection while the card disappears
  // as though the new one had landed. So the card is retired, not retried.
  it('retires an approval after an answer failure that may still have landed', async () => {
    const answerAsk = vi
      .fn<AgentRestClient['answerAsk']>()
      .mockRejectedValue(new AgentApiError('backend blip', 500, undefined))
    const { source, emit } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ answerAsk }),
      events: source
    })
    session.start()
    await session.sendMessage('build it')
    emit(runApproval('msg-1'))

    await session.answerAsk('turn-1:call-1', { selected: ['run'] })

    expect(reportError).toHaveBeenCalledWith(expect.any(AgentApiError), {
      surface: 'agent',
      errorType: 'agent_ask_answer_failed'
    })
    // Not the raw server string: the user is told the outcome is unknown,
    // because it is.
    expect(session.notices.value).toEqual([
      { level: 'error', text: expect.not.stringContaining('backend blip') }
    ])
    expect(session.answeringAskIds.value.has('turn-1:call-1')).toBe(false)
    expect(
      useAgentConversationStore().messages[0].parts.some(
        (part) => part.type === 'runApproval'
      )
    ).toBe(false)
  })

  // PM-1658. A live->down socket transition aborts the active turn, which
  // nulls activeTurnId and disposes the transport, while the turn's parts -- a
  // pending consent card among them -- stay on screen. Most cases below put
  // the card in that detached state. Together they hold the whole answer path
  // to two rules: a click on a rendered card is never a no-op, and nothing
  // that answers it may leave it on screen with no way to release it.
  describe('answering a consent card', () => {
    // Comfortably past the composable's answer backoff and the store's
    // resolution grace, without restating either: a test that pinned the exact
    // values would fail on a tuning change that broke nothing.
    const PAST_ASK_RESOLUTION_GRACE_MS = 60_000

    const firstAccepted = () =>
      vi
        .fn<
          (
            threadId: string,
            req: PostMessageInput
          ) => Promise<AgentTurnAccepted>
        >()
        .mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-1' })

    const parkedOnApproval = async (
      overrides: Partial<AgentRestClient> = {},
      ask: unknown = runApproval('msg-1')
    ) => {
      const answerAsk = vi.fn(async (): Promise<AgentAnswerAccepted> => ({
        status: 'answered',
        selected: ['run']
      }))
      const rest = fakeRest({
        answerAsk,
        postMessage: firstAccepted().mockResolvedValue({
          thread_id: 'th-1',
          message_id: 'msg-2'
        }),
        ...overrides
      })
      const events = fakeEvents()
      const session = useAgentSession({ rest, events: events.source })
      session.start()
      events.status(true)
      await session.sendMessage('build it and run it')
      events.emit(ask)
      return { session, rest, ...events }
    }

    const runCard = () =>
      useAgentConversationStore()
        .messages.flatMap((message) => message.parts)
        .find((part) => part.type === 'runApproval')

    const cardOnScreen = () =>
      useAgentConversationStore().messages.some((message) =>
        message.parts.some((part) => part.type === 'runApproval')
      )

    it.for(['run', 'cancel'] as const)(
      'sends %s rather than dropping the click',
      async (selection) => {
        const { session, rest, emit } = await parkedOnApproval()
        emit(done('msg-1'))
        expect(useAgentConversationStore().activeTurnId).toBeNull()
        expect(cardOnScreen()).toBe(true)

        await session.answerAsk('turn-1:call-1', { selected: [selection] })

        expect(rest.answerAsk).toHaveBeenCalledWith('th-1', 'turn-1:call-1', {
          selected: [selection]
        })
      }
    )

    // A socket drop is not the only way to reach the detached state: a turn
    // COMPLETING gets there too, by agent_message_done -> settleActiveTurn ->
    // clearActive(), which nulls activeTurnId just the same. One gate, two
    // triggers — evidence for the second one came from #18834, which pins the
    // identical symptom with no socket involved.
    it('sends the answer after the turn that raised the card completed', async () => {
      const { session, rest, emit } = await parkedOnApproval()
      emit(done('msg-1'))
      expect(useAgentConversationStore().activeTurnId).toBeNull()
      expect(cardOnScreen()).toBe(true)

      await session.answerAsk('turn-1:call-1', { selected: ['run'] })

      expect(rest.answerAsk).toHaveBeenCalledWith('th-1', 'turn-1:call-1', {
        selected: ['run']
      })
      // No transport survives a settled turn, so no resolution frame can land
      // — the card has to retire on the response instead of waiting for one.
      expect(cardOnScreen()).toBe(false)
    })

    it('stays answerable across a normal send after its turn completed', async () => {
      const { session, rest, emit } = await parkedOnApproval()
      emit(done('msg-1'))

      await session.sendMessage('something else')
      expect(runCard()).not.toHaveProperty('dismissed')
      await session.answerAsk('turn-1:call-1', { selected: ['run'] })

      expect(rest.answerAsk).toHaveBeenCalledWith('th-1', 'turn-1:call-1', {
        selected: ['run']
      })
    })

    it('is not dismissed by a plain send while its turn is still running', async () => {
      const { session, rest } = await parkedOnApproval()

      await session.sendMessage('something else')

      expect(runCard()).not.toHaveProperty('dismissed')
      await session.answerAsk('turn-1:call-1', { selected: ['run'] })
      expect(rest.answerAsk).toHaveBeenCalledWith('th-1', 'turn-1:call-1', {
        selected: ['run']
      })
      expect(cardOnScreen()).toBe(false)
      expect(session.answeringAskIds.value.size).toBe(0)
    })

    it('dismisses itself once answered, since no resolution frame can reach it', async () => {
      const { session, emit } = await parkedOnApproval()
      emit(done('msg-1'))

      await session.answerAsk('turn-1:call-1', { selected: ['run'] })

      expect(cardOnScreen()).toBe(false)
      expect(session.answeringAskIds.value.size).toBe(0)
      expect(session.notices.value).toEqual([])
    })

    it('reports a first-attempt 409 as unconfirmed when the resolution channel is gone', async () => {
      const answerAsk = vi
        .fn<AgentRestClient['answerAsk']>()
        .mockRejectedValue(
          new AgentApiError('ask already resolved', 409, undefined)
        )
      const { source, emit, status } = fakeEvents()
      const session = useAgentSession({
        rest: fakeRest({ answerAsk }),
        events: source
      })
      session.start()
      status(true)
      await session.sendMessage('build it and run it')
      emit(runApproval('msg-1'))
      emit(done('msg-1'))
      status(false)

      await session.answerAsk('turn-1:call-1', { selected: ['run'] })

      expect(cardOnScreen()).toBe(false)
      expect(session.answeringAskIds.value.size).toBe(0)
      expect(session.notices.value).toEqual([
        {
          level: 'error',
          text: enMessages.agent.runApproval.answerUncertain
        }
      ])
      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          errorType: 'agent_ask_answer_unconfirmed'
        })
      )
    })

    it.for([403, 404] as const)(
      'dismisses and reports a card the server refuses with %i',
      async (status) => {
        const answerAsk = vi
          .fn<AgentRestClient['answerAsk']>()
          .mockRejectedValue(
            new AgentApiError('no longer yours', status, undefined)
          )
        const events = fakeEvents()
        const session = useAgentSession({
          rest: fakeRest({ answerAsk }),
          events: events.source
        })
        session.start()
        events.status(true)
        await session.sendMessage('build it and run it')
        events.emit(runApproval('msg-1'))

        await session.answerAsk('turn-1:call-1', { selected: ['run'] })

        // Retrying reproduces it, so the card goes -- but it must not go
        // silently, or its disappearance is indistinguishable from the answer
        // having landed.
        expect(cardOnScreen()).toBe(false)
        expect(session.notices.value).toHaveLength(1)
        expect(reportError).toHaveBeenCalledWith(expect.any(AgentApiError), {
          surface: 'agent',
          errorType: 'agent_ask_answer_refused'
        })
      }
    )

    it('greys out as dismissed when a newer turn is sent', async () => {
      const postMessage = firstAccepted()
      const { session, emit } = await parkedOnApproval({ postMessage })
      postMessage.mockImplementationOnce(async () => {
        expect(runCard()).toMatchObject({ dismissed: true })
        emit(askResolved('msg-1', 'turn-1:call-1', null, 'cancelled'))
        return { thread_id: 'th-1', message_id: 'msg-2' }
      })

      await sendOverCard(session, 'actually, do this instead')

      expect(useAgentConversationStore().activeTurnId).toBe('msg-2')
      expect(
        useAgentConversationStore().messages.flatMap((message) =>
          message.parts.filter((part) => part.type === 'runApproval')
        )
      ).toEqual([expect.objectContaining({ dismissed: true })])
    })

    const turnInProgress = () =>
      new AgentApiError('a turn is already in progress', 409, {
        error: 'a turn is already in progress for this thread',
        type: 'TURN_IN_PROGRESS',
        active_message_id: 'msg-1'
      })

    const refusedSend = (refusal: Error = turnInProgress()) =>
      firstAccepted().mockRejectedValueOnce(refusal)

    function waitingTurn(pendingAskId?: string) {
      return vi.fn(async (): Promise<AgentMessages> => [
        historyRow(1, 'user', 'turn-1', 'build it and run it'),
        pendingApprovalRow(2, 'turn-1', 'msg-1', pendingAskId)
      ])
    }

    const expectCardOpen = () => {
      expect(runCard()).toBeDefined()
      expect(runCard()).not.toMatchObject({ dismissed: true })
    }

    const failedReload = () =>
      vi.fn(async (): Promise<AgentMessages> => {
        throw new TypeError('Failed to fetch')
      })

    function lastFailure(session: ReturnType<typeof useAgentSession>) {
      const failed = session.entries.value.findLast(
        (entry) => entry.role === 'user' && entry.pending?.status === 'failed'
      )
      return failed?.role === 'user' ? failed.pending?.failure : undefined
    }

    function lastNotice(session: ReturnType<typeof useAgentSession>) {
      const failed = session.entries.value.findLast(
        (entry) => entry.role === 'user' && entry.pending?.status === 'failed'
      )
      return failed?.role === 'user'
        ? failed.pending?.failure?.message
        : undefined
    }

    it('keeps the card dismissed and the old turn running when the replacement send fails', async () => {
      const { session, rest, emit } = await parkedOnApproval({
        postMessage: refusedSend(new TypeError('Failed to fetch')),
        getMessages: failedReload()
      })

      expect(await sendOverCard(session, 'actually, do this instead')).toBe(
        false
      )

      expect(rest.cancelMessage).not.toHaveBeenCalled()
      expect(useAgentConversationStore().activeTurnId).toBe('msg-1')
      expect(session.sendDismissesAsk.value).toBe(false)
      expect(runCard()).toMatchObject({ dismissed: true })
      emit(runApproval('msg-1', 'turn-1:call-2'))
      expect(session.sendDismissesAsk.value).toBe(true)
    })

    it('reopens the card and stops offering Send over cards when the agent refuses the message', async () => {
      const { session, rest, emit } = await parkedOnApproval({
        postMessage: refusedSend(),
        getMessages: waitingTurn('turn-1:call-1')
      })
      expect(session.sendDismissesAsk.value).toBe(true)

      expect(await sendOverCard(session, 'actually, do this instead')).toBe(
        false
      )

      expect(runCard()).toBeDefined()
      expect(runCard()).not.toMatchObject({ dismissed: true })
      expect(session.sendDismissesAsk.value).toBe(false)
      expect(lastNotice(session)).toBe('Answer the card or press Stop first.')
      expect(reportError).toHaveBeenCalledWith(
        expect.objectContaining({ status: 409 }),
        expect.objectContaining({ errorType: 'agent_send_message_failed' })
      )
      expect(telemetry.trackAgentError).toHaveBeenCalledWith({
        error_class: 'request_failed',
        failure_stage: 'pre_acceptance',
        retryable: false,
        turn_accepted: false,
        ui_treatment: 'inline_notice'
      })
      await session.answerAsk('turn-1:call-1', { selected: ['cancel'] })
      expect(rest.answerAsk).toHaveBeenCalledWith(
        'th-1',
        'turn-1:call-1',
        expect.objectContaining({ selected: ['cancel'] })
      )
      emit(askResolved('msg-1', 'turn-1:call-1', ['cancel']))
      emit(runApproval('msg-1', 'turn-1:call-2'))
      expect(session.sendDismissesAsk.value).toBe(false)
    })

    it.for([
      {
        name: 'fails',
        getMessages: failedReload,
        cardShown: true,
        latched: true,
        notice: 'Answer the card or press Stop first.'
      },
      {
        name: 'shows the card still pending',
        getMessages: () => waitingTurn('turn-1:call-1'),
        cardShown: true,
        latched: true,
        notice: 'Answer the card or press Stop first.'
      },
      {
        name: 'shows the card already closed',
        getMessages: () => waitingTurn(),
        cardShown: false,
        latched: false,
        notice:
          'This chat still has a response running. Wait for it to finish, or stop it, then send again.'
      }
    ])(
      'after a turn-in-progress refusal whose reload $name, Send over cards is off: $latched',
      async ({ getMessages, cardShown, latched, notice }) => {
        const { session, emit } = await parkedOnApproval({
          postMessage: refusedSend(),
          getMessages: getMessages()
        })

        expect(await sendOverCard(session, 'actually, do this instead')).toBe(
          false
        )

        expect(runCard() !== undefined).toBe(cardShown)
        expect(runCard()).not.toMatchObject({ dismissed: true })
        expect(lastNotice(session)).toBe(notice)
        emit(runApproval('msg-1', 'turn-1:call-2'))
        expect(session.sendDismissesAsk.value).toBe(!latched)
      }
    )

    it('keeps offering Send over cards when the chat changes during a turn-in-progress reload', async () => {
      let answerReload = (_history: AgentMessages) => {}
      const { session, rest } = await parkedOnApproval({
        postMessage: refusedSend(),
        getMessages: waitingTurn('turn-1:call-1')
      })
      vi.mocked(rest.getMessages).mockImplementationOnce(
        () =>
          new Promise<AgentMessages>((resolve) => {
            answerReload = resolve
          })
      )

      const sent = sendOverCard(session, 'actually, do this instead')
      await vi.waitFor(() => expect(rest.getMessages).toHaveBeenCalled())
      session.newChat()
      answerReload([
        historyRow(1, 'user', 'turn-1', 'build it and run it'),
        pendingApprovalRow(2, 'turn-1', 'msg-1', 'turn-1:call-1')
      ])
      expect(await sent).toBe(false)
      await session.loadThread('th-1')

      expectCardOpen()
      expect(session.sendDismissesAsk.value).toBe(true)
    })

    it('keeps offering Send over cards when an ordinary refusal elsewhere outlasts a superseded card refusal', async () => {
      const held = new Map<string, (history: AgentMessages) => void>()
      const settledHistory: Record<string, AgentMessages> = {
        'th-1': [
          historyRow(1, 'user', 'turn-1', 'build it and run it'),
          pendingApprovalRow(2, 'turn-1', 'msg-1', 'turn-1:call-1')
        ],
        'th-2': [
          historyRow(1, 'user', 'turn-b', 'make a video', 'row-b1', 'th-2'),
          {
            ...pendingApprovalRow(2, 'turn-b', 'msg-b'),
            thread_id: 'th-2'
          }
        ]
      }
      const getMessages = vi.fn((threadId: string) =>
        held.has(threadId) || !(threadId in settledHistory)
          ? Promise.resolve(settledHistory[threadId] ?? [])
          : new Promise<AgentMessages>((resolve) => {
              held.set(threadId, resolve)
            })
      )
      const postMessage = refusedSend()
        .mockResolvedValueOnce({ thread_id: 'th-2', message_id: 'msg-b' })
        .mockRejectedValueOnce(
          new AgentApiError('a turn is already in progress', 409, {
            error: 'a turn is already in progress for this thread',
            type: 'TURN_IN_PROGRESS',
            active_message_id: 'msg-b'
          })
        )
      const { session } = await parkedOnApproval({ postMessage, getMessages })

      const sentX = sendOverCard(session, 'actually, do this instead')
      await vi.waitFor(() => expect(held.has('th-1')).toBe(true))
      session.newChat()
      expect(await session.sendMessage('make a video')).toBe(true)
      const sentY = session.sendMessage('and make it longer')
      await vi.waitFor(() => expect(held.has('th-2')).toBe(true))
      held.get('th-1')?.(settledHistory['th-1'])
      expect(await sentX).toBe(false)
      held.get('th-2')?.(settledHistory['th-2'])
      expect(await sentY).toBe(false)
      await session.loadThread('th-1')

      expectCardOpen()
      expect(session.sendDismissesAsk.value).toBe(true)
    })

    it('keeps offering Send over cards when two card refusals in different chats both end without a current reload', async () => {
      const rows: Record<string, AgentMessages> = {
        'th-1': [
          historyRow(1, 'user', 'turn-1', 'build it and run it'),
          pendingApprovalRow(2, 'turn-1', 'msg-1', 'turn-1:call-1')
        ],
        'th-2': [
          historyRow(1, 'user', 'turn-b', 'make a video', 'row-b1', 'th-2'),
          {
            ...pendingApprovalRow(2, 'turn-b', 'msg-b', 'turn-b:call-1'),
            thread_id: 'th-2'
          }
        ]
      }
      const holdNext = new Set<string>()
      const held = new Map<string, () => void>()
      const getMessages = vi.fn((threadId: string) => {
        const history = rows[threadId] ?? []
        if (!holdNext.delete(threadId)) return Promise.resolve(history)
        return new Promise<AgentMessages>((resolve) => {
          held.set(threadId, () => resolve(history))
        })
      })
      let refuseA = (_error: Error) => {}
      const postMessage = firstAccepted()
        .mockReturnValueOnce(
          new Promise<AgentTurnAccepted>((_resolve, reject) => {
            refuseA = reject
          })
        )
        .mockResolvedValueOnce({ thread_id: 'th-2', message_id: 'msg-b' })
        .mockRejectedValueOnce(
          new AgentApiError('a turn is already in progress', 409, {
            error: 'a turn is already in progress for this thread',
            type: 'TURN_IN_PROGRESS',
            active_message_id: 'msg-b'
          })
        )
      const { session, emit } = await parkedOnApproval({
        postMessage,
        getMessages
      })

      const sentA = sendOverCard(session, 'actually, do this instead')
      await vi.waitFor(() => expect(postMessage).toHaveBeenCalledTimes(2))
      session.newChat()
      expect(await session.sendMessage('make a video')).toBe(true)
      emit(runApproval('msg-b', 'turn-b:call-1', 'th-2'))
      holdNext.add('th-2')
      const sentB = sendOverCard(session, 'use the other clip')
      await vi.waitFor(() => expect(held.has('th-2')).toBe(true))
      await session.loadThread('th-1')
      holdNext.add('th-1')
      refuseA(turnInProgress())
      await vi.waitFor(() => expect(held.has('th-1')).toBe(true))
      held.get('th-2')?.()
      expect(await sentB).toBe(false)
      held.get('th-1')?.()
      expect(await sentA).toBe(false)

      expectCardOpen()
      expect(session.sendDismissesAsk.value).toBe(true)
    })

    it('reopens the card before a slow refusal reload answers', async () => {
      const { session, rest } = await parkedOnApproval({
        postMessage: refusedSend()
      })
      vi.mocked(rest.getMessages).mockImplementation(
        () => new Promise<AgentMessages>(() => {})
      )
      const loadsBefore = vi.mocked(rest.getMessages).mock.calls.length
      vi.useFakeTimers()
      try {
        const sent = sendOverCard(session, 'actually, do this instead')
        await vi.waitFor(() =>
          expect(vi.mocked(rest.getMessages).mock.calls.length).toBeGreaterThan(
            loadsBefore
          )
        )
        expectCardOpen()
        expect(session.isSending.value).toBe(true)
        await vi.advanceTimersByTimeAsync(10_000)

        expect(await sent).toBe(false)
        expectCardOpen()
        expect(session.sendDismissesAsk.value).toBe(false)
      } finally {
        vi.useRealTimers()
      }
    })

    describe('checking a send over a card whose response was lost', () => {
      const replacement = 'actually, do this instead'
      const takenAndAnswered = (): AgentMessages => [
        historyRow(1, 'user', 'turn-1', 'build it and run it'),
        historyRow(2, 'assistant', 'turn-1', 'Stopped for you.', 'msg-1'),
        historyRow(3, 'user', 'turn-2', replacement),
        historyRow(4, 'assistant', 'turn-2', 'Doing this instead.', 'msg-2')
      ]
      const takenAndRunning = (): AgentMessages => [
        ...takenAndAnswered().slice(0, 3),
        {
          ...historyRow(4, 'assistant', 'turn-2', '', 'msg-2'),
          status: 'streaming'
        }
      ]
      const checkFailed =
        'Could not check whether the server received your message.'
      const notReceived = 'The agent has not received this message yet.'

      function unsentId(session: ReturnType<typeof useAgentSession>) {
        const unsent = session.entries.value.findLast(
          (entry) => entry.role === 'user' && entry.pending !== undefined
        )
        assert(unsent?.role === 'user' && unsent.pending !== undefined)
        return unsent.pending.clientMessageId
      }

      async function lostOverCard(
        {
          getMessages = failedReload(),
          ...overrides
        }: Partial<AgentRestClient> = {},
        ask?: unknown
      ) {
        const parked = await parkedOnApproval(
          {
            postMessage: refusedSend(new TypeError('Failed to fetch')),
            ...overrides,
            getMessages: vi
              .fn<AgentRestClient['getMessages']>((...args) =>
                getMessages(...args)
              )
              .mockRejectedValueOnce(new TypeError('Failed to fetch'))
          },
          ask
        )
        expect(await sendOverCard(parked.session, replacement)).toBe(false)
        await vi.waitFor(() =>
          expect(lastFailure(parked.session)).toMatchObject({
            check: 'ready',
            message: checkFailed
          })
        )
        return { ...parked, pendingId: () => unsentId(parked.session) }
      }

      async function postingOverCard(
        getMessages: AgentRestClient['getMessages']
      ) {
        let lose = () => {}
        const parked = await parkedOnApproval({
          postMessage: firstAccepted().mockImplementationOnce(
            () =>
              new Promise((_, reject) => {
                lose = () => reject(new TypeError('Failed to fetch'))
              })
          ),
          getMessages: vi.fn(getMessages)
        })
        const sending = sendOverCard(parked.session, replacement)
        await vi.waitFor(() =>
          expect(parked.rest.postMessage).toHaveBeenCalledTimes(2)
        )
        const loseResponse = async () => {
          lose()
          expect(await sending).toBe(false)
        }
        return { ...parked, loseResponse }
      }

      async function reopenPanel(
        session: ReturnType<typeof useAgentSession>,
        rest: AgentRestClient
      ) {
        session.stop()
        await Promise.resolve()
        const reopened = useAgentSession({ rest, events: fakeEvents().source })
        reopened.start()
        return reopened
      }

      const stoppedTurns = (rest: AgentRestClient) =>
        vi.mocked(rest.cancelMessage).mock.calls.map(([, turn]) => turn)

      it.for([
        {
          name: 'a dropped connection',
          error: new TypeError('Failed to fetch')
        },
        {
          name: 'a gateway error',
          error: new AgentApiError('Bad Gateway', 502, { error: 'Bad Gateway' })
        },
        {
          name: 'a server error',
          error: new AgentApiError('Internal Server Error', 500, undefined)
        },
        {
          name: 'a timeout',
          error: new DOMException('Timed out', 'TimeoutError')
        },
        {
          name: 'an unreadable acknowledgement',
          error: new AgentResponseUnreadableError('unreadable body')
        }
      ])(
        'reads the chat once and offers a check, not Retry, when that fails after $name',
        async ({ error }) => {
          const { session, rest } = await lostOverCard({
            postMessage: refusedSend(error)
          })

          expect(runCard()).toMatchObject({ dismissed: true })
          expect(rest.getMessages).toHaveBeenCalledOnce()
          expect(session.notices.value).toEqual([])
          expect(lastFailure(session)).toEqual({
            kind: 'request',
            message: checkFailed,
            retryable: false,
            uncertain: true,
            check: 'ready'
          })
        }
      )

      it('reopens the card without a click when the agent still waits on it', async () => {
        const { session, rest } = await parkedOnApproval({
          postMessage: refusedSend(new TypeError('Failed to fetch')),
          getMessages: waitingTurn('turn-1:call-1')
        })

        expect(await sendOverCard(session, replacement)).toBe(false)

        await vi.waitFor(() =>
          expect(lastFailure(session)).toMatchObject({
            message: notReceived,
            check: 'ready'
          })
        )
        expectCardOpen()
        expect(rest.postMessage).toHaveBeenCalledTimes(2)
      })

      it('gives the card back from a check made after the panel reloads', async () => {
        const { session, rest, pendingId } = await lostOverCard()
        const id = pendingId()
        const reloaded = await reopenPanel(session, rest)
        await vi.waitFor(() =>
          expect(rest.getMessages).toHaveBeenCalledTimes(2)
        )
        await vi.waitFor(() => expect(reloaded.isHydrating.value).toBe(false))
        expect(runCard()).toMatchObject({ dismissed: true })
        vi.mocked(rest.getMessages).mockImplementation(
          waitingTurn('turn-1:call-1')
        )

        await reloaded.checkUnconfirmedSend(id)

        expect(rest.getMessages).toHaveBeenCalledTimes(3)
        expectCardOpen()
        await reloaded.answerAsk('turn-1:call-1', { selected: ['run'] })
        expect(rest.answerAsk).toHaveBeenCalledExactlyOnceWith(
          'th-1',
          'turn-1:call-1',
          expect.objectContaining({ selected: ['run'] })
        )
        expect(rest.postMessage).toHaveBeenCalledTimes(2)
      })

      it('clears the failed copy when the panel reloaded the message before its send failed', async () => {
        const { session, rest, loseResponse } = await postingOverCard(
          async () => takenAndAnswered()
        )
        const reopened = await reopenPanel(session, rest)
        await vi.waitFor(() =>
          expect(reopened.entries.value).toContainEqual(
            expect.objectContaining({ role: 'assistant', id: 'turn-2' })
          )
        )
        await loseResponse()

        await reopened.checkUnconfirmedSend(unsentId(reopened))

        expect(lastFailure(reopened)).toBeUndefined()
        expect(
          reopened.entries.value.flatMap((entry) =>
            entry.role === 'user' ? [entry.text] : []
          )
        ).toEqual(['build it and run it', replacement])
      })

      it('leaves the check to the reopened panel when the send fails after it opened', async () => {
        const { session, rest, loseResponse } = await postingOverCard(
          () => new Promise(() => {})
        )
        const reopened = await reopenPanel(session, rest)
        await vi.waitFor(() => expect(rest.getMessages).toHaveBeenCalledOnce())

        await loseResponse()

        expect(rest.getMessages).toHaveBeenCalledOnce()
        expect(lastFailure(reopened)).toMatchObject({ check: 'ready' })
      })

      it('does not check a send that failed after the user left its chat', async () => {
        const { session, rest, loseResponse } =
          await postingOverCard(failedReload())
        const lost = unsentId(session)
        session.newChat()

        await loseResponse()

        expect(rest.getMessages).not.toHaveBeenCalled()
        expect(
          useAgentConversationStore().getPendingSend(lost)?.failure
        ).toMatchObject({ check: 'ready' })
      })

      it('does not check while the reopened panel is still loading the chat', async () => {
        let land = (_: AgentMessages) => {}
        const { session, rest, pendingId } = await lostOverCard()
        const lost = pendingId()
        vi.mocked(rest.getMessages)
          .mockImplementationOnce(
            () =>
              new Promise((resolve) => {
                land = resolve
              })
          )
          .mockImplementation(async () => takenAndAnswered())
        const reopened = await reopenPanel(session, rest)
        await vi.waitFor(() =>
          expect(rest.getMessages).toHaveBeenCalledTimes(2)
        )

        await reopened.checkUnconfirmedSend(lost)
        expect(rest.getMessages).toHaveBeenCalledTimes(2)
        land(await waitingTurn('turn-1:call-1')())
        await vi.waitFor(() => expect(reopened.isHydrating.value).toBe(false))
        await reopened.checkUnconfirmedSend(lost)

        expect(runCard()).toBeUndefined()
        expect(lastFailure(reopened)).toBeUndefined()
        expect(reopened.entries.value).toContainEqual(
          expect.objectContaining({ role: 'user', text: replacement })
        )
      })

      it('reopens the card for an answer when the agent still waits on it', async () => {
        const { session, rest, pendingId } = await lostOverCard({
          getMessages: waitingTurn('turn-1:call-1')
        })

        await session.checkUnconfirmedSend(pendingId())

        expectCardOpen()
        expect(session.sendDismissesAsk.value).toBe(true)
        expect(lastFailure(session)).toMatchObject({
          message: notReceived,
          retryable: false,
          check: 'ready'
        })
        await session.answerAsk('turn-1:call-1', { selected: ['run'] })
        expect(rest.answerAsk).toHaveBeenCalledExactlyOnceWith(
          'th-1',
          'turn-1:call-1',
          expect.objectContaining({ selected: ['run'] })
        )
        expect(rest.postMessage).toHaveBeenCalledTimes(2)
      })

      it('finds the message on a later check when the server takes it after the card came back', async () => {
        const getMessages = vi
          .fn<AgentRestClient['getMessages']>()
          .mockImplementationOnce(waitingTurn('turn-1:call-1'))
          .mockImplementation(async () => takenAndAnswered())
        const { session, emit, pendingId } = await lostOverCard({ getMessages })
        await session.checkUnconfirmedSend(pendingId())
        expectCardOpen()

        emit(askResolved('msg-1', 'turn-1:call-1', null, 'cancelled'))
        emit(done('msg-1'))
        expect(runCard()).toBeUndefined()
        await session.checkUnconfirmedSend(pendingId())

        expect(lastFailure(session)).toBeUndefined()
        expect(
          session.entries.value.flatMap((entry) =>
            entry.role === 'user' ? [entry.text] : []
          )
        ).toEqual(['build it and run it', replacement])
      })

      it('keeps a message that repeats the prompt behind the card until the server has it', async () => {
        const { session, rest } = await parkedOnApproval({
          postMessage: refusedSend(new TypeError('Failed to fetch')),
          getMessages: waitingTurn('turn-1:call-1')
        })

        expect(await sendOverCard(session, 'build it and run it')).toBe(false)

        await vi.waitFor(() =>
          expect(lastFailure(session)).toMatchObject({
            message: notReceived,
            check: 'ready'
          })
        )
        expect(rest.postMessage).toHaveBeenCalledTimes(2)
      })

      it('does not take a later message with the same text for the lost one', async () => {
        const getMessages = vi.fn(async (): Promise<AgentMessages> => [
          historyRow(1, 'user', 'turn-1', 'build it and run it'),
          historyRow(2, 'assistant', 'turn-1', 'Stopped for you.', 'msg-1'),
          historyRow(3, 'user', 'turn-3', replacement),
          historyRow(4, 'assistant', 'turn-3', 'Done.', 'msg-3')
        ])
        const { session, emit, pendingId } = await lostOverCard({
          getMessages,
          postMessage: refusedSend(
            new TypeError('Failed to fetch')
          ).mockResolvedValue({ thread_id: 'th-1', message_id: 'msg-3' })
        })
        const lost = pendingId()
        emit(done('msg-1'))
        expect(await session.sendMessage(replacement)).toBe(true)
        emit(done('msg-3'))

        await session.checkUnconfirmedSend(lost)

        expect(
          useAgentConversationStore().getPendingSend(lost)?.failure
        ).toMatchObject({ message: notReceived, check: 'ready' })
      })

      it('does not take a message with the same text that is still being sent for the lost one', async () => {
        let land = (_: AgentMessages) => {}
        let accept = (_: AgentTurnAccepted) => {}
        const { session, rest, emit, pendingId } = await lostOverCard({
          getMessages: () =>
            new Promise((resolve) => {
              land = resolve
            }),
          postMessage: refusedSend(
            new TypeError('Failed to fetch')
          ).mockImplementationOnce(
            () =>
              new Promise((resolve) => {
                accept = resolve
              })
          )
        })
        const lost = pendingId()
        const checking = session.checkUnconfirmedSend(lost)
        emit(done('msg-1'))
        const sending = session.sendMessage(replacement)
        await vi.waitFor(() =>
          expect(rest.postMessage).toHaveBeenCalledTimes(3)
        )

        land([
          ...takenAndAnswered().slice(0, 2),
          historyRow(3, 'user', 'turn-3', replacement),
          {
            ...historyRow(4, 'assistant', 'turn-3', '', 'msg-3'),
            status: 'streaming'
          }
        ])
        await checking
        accept({ thread_id: 'th-1', message_id: 'msg-3' })
        expect(await sending).toBe(true)

        const store = useAgentConversationStore()
        expect(store.getPendingSend(lost)?.failure).toMatchObject({
          check: 'ready'
        })
        expect(store.activeTurnId).toBe('msg-3')
      })

      it('does not check while another message is being sent', async () => {
        let accept = (_: AgentTurnAccepted) => {}
        const { session, rest, emit, pendingId } = await lostOverCard({
          postMessage: refusedSend(
            new TypeError('Failed to fetch')
          ).mockImplementationOnce(
            () =>
              new Promise((resolve) => {
                accept = resolve
              })
          )
        })
        const lost = pendingId()
        emit(done('msg-1'))
        const sending = session.sendMessage('something new')
        await vi.waitFor(() =>
          expect(rest.postMessage).toHaveBeenCalledTimes(3)
        )

        await session.checkUnconfirmedSend(lost)

        expect(rest.getMessages).toHaveBeenCalledOnce()
        accept({ thread_id: 'th-1', message_id: 'msg-3' })
        expect(await sending).toBe(true)
      })

      it('keeps a newer turn accepted while the read was on its way', async () => {
        let land = (_: AgentMessages) => {}
        const { session, emit, pendingId } = await lostOverCard({
          getMessages: vi.fn(
            () =>
              new Promise<AgentMessages>((resolve) => {
                land = resolve
              })
          ),
          postMessage: refusedSend(
            new TypeError('Failed to fetch')
          ).mockResolvedValue({ thread_id: 'th-1', message_id: 'msg-3' })
        })
        const lost = pendingId()
        const checking = session.checkUnconfirmedSend(lost)
        emit(done('msg-1'))
        expect(await session.sendMessage('something new')).toBe(true)

        land(await waitingTurn('turn-1:call-1')())
        await checking

        expect(useAgentConversationStore().activeTurnId).toBe('msg-3')
        expect(
          session.entries.value.filter(
            (entry) => entry.role === 'user' && entry.text === 'something new'
          )
        ).toHaveLength(1)
        expect(
          useAgentConversationStore().getPendingSend(lost)?.failure
        ).toMatchObject({ check: 'ready' })
      })

      it.for([
        {
          name: 'stops the replacement',
          later: [],
          cancels: ['msg-1', 'msg-2']
        },
        {
          name: 'leaves a later turn with the same text from another tab running',
          later: [
            historyRow(5, 'user', 'turn-9', replacement),
            {
              ...historyRow(6, 'assistant', 'turn-9', '', 'msg-9'),
              status: 'streaming' as const
            }
          ],
          cancels: ['msg-1']
        }
      ])(
        'applies a Stop pressed while the lost message was posting: $name',
        async ({ later, cancels }) => {
          const { session, rest, loseResponse } = await postingOverCard(
            async () => [
              ...takenAndAnswered().slice(0, 3),
              {
                ...historyRow(4, 'assistant', 'turn-2', '', 'msg-2'),
                status: later.length === 0 ? 'streaming' : 'complete'
              },
              ...later
            ]
          )
          await session.stopTurn('button')
          await loseResponse()
          await vi.waitFor(() => expect(lastFailure(session)).toBeUndefined())
          await new Promise<void>((resolve) => setTimeout(resolve, 0))

          expect(stoppedTurns(rest)).toEqual(cancels)
        }
      )

      it('stops the message a check finds running when Stop came after the send failed', async () => {
        const { session, rest, pendingId } = await lostOverCard({
          getMessages: async () => takenAndRunning()
        })
        const lost = pendingId()
        await session.stopTurn('button')

        await session.checkUnconfirmedSend(lost)

        await vi.waitFor(() =>
          expect(stoppedTurns(rest)).toEqual(['msg-1', 'msg-2'])
        )
      })

      it('remembers a Stop pressed after a check gave the card back', async () => {
        const { session, rest, pendingId } = await lostOverCard({
          getMessages: waitingTurn('turn-1:call-1')
        })
        const lost = pendingId()
        await session.checkUnconfirmedSend(lost)
        expectCardOpen()
        await session.stopTurn('button')
        vi.mocked(rest.getMessages).mockImplementation(async () =>
          takenAndRunning()
        )

        await session.checkUnconfirmedSend(lost)

        await vi.waitFor(() =>
          expect(stoppedTurns(rest)).toEqual(['msg-1', 'msg-2'])
        )
      })

      it('remembers a Stop on a reopened turn that has several stored rows', async () => {
        const { session, rest, pendingId } = await lostOverCard()
        const lost = pendingId()
        vi.mocked(rest.getMessages).mockImplementation(async () => [
          historyRow(1, 'user', 'turn-1', 'build it and run it'),
          historyRow(2, 'assistant', 'turn-1', 'Building.', 'msg-1'),
          pendingApprovalRow(3, 'turn-1', 'msg-1b', 'turn-1:call-1')
        ])
        const reopened = await reopenPanel(session, rest)
        await vi.waitFor(() =>
          expect(useAgentConversationStore().activeTurnId).toBe('msg-1b')
        )
        await vi.waitFor(() => expect(reopened.isHydrating.value).toBe(false))
        await reopened.stopTurn('button')
        vi.mocked(rest.getMessages).mockImplementation(async () =>
          takenAndRunning()
        )

        await reopened.checkUnconfirmedSend(lost)

        await vi.waitFor(() =>
          expect(stoppedTurns(rest)).toEqual(['msg-1b', 'msg-2'])
        )
      })

      it('stops the message when the user returns to the chat it is running in', async () => {
        const { session, rest, loseResponse } = await postingOverCard(
          async () => takenAndRunning()
        )
        await session.stopTurn('button')
        const reopened = await reopenPanel(session, rest)
        await vi.waitFor(() =>
          expect(useAgentConversationStore().activeTurnId).toBe('msg-2')
        )
        reopened.newChat()
        await loseResponse()
        expect(stoppedTurns(rest)).toEqual(['msg-1'])

        await reopened.loadThread('th-1')

        await vi.waitFor(() =>
          expect(stoppedTurns(rest)).toEqual(['msg-1', 'msg-2'])
        )
      })

      it('stops the message when the user returns a second time, from the cached chat', async () => {
        const { session, rest, loseResponse } = await postingOverCard(
          async () => takenAndRunning()
        )
        await session.stopTurn('button')
        const reopened = await reopenPanel(session, rest)
        await vi.waitFor(() =>
          expect(useAgentConversationStore().activeTurnId).toBe('msg-2')
        )
        reopened.newChat()
        await reopened.loadThread('th-1')
        reopened.newChat()
        await loseResponse()
        const reads = vi.mocked(rest.getMessages).mock.calls.length

        await reopened.loadThread('th-1')

        await vi.waitFor(() =>
          expect(stoppedTurns(rest)).toEqual(['msg-1', 'msg-2'])
        )
        expect(rest.getMessages).toHaveBeenCalledTimes(reads)
      })

      it('reports a failed Stop on a later turn while an old message is still unconfirmed', async () => {
        const { session, emit, pendingId } = await lostOverCard({
          postMessage: refusedSend(
            new TypeError('Failed to fetch')
          ).mockResolvedValue({ thread_id: 'th-1', message_id: 'msg-3' }),
          cancelMessage: vi.fn(async () => {
            throw new AgentApiError('gone', 404, undefined)
          })
        })
        const lost = pendingId()
        emit(done('msg-1'))
        expect(await session.sendMessage('something new')).toBe(true)

        await session.stopTurn('button')

        expect(session.notices.value).toEqual([
          expect.objectContaining({ level: 'error' })
        ])
        expect(
          useAgentConversationStore().getPendingSend(lost)?.stopRequested
        ).toBeUndefined()
      })

      it('checks, not retries, a message whose card was answered while it was being prepared', async () => {
        let prepared = () => {}
        const rest = fakeRest({
          postMessage: refusedSend(new TypeError('Failed to fetch')),
          answerAsk: vi.fn(() => new Promise<AgentAnswerAccepted>(() => {})),
          getMessages: failedReload()
        })
        const prepare = vi
          .fn<() => Promise<void>>()
          .mockResolvedValueOnce()
          .mockImplementation(
            () =>
              new Promise((resolve) => {
                prepared = resolve
              })
          )
        const { source, emit, status } = fakeEvents()
        const session = useAgentSession({
          rest,
          events: source,
          workflow: { current: () => undefined, adopted: vi.fn(), prepare }
        })
        session.start()
        status(true)
        await session.sendMessage('build it and run it')
        emit(runApproval('msg-1'))
        const sending = sendOverCard(session, replacement)
        await vi.waitFor(() => expect(prepare).toHaveBeenCalledTimes(2))
        void session.answerAsk('turn-1:call-1', { selected: ['run'] })
        prepared()

        expect(await sending).toBe(false)

        await vi.waitFor(() =>
          expect(lastFailure(session)).toMatchObject({
            message: checkFailed,
            retryable: false,
            check: 'ready'
          })
        )
        expect(rest.postMessage).toHaveBeenCalledTimes(2)
      })

      it('gives the card back before an unconfirmed message is deleted', async () => {
        const { session, rest, pendingId } = await lostOverCard()

        expect(await session.settleBeforeDelete(pendingId())).toBe(false)
        expect(runCard()).toMatchObject({ dismissed: true })
        expect(lastFailure(session)).toMatchObject({ message: checkFailed })

        vi.mocked(rest.getMessages).mockImplementation(
          waitingTurn('turn-1:call-1')
        )
        expect(await session.settleBeforeDelete(pendingId())).toBe(true)
        expectCardOpen()
      })

      it('gives the card back before a delete when the reopened panel could not load the chat', async () => {
        const { session, rest, pendingId } = await lostOverCard()
        const lost = pendingId()
        const reopened = await reopenPanel(session, rest)
        await vi.waitFor(() =>
          expect(rest.getMessages).toHaveBeenCalledTimes(2)
        )
        await vi.waitFor(() => expect(reopened.isHydrating.value).toBe(false))
        expect(useAgentConversationStore().activeTurnId).toBeNull()
        expect(runCard()).toMatchObject({ dismissed: true })
        vi.mocked(rest.getMessages).mockImplementation(
          waitingTurn('turn-1:call-1')
        )

        expect(await reopened.settleBeforeDelete(lost)).toBe(true)

        expectCardOpen()
      })

      it('keeps an unconfirmed message whose delete comes while its chat is loading', async () => {
        let land = (_: AgentMessages) => {}
        const { session, rest, pendingId } = await lostOverCard()
        const lost = pendingId()
        vi.mocked(rest.getMessages).mockImplementation(
          () =>
            new Promise((resolve) => {
              land = resolve
            })
        )
        const reopened = await reopenPanel(session, rest)
        await vi.waitFor(() =>
          expect(rest.getMessages).toHaveBeenCalledTimes(2)
        )

        expect(await reopened.settleBeforeDelete(lost)).toBe(false)

        land(await waitingTurn('turn-1:call-1')())
        await vi.waitFor(() => expect(reopened.isHydrating.value).toBe(false))
        expectCardOpen()
        expect(await reopened.settleBeforeDelete(lost)).toBe(true)
      })

      it('deletes an ordinary failed message at once while its chat is loading', async () => {
        const { session, rest, emit } = await parkedOnApproval({
          postMessage: refusedSend(new TypeError('Failed to fetch'))
        })
        emit(done('msg-1'))
        expect(await session.sendMessage('something new')).toBe(false)
        const failed = unsentId(session)
        vi.mocked(rest.getMessages).mockImplementation(
          () => new Promise(() => {})
        )
        const reopened = await reopenPanel(session, rest)
        await vi.waitFor(() => expect(reopened.isHydrating.value).toBe(true))

        expect(await reopened.settleBeforeDelete(failed)).toBe(true)
      })

      describe('over a card loaded from history', () => {
        async function lostOverLoadedCard() {
          const rest = fakeRest({
            postMessage: vi
              .fn<AgentRestClient['postMessage']>()
              .mockRejectedValue(new TypeError('Failed to fetch')),
            getMessages: vi
              .fn<AgentRestClient['getMessages']>()
              .mockImplementationOnce(waitingTurn('turn-1:call-1'))
              .mockImplementation(failedReload())
          })
          const session = useAgentSession({
            rest,
            events: fakeEvents().source
          })
          session.start()
          await session.loadThread('th-1')
          expectCardOpen()
          vi.mocked(rest.getMessages).mockImplementation(failedReload())
          expect(await sendOverCard(session, replacement)).toBe(false)
          await vi.waitFor(() =>
            expect(lastFailure(session)).toMatchObject({
              message: checkFailed,
              check: 'ready'
            })
          )
          return { session, rest, lost: unsentId(session) }
        }

        it('reads the chat before a delete', async () => {
          const { session, rest, lost } = await lostOverLoadedCard()
          expect(await session.settleBeforeDelete(lost)).toBe(false)
          vi.mocked(rest.getMessages).mockImplementation(
            waitingTurn('turn-1:call-1')
          )

          expect(await session.settleBeforeDelete(lost)).toBe(true)

          expectCardOpen()
        })

        it('remembers a Stop pressed after the send failed', async () => {
          const { session, rest, lost } = await lostOverLoadedCard()
          await session.stopTurn('button')
          vi.mocked(rest.getMessages).mockImplementation(async () =>
            takenAndRunning()
          )

          await session.checkUnconfirmedSend(lost)

          await vi.waitFor(() =>
            expect(stoppedTurns(rest)).toEqual(['msg-1', 'msg-2'])
          )
        })
      })

      it('reads the chat before a delete even after the turn behind the card has ended', async () => {
        const { session, rest, emit, pendingId } = await lostOverCard()
        const lost = pendingId()
        emit(askResolved('msg-1', 'turn-1:call-1', null, 'cancelled'))
        emit(done('msg-1'))

        expect(await session.settleBeforeDelete(lost)).toBe(false)
        expect(lastFailure(session)).toMatchObject({ message: checkFailed })

        vi.mocked(rest.getMessages).mockImplementation(async () =>
          takenAndAnswered().slice(0, 2)
        )
        expect(await session.settleBeforeDelete(lost)).toBe(true)
      })

      it('stops a message found running by the read before its delete', async () => {
        const { session, rest, emit, loseResponse } =
          await postingOverCard(failedReload())
        await session.stopTurn('button')
        await loseResponse()
        await vi.waitFor(() =>
          expect(lastFailure(session)).toMatchObject({ message: checkFailed })
        )
        emit(done('msg-1'))
        vi.mocked(rest.getMessages).mockImplementation(async () =>
          takenAndRunning()
        )

        expect(await session.settleBeforeDelete(unsentId(session))).toBe(true)

        await vi.waitFor(() =>
          expect(stoppedTurns(rest)).toEqual(['msg-1', 'msg-2'])
        )
      })

      it('does not mark an old unconfirmed message stopped while a new one is posting', async () => {
        const { session, rest, emit, pendingId } = await lostOverCard({
          postMessage: refusedSend(
            new TypeError('Failed to fetch')
          ).mockImplementationOnce(() => new Promise(() => {}))
        })
        const lost = pendingId()
        emit(done('msg-1'))
        void session.sendMessage('something new')
        await vi.waitFor(() =>
          expect(rest.postMessage).toHaveBeenCalledTimes(3)
        )

        await session.stopTurn('button')

        expect(
          useAgentConversationStore().getPendingSend(lost)?.stopRequested
        ).toBeUndefined()
      })

      it.for([
        { name: 'its card is answerable again', reopened: true },
        { name: 'a later turn is running', reopened: false }
      ])(
        'deletes an unconfirmed message without a read when $name',
        async ({ reopened }) => {
          const { session, rest, emit, pendingId } = await lostOverCard({
            getMessages: waitingTurn('turn-1:call-1'),
            postMessage: refusedSend(
              new TypeError('Failed to fetch')
            ).mockResolvedValue({ thread_id: 'th-1', message_id: 'msg-3' })
          })
          const lost = pendingId()
          if (reopened) {
            await session.checkUnconfirmedSend(lost)
          } else {
            emit(done('msg-1'))
            expect(await session.sendMessage('something new')).toBe(true)
          }
          vi.mocked(rest.getMessages).mockClear()

          expect(await session.settleBeforeDelete(lost)).toBe(true)

          expect(rest.getMessages).not.toHaveBeenCalled()
        }
      )

      it('stops the message a reopened panel finds running', async () => {
        const { session, rest, loseResponse } =
          await postingOverCard(failedReload())
        await session.stopTurn('button')
        await loseResponse()
        await vi.waitFor(() =>
          expect(lastFailure(session)).toMatchObject({ message: checkFailed })
        )
        vi.mocked(rest.getMessages).mockImplementation(async () =>
          takenAndRunning()
        )

        await reopenPanel(session, rest)

        await vi.waitFor(() =>
          expect(stoppedTurns(rest)).toEqual(['msg-1', 'msg-2'])
        )
      })

      it.for(
        [
          { kind: 'run approval', ask: runApproval('msg-1') },
          { kind: 'question', ask: askUser('msg-1') },
          { kind: 'delete approval', ask: deleteApproval('msg-1') }
        ].flatMap((card) => [
          { ...card, name: 'still waits on it', waits: true },
          { ...card, name: 'closed it', waits: false }
        ])
      )(
        'keeps a dismissed $kind dismissed through a reconnect when the agent $name',
        async ({ ask, waits }) => {
          vi.useFakeTimers()
          try {
            const frame = zAgentWsEvent.parse(ask)
            assert(frame.type === 'agent_ask')
            const { session, status } = await lostOverCard(
              {
                getMessages: async () => [
                  historyRow(1, 'user', 'turn-1', 'build it and run it'),
                  {
                    ...pendingApprovalRow(2, 'turn-1', 'msg-1'),
                    ...(waits && { pending_ask: frame.data })
                  }
                ]
              },
              ask
            )
            const store = useAgentConversationStore()

            status(false)
            status(true)
            await vi.advanceTimersByTimeAsync(5_000)

            expect(
              store.messages.flatMap((message) =>
                message.parts.filter(
                  (part) => 'dismissed' in part && part.dismissed
                )
              )
            ).toHaveLength(1)
            expect(lastFailure(session)).toMatchObject({ check: 'ready' })
            expect(
              telemetry.trackAgentRunApprovalRecoveryOutcome
            ).not.toHaveBeenCalled()
            store.restoreAsks(['turn-1:call-1'], 'th-1')
            expect(store.activeAskOpen).toBe(waits)
          } finally {
            vi.useRealTimers()
          }
        }
      )

      it('shows the message and its reply when the server had taken it', async () => {
        const { session, rest, pendingId } = await lostOverCard({
          getMessages: vi.fn(async () => takenAndAnswered())
        })

        await session.checkUnconfirmedSend(pendingId())

        expect(runCard()).toBeUndefined()
        expect(lastFailure(session)).toBeUndefined()
        expect(
          session.entries.value.map((entry) =>
            entry.role === 'user' ? entry.text : entry.parts
          )
        ).toEqual([
          'build it and run it',
          [expect.objectContaining({ text: 'Stopped for you.' })],
          replacement,
          [expect.objectContaining({ text: 'Doing this instead.' })]
        ])
        expect(rest.postMessage).toHaveBeenCalledTimes(2)
      })

      it('reads once for repeated clicks and gives up on a read that hangs', async () => {
        vi.useFakeTimers()
        try {
          let land = (_: AgentMessages) => {}
          const getMessages = vi.fn(
            () =>
              new Promise<AgentMessages>((resolve) => {
                land = resolve
              })
          )
          const { session, pendingId } = await lostOverCard({ getMessages })

          const checking = session.checkUnconfirmedSend(pendingId())
          expect(lastFailure(session)).toMatchObject({ check: 'running' })
          await session.checkUnconfirmedSend(pendingId())
          await vi.advanceTimersByTimeAsync(5_000)
          await checking
          land(await waitingTurn('turn-1:call-1')())
          await vi.advanceTimersByTimeAsync(0)

          expect(getMessages).toHaveBeenCalledOnce()
          expect(runCard()).toMatchObject({ dismissed: true })
          expect(lastFailure(session)).toMatchObject({
            message: checkFailed,
            check: 'ready'
          })
        } finally {
          vi.useRealTimers()
        }
      })

      it('leaves the chat the user moved to alone when the read lands late', async () => {
        let land = (_: AgentMessages) => {}
        const getMessages = vi
          .fn<AgentRestClient['getMessages']>()
          .mockImplementationOnce(
            () =>
              new Promise((resolve) => {
                land = resolve
              })
          )
        const { session, pendingId } = await lostOverCard({ getMessages })
        const id = pendingId()
        const checking = session.checkUnconfirmedSend(id)

        session.newChat()
        land(await waitingTurn('turn-1:call-1')())
        await checking

        expect(session.entries.value).toEqual([])
        expect(
          useAgentConversationStore().getPendingSend(id)?.failure
        ).toMatchObject({ check: 'ready' })
      })
    })

    it('shows the error overlay when the reload after a turn-in-progress refusal fails', async () => {
      const { session } = await parkedOnApproval({
        postMessage: refusedSend(),
        getMessages: failedReload()
      })

      expect(await sendOverCard(session, 'actually, do this instead')).toBe(
        false
      )

      expect(session.notices.value).toEqual([
        expect.objectContaining({ level: 'error' })
      ])
    })

    it.for([{ name: 'a turn in progress', refusal: turnInProgress }])(
      'closes the chat when the reload after $name finds it deleted',
      async ({ refusal }) => {
        const { session } = await parkedOnApproval({
          postMessage: refusedSend(refusal()),
          getMessages: vi.fn(async (): Promise<AgentMessages> => {
            throw new AgentApiError('not found', 404, undefined)
          })
        })

        expect(await sendOverCard(session, 'actually, do this instead')).toBe(
          false
        )

        expect(useAgentConversationStore().threadId).toBeNull()
      }
    )

    it.for([
      {
        name: 'it is out of credits',
        refusal: () => admissionError('no_funds', 'Out of credits')
      },
      {
        name: 'it answers with a conflict that is not a turn in progress',
        refusal: () => new AgentApiError('conflict', 409, { error: 'conflict' })
      },
      {
        name: 'its credits are unavailable',
        refusal: () =>
          admissionError('funds_unavailable', 'Credits are unavailable', 30)
      },
      {
        name: 'it rejects an attachment',
        refusal: () => attachmentRejected()
      }
    ])(
      'reopens the card and keeps Send over cards on when $name',
      async ({ refusal }) => {
        const { session } = await parkedOnApproval({
          postMessage: refusedSend(refusal())
        })

        expect(await sendOverCard(session, 'actually, do this instead')).toBe(
          false
        )

        expectCardOpen()
        expect(session.sendDismissesAsk.value).toBe(true)
      }
    )

    function attachmentRejected() {
      return new AgentApiError(
        'a.pdf is not a file type the agent accepts',
        422,
        {
          type: 'ATTACHMENT_TYPE_NOT_ACCEPTED',
          rejected: ['a.pdf'],
          rejected_count: 1
        }
      )
    }

    function heldSend() {
      let refuse = (_error: Error) => {}
      const held = new Promise<AgentTurnAccepted>((_resolve, reject) => {
        refuse = reject
      })
      const postMessage = firstAccepted().mockReturnValueOnce(held)
      return { postMessage, refuse: (error: Error) => refuse(error) }
    }

    it('drops a run card another tab answered while the send was in flight', async () => {
      const { postMessage, refuse } = heldSend()
      const { session, emit } = await parkedOnApproval({ postMessage })

      const sent = sendOverCard(session, 'actually, do this instead')
      await vi.waitFor(() => expect(postMessage).toHaveBeenCalledTimes(2))
      emit(askResolved('msg-1', 'turn-1:call-1', ['run']))
      refuse(attachmentRejected())

      expect(await sent).toBe(false)
      expect(runCard()).toBeUndefined()
    })

    it.for([
      {
        name: 'rejects an attachment',
        refusal: attachmentRejected,
        latched: false
      },
      {
        name: 'answers with a turn in progress',
        refusal: turnInProgress,
        latched: false
      }
    ])(
      'reopens the card for when you return, when the agent $name after you left the chat',
      async ({ refusal, latched }) => {
        const { postMessage, refuse } = heldSend()
        const { session } = await parkedOnApproval({
          postMessage,
          getMessages: waitingTurn('turn-1:call-1')
        })

        const sent = sendOverCard(session, 'actually, do this instead')
        await vi.waitFor(() => expect(postMessage).toHaveBeenCalledTimes(2))
        session.newChat()
        refuse(refusal())

        expect(await sent).toBe(false)
        expect(session.entries.value).toEqual([])
        await session.loadThread('th-1')
        expectCardOpen()
        expect(session.sendDismissesAsk.value).toBe(!latched)
      }
    )

    it('keeps offering Send over cards after an ordinary send is refused', async () => {
      const { session } = await parkedOnApproval({
        postMessage: refusedSend(),
        getMessages: waitingTurn('turn-1:call-1')
      })

      expect(await session.sendMessage('and make it red')).toBe(false)

      expect(session.sendDismissesAsk.value).toBe(true)
      expect(lastNotice(session)).toBe(
        'This chat still has a response running. Wait for it to finish, or stop it, then send again.'
      )
    })

    function replacementPostWithStop(
      stop: () => Promise<void>,
      ack: AgentTurnAccepted | Error = {
        thread_id: 'th-1',
        message_id: 'msg-2'
      }
    ) {
      return firstAccepted().mockImplementationOnce(async () => {
        await stop()
        if (ack instanceof Error) throw ack
        return ack
      })
    }

    const stopClickTurns = () =>
      telemetry.trackAgentStopClicked.mock.calls.map(
        ([metadata]) => metadata.turn_id
      )

    it('stops the replacement turn when Stop lands while it is posting', async () => {
      const stopDuringPost = vi.fn<() => Promise<void>>()
      const { session, rest } = await parkedOnApproval({
        postMessage: replacementPostWithStop(stopDuringPost)
      })
      stopDuringPost.mockImplementation(() => session.stopTurn('button'))

      expect(await sendOverCard(session, 'actually, do this instead')).toBe(
        true
      )

      expect(vi.mocked(rest.cancelMessage).mock.calls).toEqual([
        ['th-1', 'msg-1'],
        ['th-1', 'msg-2']
      ])
      expect(stopClickTurns()).toEqual(['msg-1'])
    })

    it('shows no failure for a Stop on a turn the agent ended by taking the send', async () => {
      const stopDuringPost = vi.fn<() => Promise<void>>()
      const { session, rest } = await parkedOnApproval({
        postMessage: replacementPostWithStop(stopDuringPost)
      })
      vi.mocked(rest.cancelMessage).mockImplementation(
        async (_threadId, turnId) => {
          if (turnId === 'msg-1')
            throw new AgentApiError('turn is no longer running', 404, {
              error: 'turn is no longer running'
            })
          return { status: 'cancelling' }
        }
      )
      stopDuringPost.mockImplementation(() => session.stopTurn('button'))

      expect(await sendOverCard(session, 'actually, do this instead')).toBe(
        true
      )
      await new Promise<void>((resolve) => setTimeout(resolve, 0))

      expect(session.notices.value).toEqual([])
      expect(stopClickTurns()).toEqual([])
    })

    it('does not count a Stop whose cancel fails', async () => {
      const stopDuringPost = vi.fn<() => Promise<void>>()
      const { session, rest } = await parkedOnApproval({
        postMessage: replacementPostWithStop(stopDuringPost)
      })
      vi.mocked(rest.cancelMessage).mockRejectedValueOnce(
        new AgentApiError('cancel failed', 500, undefined)
      )
      stopDuringPost.mockImplementation(() => session.stopTurn('button'))

      expect(await sendOverCard(session, 'actually, do this instead')).toBe(
        true
      )
      await vi.waitFor(() =>
        expect(rest.cancelMessage).toHaveBeenCalledTimes(2)
      )
      await new Promise<void>((resolve) => setTimeout(resolve, 0))

      expect(stopClickTurns()).toEqual([])
      expect(session.notices.value).toEqual([
        expect.objectContaining({ level: 'error' })
      ])
    })

    it('stops the replacement turn when Stop comes through a remounted panel', async () => {
      const stopDuringPost = vi.fn<() => Promise<void>>()
      const { session, rest } = await parkedOnApproval({
        postMessage: replacementPostWithStop(stopDuringPost)
      })
      stopDuringPost.mockImplementation(() =>
        useAgentSession({ rest, events: fakeEvents().source }).stopTurn()
      )

      await sendOverCard(session, 'actually, do this instead')

      expect(vi.mocked(rest.cancelMessage).mock.calls).toContainEqual([
        'th-1',
        'msg-2'
      ])
    })

    it('counts a Stop once for the stopped turn and does not carry it to a later turn when the replacement is refused', async () => {
      const stopDuringPost = vi.fn<() => Promise<void>>()
      const postMessage = replacementPostWithStop(
        stopDuringPost,
        new AgentApiError('bad gateway', 502, {
          error: 'failed to inspect attached workflow'
        })
      ).mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-3' })
      const { session, rest, emit } = await parkedOnApproval({
        postMessage,
        getMessages: waitingTurn('turn-1:call-1')
      })
      stopDuringPost.mockImplementation(() => session.stopTurn('button'))

      expect(await sendOverCard(session, 'actually, do this instead')).toBe(
        false
      )
      emit(done('msg-1'))
      expect(await session.sendMessage('something new')).toBe(true)

      expect(vi.mocked(rest.cancelMessage).mock.calls).toEqual([
        ['th-1', 'msg-1']
      ])
      expect(stopClickTurns()).toEqual(['msg-1'])
    })

    it('counts a Stop once for the stopped turn when the replacement is refused with a turn in progress', async () => {
      const stopDuringPost = vi.fn<() => Promise<void>>()
      const { session } = await parkedOnApproval({
        postMessage: replacementPostWithStop(stopDuringPost, turnInProgress()),
        getMessages: waitingTurn('turn-1:call-1')
      })
      stopDuringPost.mockImplementation(() => session.stopTurn('button'))

      expect(await sendOverCard(session, 'actually, do this instead')).toBe(
        false
      )
      await vi.waitFor(() => expect(stopClickTurns()).toEqual(['msg-1']))
    })

    it('counts a Stop from a remounted panel once when the replacement is refused with a turn in progress', async () => {
      const stopDuringPost = vi.fn<() => Promise<void>>()
      const { session, rest } = await parkedOnApproval({
        postMessage: replacementPostWithStop(stopDuringPost, turnInProgress()),
        getMessages: waitingTurn('turn-1:call-1')
      })
      stopDuringPost.mockImplementation(() =>
        useAgentSession({ rest, events: fakeEvents().source }).stopTurn(
          'button'
        )
      )

      expect(await sendOverCard(session, 'actually, do this instead')).toBe(
        false
      )
      await new Promise<void>((resolve) => setTimeout(resolve, 0))

      expect(vi.mocked(rest.cancelMessage).mock.calls).toEqual([
        ['th-1', 'msg-1']
      ])
      expect(stopClickTurns()).toEqual(['msg-1'])
    })

    it('does not carry a Stop from a refused send to another turn the reload attaches', async () => {
      const stopDuringPost = vi.fn<() => Promise<void>>()
      const { session, rest } = await parkedOnApproval({
        postMessage: replacementPostWithStop(
          stopDuringPost,
          new AgentApiError('a turn is already in progress', 409, {
            error: 'a turn is already in progress for this thread',
            type: 'TURN_IN_PROGRESS',
            active_message_id: 'msg-3'
          })
        ),
        getMessages: vi.fn(async (): Promise<AgentMessages> => [
          historyRow(1, 'user', 'turn-1', 'build it and run it'),
          historyRow(2, 'assistant', 'turn-1', 'Stopped.', 'msg-1'),
          historyRow(3, 'user', 'turn-3', 'from the other tab'),
          pendingApprovalRow(4, 'turn-3', 'msg-3')
        ])
      })
      stopDuringPost.mockImplementation(() => session.stopTurn('button'))

      expect(await sendOverCard(session, 'actually, do this instead')).toBe(
        false
      )

      expect(useAgentConversationStore().activeTurnId).toBe('msg-3')
      expect(vi.mocked(rest.cancelMessage).mock.calls).toEqual([
        ['th-1', 'msg-1']
      ])
    })

    // `asks.go` documents 5xx here as the retryable status and re-drives the
    // STORED selection, so resending the same answer is both what the server
    // asks for and the only recovery that cannot become a second, contradictory
    // choice.
    it('re-drives the same selection when the server asks the client to retry', async () => {
      const answerAsk = vi
        .fn<AgentRestClient['answerAsk']>()
        .mockRejectedValueOnce(
          new AgentApiError('failed to wake the turn', 500, undefined)
        )
        .mockResolvedValueOnce({ status: 'answered', selected: ['run'] })
      const events = fakeEvents()
      const session = useAgentSession({
        rest: fakeRest({ answerAsk }),
        events: events.source
      })
      session.start()
      events.status(true)
      await session.sendMessage('build it and run it')
      events.emit(runApproval('msg-1'))

      vi.useFakeTimers()
      try {
        const answered = session.answerAsk('turn-1:call-1', {
          selected: ['run']
        })
        await vi.advanceTimersByTimeAsync(PAST_ANSWER_RETRY_BACKOFF_MS)
        await answered
      } finally {
        vi.useRealTimers()
      }

      expect(answerAsk).toHaveBeenCalledTimes(2)
      expect(answerAsk.mock.calls).toEqual([
        ['th-1', 'turn-1:call-1', { selected: ['run'] }],
        ['th-1', 'turn-1:call-1', { selected: ['run'] }]
      ])
      expect(session.notices.value).toEqual([])
      expect(reportError).not.toHaveBeenCalled()
    })

    // commitAsk arms a grace timer when the turn is still attached, because
    // the resolution frame is the normal release and can be lost. Nothing else
    // would ever re-enable the card.
    it('retires a committed answer whose resolution frame never arrives', async () => {
      vi.useFakeTimers()
      try {
        const { session } = await parkedOnApproval()
        await session.answerAsk('turn-1:call-1', { selected: ['run'] })
        expect(session.answeringAskIds.value.has('turn-1:call-1')).toBe(true)
        expect(cardOnScreen()).toBe(true)

        await vi.advanceTimersByTimeAsync(PAST_ASK_RESOLUTION_GRACE_MS)

        expect(cardOnScreen()).toBe(false)
        expect(session.answeringAskIds.value.size).toBe(0)
      } finally {
        vi.useRealTimers()
      }
    })

    // The server commits the FIRST answer and takes later ones with 202 while
    // replaying the stored selection, so another tab can decide this card. The
    // frame names the winner; a dismissal on someone else's choice must not
    // read as confirmation of ours.
    it('warns when the resolution names a selection other than the one it sent', async () => {
      const { session, emit } = await parkedOnApproval()
      await session.answerAsk('turn-1:call-1', { selected: ['cancel'] })

      emit(askResolved('msg-1'))

      expect(reportError).toHaveBeenCalledWith(expect.any(Error), {
        surface: 'agent',
        errorType: 'agent_ask_answer_superseded',
        tags: {
          selection_changed: true,
          other_text_changed: false,
          selection_known: true,
          committed_selected_count: 1,
          submitted_selected_count: 1,
          ask_kind: 'run_approval'
        }
      })
      expect(session.notices.value).toHaveLength(1)
      expect(cardOnScreen()).toBe(false)
    })

    it('warns from the canonical answer receipt when another selection won', async () => {
      const answerAsk = vi
        .fn<AgentRestClient['answerAsk']>()
        .mockResolvedValue({ status: 'answered', selected: ['run'] })
      const events = fakeEvents()
      const session = useAgentSession({
        rest: fakeRest({ answerAsk }),
        events: events.source
      })
      session.start()
      events.status(true)
      await session.sendMessage('build it and run it')
      events.emit(runApproval('msg-1'))

      const answered = await session.answerAsk('turn-1:call-1', {
        selected: ['cancel']
      })

      expect(answered).toBe(false)
      expect(reportError).toHaveBeenCalledWith(expect.any(Error), {
        surface: 'agent',
        errorType: 'agent_ask_answer_superseded',
        tags: {
          ask_kind: 'run_approval',
          committed_selected_count: 1,
          other_text_changed: false,
          selection_changed: true,
          selection_known: true,
          submitted_selected_count: 1
        }
      })
      expect(reportError).not.toHaveBeenCalledWith(expect.any(Error), {
        surface: 'agent',
        errorType: 'agent_ask_answer_unconfirmed'
      })
      expect(session.notices.value).toHaveLength(1)
    })

    it('treats an empty approval receipt as status-only for object answers', async () => {
      const answerAsk = vi
        .fn<AgentRestClient['answerAsk']>()
        .mockResolvedValue({
          status: 'answered',
          selected: [],
          other_text: ''
        })
      const events = fakeEvents()
      const session = useAgentSession({
        rest: fakeRest({ answerAsk }),
        events: events.source
      })
      session.start()
      events.status(true)
      await session.sendMessage('build it and run it')
      events.emit(runApproval('msg-1'))

      const answered = await session.answerAsk('turn-1:call-1', {
        selected: ['run']
      })

      expect(answered).toBe(true)
      expect(reportError).not.toHaveBeenCalledWith(expect.any(Error), {
        surface: 'agent',
        errorType: 'agent_ask_answer_superseded'
      })
      expect(session.notices.value).toEqual([])
    })

    it('keeps the approval kind when resolution beats a status-only receipt', async () => {
      let accept: (receipt: AgentAnswerAccepted) => void = () => {}
      const answerAsk = vi.fn(
        () =>
          new Promise<AgentAnswerAccepted>((resolve) => {
            accept = resolve
          })
      )
      const events = fakeEvents()
      const session = useAgentSession({
        rest: fakeRest({ answerAsk }),
        events: events.source
      })
      session.start()
      events.status(true)
      await session.sendMessage('build it and run it')
      events.emit(runApproval('msg-1'))

      const answering = session.answerAsk('turn-1:call-1', {
        selected: ['run']
      })
      events.emit(askResolved('msg-1'))
      accept({ status: 'answered', selected: [] })

      await expect(answering).resolves.toBe(true)
      expect(approvalParts(session)).toHaveLength(0)
      expect(reportError).not.toHaveBeenCalledWith(expect.any(Error), {
        surface: 'agent',
        errorType: 'agent_ask_answer_superseded'
      })
    })

    // The resolution frame retires the card on its way through, so by the time
    // a slow request rejects there is nothing left to warn about — and telling
    // the user their answer might not have arrived, after the server has said
    // it resolved, is worse than saying nothing.
    it('stays quiet when a request rejects after the ask was already resolved', async () => {
      const onRequestFailed = vi.fn()
      let reject: ((reason: unknown) => void) | undefined
      const answerAsk = vi.fn(
        () =>
          new Promise<AgentAnswerAccepted>((_resolve, rejectAnswer) => {
            reject = rejectAnswer
          })
      )
      const { source, emit, status } = fakeEvents()
      const session = useAgentSession({
        rest: fakeRest({ answerAsk }),
        events: source
      })
      session.start()
      status(true)
      await session.sendMessage('build it and run it')
      emit(runApproval('msg-1'))
      const answered = session.answerAsk(
        'turn-1:call-1',
        { selected: ['run'] },
        onRequestFailed
      )

      emit(askResolved('msg-1'))
      expect(cardOnScreen()).toBe(false)

      // 400: neither terminal nor retryable, so it reaches the generic catch
      // immediately rather than being re-driven.
      reject?.(new AgentApiError('bad request', 400, undefined))

      expect(await answered).toBe(false)
      expect(reportError).not.toHaveBeenCalled()
      expect(onRequestFailed).not.toHaveBeenCalled()
      expect(session.answeringAskIds.value.has('turn-1:call-1')).toBe(false)
      expect(
        useAgentConversationStore().submittedAskAnswer('turn-1:call-1')
      ).toBeUndefined()
      expect(session.notices.value).toEqual([])
    })

    it('delivers a late failure notice through the successor session', async () => {
      let reject: ((reason: unknown) => void) | undefined
      const answerAsk = vi.fn(
        () =>
          new Promise<AgentAnswerAccepted>((_resolve, rejectAnswer) => {
            reject = rejectAnswer
          })
      )
      const firstEvents = fakeEvents()
      const first = useAgentSession({
        rest: fakeRest({ answerAsk }),
        events: firstEvents.source
      })
      first.start()
      firstEvents.status(true)
      await first.sendMessage('build it and run it')
      firstEvents.emit(runApproval('msg-1'))
      const answering = first.answerAsk('turn-1:call-1', {
        selected: ['run']
      })

      const second = useAgentSession({
        rest: fakeRest(),
        events: fakeEvents().source
      })
      second.start({ restore: false })
      reject?.(new AgentApiError('bad request', 400, undefined))

      await expect(answering).resolves.toBe(false)
      expect(first.notices.value).toEqual([])
      expect(second.notices.value).toEqual([
        { level: 'error', text: enMessages.agent.runApproval.answerUncertain }
      ])
    })

    it('stays quiet when the resolution confirms the selection it sent', async () => {
      const { session, emit } = await parkedOnApproval()
      await session.answerAsk('turn-1:call-1', { selected: ['run'] })

      emit(askResolved('msg-1'))

      expect(reportError).not.toHaveBeenCalled()
      expect(session.notices.value).toEqual([])
      expect(cardOnScreen()).toBe(false)
    })

    it('does not re-drive an answer the server has already refused', async () => {
      const onRequestFailed = vi.fn()
      const answerAsk = vi
        .fn<AgentRestClient['answerAsk']>()
        .mockRejectedValue(
          new AgentApiError('ask already resolved', 409, undefined)
        )
      const events = fakeEvents()
      const session = useAgentSession({
        rest: fakeRest({ answerAsk }),
        events: events.source
      })
      session.start()
      events.status(true)
      await session.sendMessage('build it and run it')
      events.emit(runApproval('msg-1'))

      await session.answerAsk(
        'turn-1:call-1',
        { selected: ['run'] },
        onRequestFailed
      )

      expect(answerAsk).toHaveBeenCalledTimes(1)
      expect(onRequestFailed).not.toHaveBeenCalled()
      expect(cardOnScreen()).toBe(false)
    })

    // The card lives in the conversation store, which outlives the panel, so
    // the record of having answered it has to as well. A remount that forgot
    // would render the surviving card enabled and take a second answer the
    // server would discard.
    it('keeps a committed answer locked across a panel remount', async () => {
      const { session } = await parkedOnApproval()
      await session.answerAsk('turn-1:call-1', { selected: ['run'] })
      expect(session.answeringAskIds.value.has('turn-1:call-1')).toBe(true)
      expect(cardOnScreen()).toBe(true)

      const remounted = useAgentSession({
        rest: fakeRest(),
        events: fakeEvents().source
      })

      expect(remounted.answeringAskIds.value.has('turn-1:call-1')).toBe(true)
    })

    it('reports a click it has no thread to send on instead of swallowing it', async () => {
      const rest = fakeRest()
      const { source } = fakeEvents()
      const session = useAgentSession({ rest, events: source })
      session.start()

      await session.answerAsk('turn-1:call-1', { selected: ['run'] })

      expect(rest.answerAsk).not.toHaveBeenCalled()
      expect(reportError).toHaveBeenCalledWith(expect.any(Error), {
        surface: 'agent',
        errorType: 'agent_ask_answer_unroutable'
      })
      expect(session.notices.value).toHaveLength(1)
    })
  })

  it('renders no_funds as the paywall reply while keeping the rejected prompt', async () => {
    const postMessage = vi
      .fn<
        (threadId: string, req: PostMessageInput) => Promise<AgentTurnAccepted>
      >()
      .mockRejectedValue(
        admissionError(
          'no_funds',
          "You're out of credits. Add credits to keep running the agent."
        )
      )
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source
    })
    session.start()

    expect(await session.sendMessage('make a cat')).toBe(false)
    expect(session.entries.value).toMatchObject([
      {
        role: 'user',
        text: 'make a cat',
        pending: {
          status: 'failed',
          failure: {
            kind: 'paywall',
            message:
              "You're out of credits. Add credits to keep running the agent."
          }
        }
      }
    ])
    expect(session.threadId.value).toBeNull()
    expect(session.isStreaming.value).toBe(false)
  })

  it.for(['paywall', 'request'] as const)(
    'preserves both failed prompts and distinct %s reasons across a panel remount',
    async (failureKind) => {
      const error =
        failureKind === 'paywall'
          ? admissionError('no_funds', 'Out of credits')
          : new AgentApiError('Request failed', 500, undefined)
      const rest = fakeRest({
        postMessage: vi
          .fn<AgentRestClient['postMessage']>()
          .mockRejectedValue(error)
      })
      const first = useAgentSession({ rest, events: fakeEvents().source })
      first.start()
      expect(await first.sendMessage('first prompt')).toBe(false)
      const firstId = first.entries.value[0].id
      first.stop()
      await Promise.resolve()

      const second = useAgentSession({ rest, events: fakeEvents().source })
      second.start()
      expect(await second.sendMessage('second prompt')).toBe(false)

      expect(second.entries.value).toMatchObject([
        {
          role: 'user',
          text: 'first prompt',
          pending: { status: 'failed', failure: { kind: failureKind } }
        },
        {
          role: 'user',
          text: 'second prompt',
          pending: { status: 'failed', failure: { kind: failureKind } }
        }
      ])
      expect(second.entries.value[1].id).not.toBe(firstId)
      second.stop()
      await Promise.resolve()
    }
  )

  it('clears an ordinary failed copy when the panel reloaded the message before its send failed', async () => {
    let lose = () => {}
    const rest = fakeRest({
      postMessage: vi
        .fn<AgentRestClient['postMessage']>()
        .mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-1' })
        .mockImplementationOnce(
          () =>
            new Promise((_, reject) => {
              lose = () => reject(new TypeError('Failed to fetch'))
            })
        ),
      getMessages: vi.fn(async (): Promise<AgentMessages> => [
        historyRow(1, 'user', 'turn-1', 'first'),
        historyRow(2, 'assistant', 'turn-1', 'one', 'msg-1'),
        historyRow(3, 'user', 'turn-2', 'second'),
        historyRow(4, 'assistant', 'turn-2', 'two', 'msg-2')
      ])
    })
    const { source, emit } = fakeEvents()
    const first = useAgentSession({ rest, events: source })
    first.start()
    await first.sendMessage('first')
    emit(done('msg-1'))
    const sending = first.sendMessage('second')
    await vi.waitFor(() => expect(rest.postMessage).toHaveBeenCalledTimes(2))
    first.stop()
    await Promise.resolve()
    const second = useAgentSession({ rest, events: fakeEvents().source })
    second.start()
    await vi.waitFor(() => expect(second.isHydrating.value).toBe(false))
    await vi.waitFor(() =>
      expect(useAgentConversationStore().messages).toHaveLength(2)
    )
    lose()
    expect(await sending).toBe(false)

    await second.loadThread('th-1')

    expect(
      second.entries.value.flatMap((entry) =>
        entry.role === 'user' ? [[entry.text, entry.pending]] : []
      )
    ).toEqual([
      ['first', undefined],
      ['second', undefined]
    ])
  })

  it.for(['succeeds', 'fails'] as const)(
    'keeps a message that failed while its chat was loading, though the chat shown before has the same text (the load %s)',
    async (load) => {
      let lose = () => {}
      let finishLoad = () => {}
      const chat = (threadId: string, text: string): AgentMessages => [
        historyRow(1, 'user', `turn-${threadId}`, text, undefined, threadId),
        historyRow(
          2,
          'assistant',
          `turn-${threadId}`,
          'Done.',
          `msg-${threadId}`,
          threadId
        )
      ]
      const rest = fakeRest({
        postMessage: vi.fn<AgentRestClient['postMessage']>(
          () =>
            new Promise((_, reject) => {
              lose = () => reject(new TypeError('Failed to fetch'))
            })
        ),
        getMessages: vi.fn(async (threadId: string) =>
          threadId === 'th-a'
            ? chat('th-a', 'try again')
            : chat('th-b', 'first')
        )
      })
      const { source, status } = fakeEvents()
      const session = useAgentSession({ rest, events: source })
      session.start()
      status(true)
      await session.loadThread('th-b')
      const sending = session.sendMessage('try again')
      await vi.waitFor(() => expect(rest.postMessage).toHaveBeenCalledOnce())
      await session.loadThread('th-a')
      vi.mocked(rest.getMessages).mockImplementation(
        () =>
          new Promise((resolve, reject) => {
            finishLoad = () =>
              load === 'succeeds'
                ? resolve(chat('th-b', 'first'))
                : reject(new TypeError('Failed to fetch'))
          })
      )
      status(false)
      status(true)
      const reads = vi.mocked(rest.getMessages).mock.calls.length
      const loading = session.loadThread('th-b')
      await vi.waitFor(() =>
        expect(vi.mocked(rest.getMessages).mock.calls.length).toBeGreaterThan(
          reads
        )
      )
      expect(useAgentConversationStore().threadId).toBe('th-b')

      lose()
      expect(await sending).toBe(false)
      finishLoad()
      await loading

      expect(
        session.entries.value.filter(
          (entry) =>
            entry.role === 'user' &&
            entry.text === 'try again' &&
            entry.pending?.status === 'failed'
        )
      ).toHaveLength(1)
    }
  )

  it('records manual_block as an admission failure rather than a paywall', async () => {
    const message =
      'This workspace is blocked. Contact support to restore access.'
    const postMessage = vi
      .fn<
        (threadId: string, req: PostMessageInput) => Promise<AgentTurnAccepted>
      >()
      .mockRejectedValue(admissionError('manual_block', message))
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source
    })
    session.start()

    expect(await session.sendMessage('make a cat')).toBe(false)
    expect(session.entries.value.at(-1)).toMatchObject({
      role: 'user',
      text: 'make a cat',
      pending: {
        status: 'failed',
        failure: { kind: 'admission', message }
      }
    })
  })

  it('does not retry a funds_unavailable denial even when a draft is attached', async () => {
    const message = 'Billing status is temporarily unavailable; please retry.'
    const postMessage = vi
      .fn<
        (threadId: string, req: PostMessageInput) => Promise<AgentTurnAccepted>
      >()
      .mockRejectedValue(admissionError('funds_unavailable', message))
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source,
      workflow: {
        current: () => undefined,
        adopted: () => {},
        draft: () => ({ content: { nodes: [] } })
      }
    })
    session.start()

    expect(await session.sendMessage('make a cat')).toBe(false)
    expect(postMessage).toHaveBeenCalledOnce()
    expect(session.entries.value.at(-1)).toMatchObject({
      role: 'user',
      text: 'make a cat',
      pending: {
        status: 'failed',
        failure: { kind: 'admission', message }
      }
    })
  })

  it.for([
    { reason: 'no_funds' as const, status: 500 },
    { reason: 'funds_unavailable' as const, status: 402 }
  ])(
    'rejects a mismatched admission status for $reason',
    async ({ reason, status }) => {
      const valid = admissionError(reason, 'Server denial')
      const session = useAgentSession({
        rest: fakeRest({
          postMessage: vi
            .fn()
            .mockRejectedValue(
              new AgentApiError(valid.message, status, valid.body)
            )
        }),
        events: fakeEvents().source
      })
      session.start()
      expect(await session.sendMessage('try again')).toBe(false)
      expect(session.entries.value.at(-1)).toMatchObject({
        role: 'user',
        text: 'try again',
        pending: {
          status: 'failed',
          failure: {
            kind: 'request',
            message: 'Message failed to send: Server denial'
          }
        }
      })
    }
  )

  it('carries retryAfterSeconds through on a funds_unavailable denial so the UI can honour Retry-After', async () => {
    const message = 'Billing status is temporarily unavailable; please retry.'
    const postMessage = vi
      .fn<
        (threadId: string, req: PostMessageInput) => Promise<AgentTurnAccepted>
      >()
      .mockRejectedValue(admissionError('funds_unavailable', message, 30))
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source
    })
    session.start()

    expect(await session.sendMessage('make a cat')).toBe(false)
    expect(session.entries.value.at(-1)).toMatchObject({
      role: 'user',
      text: 'make a cat',
      pending: {
        status: 'failed',
        failure: {
          kind: 'retry_after',
          message,
          retryAfterSeconds: 30
        }
      }
    })
  })

  it('never attaches retryAfterSeconds to a manual_block denial, even if the transport carried one', async () => {
    const message =
      'This workspace is blocked. Contact support to restore access.'
    const postMessage = vi
      .fn<
        (threadId: string, req: PostMessageInput) => Promise<AgentTurnAccepted>
      >()
      // A 402 has no standard Retry-After semantics; assert the reason gate,
      // not merely the header's absence, in case a proxy ever forwards one.
      .mockRejectedValue(admissionError('manual_block', message, 30))
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source
    })
    session.start()

    expect(await session.sendMessage('make a cat')).toBe(false)
    const entry = session.entries.value.at(-1)
    expect(entry).toMatchObject({
      role: 'user',
      pending: {
        status: 'failed',
        failure: { kind: 'admission', message }
      }
    })
    assert(entry?.role === 'user')
    expect(entry.pending?.failure?.retryAfterSeconds).toBeUndefined()
  })

  it('does not infer no_funds from a 402 without an admission reason', async () => {
    const postMessage = vi
      .fn<
        (threadId: string, req: PostMessageInput) => Promise<AgentTurnAccepted>
      >()
      .mockRejectedValue(
        new AgentApiError('payment required', 402, {
          error: { message: 'payment required', type: 'PAYMENT_REQUIRED' }
        })
      )
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source
    })
    session.start()

    await session.sendMessage('make a cat')
    expect(session.entries.value.at(-1)).toMatchObject({
      role: 'user',
      pending: {
        status: 'failed',
        failure: {
          kind: 'request',
          message: 'Message failed to send: payment required'
        }
      }
    })
  })

  it('(d2) a 404 on Stop with no send in flight is not counted and shows the failure', async () => {
    const cancelMessage = vi
      .fn<
        (threadId: string, messageId: string) => Promise<AgentCancelAccepted>
      >()
      .mockRejectedValue(new AgentApiError('not found', 404, undefined))
    const { source, emit } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ cancelMessage }),
      events: source
    })
    session.start()
    await session.sendMessage('go')
    emit(delta('msg-1', 'working'))

    await session.stopTurn('button')

    expect(cancelMessage).toHaveBeenCalledWith('th-1', 'msg-1')
    expect(telemetry.trackAgentStopClicked).not.toHaveBeenCalled()
    expect(session.notices.value).toEqual([
      expect.objectContaining({ level: 'error' })
    ])
  })

  it('(d) stopTurn cancels the active turn; a 409 is swallowed and the socket settles it', async () => {
    const postMessage = vi
      .fn<
        (threadId: string, req: PostMessageInput) => Promise<AgentTurnAccepted>
      >()
      .mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-1' })
      .mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-2' })
    const cancelMessage = vi
      .fn<
        (threadId: string, messageId: string) => Promise<AgentCancelAccepted>
      >()
      .mockRejectedValue(new AgentApiError('already done', 409, undefined))
    const rest = fakeRest({ cancelMessage, postMessage })
    const { source, emit } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()

    await session.sendMessage('go')
    emit(delta('msg-1', 'working'))
    expect(session.isStreaming.value).toBe(true)
    expect(session.editableTurnId.value).toBeNull()

    await session.stopTurn('button')
    expect(cancelMessage).toHaveBeenCalledWith('th-1', 'msg-1')
    expect(session.notices.value).toHaveLength(0)
    expect(session.isStreaming.value).toBe(true)
    expect(session.editableTurnId.value).toBeNull()
    expect(telemetry.trackAgentStopClicked).not.toHaveBeenCalled()

    emit(delta('msg-1', ' Stopped at your request.'))
    expect(session.isStreaming.value).toBe(true)
    expect(session.editableTurnId.value).toBeNull()

    emit(done('msg-1'))
    expect(session.isStreaming.value).toBe(false)
    expect(session.editableTurnId.value).toBe('msg-1')

    await session.sendMessage('go revised')
    expect(session.editableTurnId.value).toBeNull()
    expect(
      session.entries.value
        .filter((entry) => entry.role === 'user')
        .map((entry) => entry.text)
    ).toEqual(['go', 'go revised'])

    session.newChat()
    expect(session.editableTurnId.value).toBeNull()
  })

  it('tracks one committed stop with its method, turn, and elapsed time', async () => {
    let currentTime = 1_000
    const now = vi.spyOn(Date, 'now').mockImplementation(() => currentTime)
    const cancelMessage = vi.fn(async (): Promise<AgentCancelAccepted> => ({
      status: 'cancelling'
    }))
    const { source } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ cancelMessage }),
      events: source
    })
    session.start()

    await session.sendMessage('go')
    currentTime = 1_450
    await session.stopTurn('escape')

    expect(telemetry.trackAgentStopClicked).toHaveBeenCalledExactlyOnceWith({
      method: 'escape',
      turn_id: 'msg-1',
      turn_elapsed_ms: 450
    })
    now.mockRestore()
  })

  // PM-1776's other end. Reading `streaming` as live restores a row whose
  // worker died too, and the server only reclaims those on a boot at least
  // `staleStreamingCutoff` later -- so the row outlives its process by a long
  // way. 404 is how the server says the row is an orphan rather than that the
  // stop landed; ignoring it leaves the indicator up and Stop offered for a
  // turn no frame will ever settle, which no reopen or refresh escapes.
  it('settles a restored turn the server reports as no longer running', async () => {
    const cancelMessage = vi
      .fn()
      .mockRejectedValue(
        new AgentApiError('turn is no longer running', 404, undefined)
      )
    const rest = fakeRest({
      cancelMessage,
      getMessages: vi.fn(async (): Promise<AgentMessages> => [
        historyRow(1, 'user', 'turn-1', 'go'),
        {
          ...historyRow(2, 'assistant', 'turn-1', '', 'msg-1'),
          content: {},
          status: 'streaming'
        }
      ])
    })
    const conversation = useAgentConversationStore()

    const minimized = useAgentSession({ rest, events: fakeEvents().source })
    minimized.start()
    await minimized.sendMessage('go')
    minimized.stop()
    await Promise.resolve()

    const reopened = useAgentSession({ rest, events: fakeEvents().source })
    reopened.start()
    await vi.waitFor(() => expect(reopened.isStreaming.value).toBe(true))

    await reopened.stopTurn('button')

    expect(cancelMessage).toHaveBeenCalledWith('th-1', 'msg-1')
    expect(reopened.isStreaming.value).toBe(false)
    expect(conversation.activeTurnId).toBeNull()
  })

  // The launch window: `Launch` commits the `streaming` row and then starts
  // the run from a goroutine, so a Stop that beats it there names a workflow
  // that does not exist yet and is answered exactly like one that finished.
  // A turn this client started has its own stream and must survive that --
  // abandoning it hands the user a thread the server goes on to run and then
  // answers with 409, which is the state this change exists to remove.
  it('keeps a turn it started when a stop reports the run missing', async () => {
    const cancelMessage = vi
      .fn()
      .mockRejectedValue(
        new AgentApiError('turn is no longer running', 404, undefined)
      )
    const conversation = useAgentConversationStore()
    const { source, emit } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ cancelMessage }),
      events: source
    })
    session.start()
    await session.sendMessage('go')
    emit(delta('msg-1', 'working'))

    await session.stopTurn('button')

    expect(cancelMessage).toHaveBeenCalledWith('th-1', 'msg-1')
    expect(session.isStreaming.value).toBe(true)
    expect(conversation.activeTurnId).toBe('msg-1')
  })

  // The done-before-open ordering, which (b4b) cannot reach because it emits
  // through a listener already installed. Here the turn ends while this
  // session's socket is still attaching, so the frame reaches nobody and is
  // never replayed -- yet the GET, taken at an earlier instant, still reports
  // `streaming`. Nothing will settle the turn it restores, so the 409 that
  // Stop earns against the now-terminal row has to be the thing that does.
  it('settles a snapshot-restored turn whose completion was never delivered', async () => {
    const cancelMessage = vi
      .fn()
      .mockRejectedValue(
        new AgentApiError('turn is not running', 409, undefined)
      )
    const rest = fakeRest({
      cancelMessage,
      getMessages: vi.fn(async (): Promise<AgentMessages> => [
        historyRow(1, 'user', 'turn-1', 'go'),
        {
          ...historyRow(2, 'assistant', 'turn-1', '', 'msg-1'),
          content: {},
          status: 'streaming'
        }
      ])
    })
    const conversation = useAgentConversationStore()

    const minimized = useAgentSession({ rest, events: fakeEvents().source })
    minimized.start()
    await minimized.sendMessage('go')
    minimized.stop()
    await Promise.resolve()

    const reopened = useAgentSession({ rest, events: fakeEvents().source })
    reopened.start()
    await vi.waitFor(() => expect(reopened.isStreaming.value).toBe(true))

    await reopened.stopTurn('button')

    expect(reopened.isStreaming.value).toBe(false)
    expect(conversation.activeTurnId).toBeNull()
    expect(reopened.notices.value).toHaveLength(0)
  })

  // A snapshot only says how the turn was restored, not that it stayed
  // stream-less. One frame delivered to it proves this session has a stream
  // after all, and from then on a stop failure has to leave it alone -- the
  // stop is awaited while frames keep arriving, so the frame really can land
  // first. Both statuses, because both retire a snapshot turn.
  it.for([404, 409] as const)(
    'keeps a restored turn a live frame reached when a stop fails with %i',
    async (status) => {
      const cancelMessage = vi
        .fn()
        .mockRejectedValue(new AgentApiError('no turn', status, undefined))
      const rest = fakeRest({
        cancelMessage,
        getMessages: vi.fn(async (): Promise<AgentMessages> => [
          historyRow(1, 'user', 'turn-1', 'go'),
          {
            ...historyRow(2, 'assistant', 'turn-1', '', 'msg-1'),
            content: {},
            status: 'streaming'
          }
        ])
      })
      const conversation = useAgentConversationStore()

      const minimized = useAgentSession({ rest, events: fakeEvents().source })
      minimized.start()
      await minimized.sendMessage('go')
      minimized.stop()
      await Promise.resolve()

      const { source, emit } = fakeEvents()
      const reopened = useAgentSession({ rest, events: source })
      reopened.start()
      await vi.waitFor(() => expect(reopened.isStreaming.value).toBe(true))

      const stopping = reopened.stopTurn('button')
      emit(delta('msg-1', 'still here'))
      await stopping

      expect(conversation.activeTurnId).toBe('msg-1')
      expect(reopened.isStreaming.value).toBe(true)
    }
  )

  it.for([404, 409] as const)(
    'keeps a snapshot-restored background turn after live delivery when Stop fails with %i',
    async (status) => {
      const streamingHistory: AgentMessages = [
        historyRow(1, 'user', 'turn-1', 'go'),
        {
          ...historyRow(2, 'assistant', 'turn-1', '', 'msg-1'),
          content: {},
          status: 'streaming'
        }
      ]
      const getMessages = vi.fn(
        async (threadId: string): Promise<AgentMessages> =>
          threadId === 'th-1' ? streamingHistory : []
      )
      const cancelMessage = vi
        .fn()
        .mockRejectedValue(new AgentApiError('no turn', status, undefined))
      const rest = fakeRest({ getMessages, cancelMessage })
      const conversation = useAgentConversationStore()

      const minimized = useAgentSession({ rest, events: fakeEvents().source })
      minimized.start()
      await minimized.sendMessage('go')
      minimized.stop()
      await Promise.resolve()

      const { source, emit } = fakeEvents()
      const reopened = useAgentSession({ rest, events: source })
      reopened.start()
      await vi.waitFor(() => expect(conversation.activeTurnId).toBe('msg-1'))

      await reopened.loadThread('th-2')
      emit(delta('msg-1', 'still live'))
      await reopened.loadThread('th-1')
      expect(conversation.activeTurnId).toBe('msg-1')

      await reopened.stopTurn('button')

      expect(conversation.activeTurnId).toBe('msg-1')
      expect(reopened.isStreaming.value).toBe(true)
    }
  )

  // The rejection can outlive the turn it was issued for: the stop is awaited
  // while frames keep arriving, so by the time a 404 lands the user may have
  // sent again. Settling whatever is active then would abandon a turn that is
  // genuinely running -- the very state this change exists to prevent.
  it.for([
    [
      'not running',
      new AgentApiError('turn is no longer running', 404, undefined)
    ],
    [
      'already finished',
      new AgentApiError('turn is not running', 409, undefined)
    ],
    ['server error', new AgentApiError('boom', 500, undefined)],
    ['network failure', new Error('network down')]
  ] as const)(
    'leaves a newer turn alone when a stale stop reports %s',
    async ([, rejection]) => {
      let rejectCancel: ((error: unknown) => void) | undefined
      const cancelMessage = vi.fn(
        () =>
          new Promise<AgentCancelAccepted>((_resolve, reject) => {
            rejectCancel = reject
          })
      )
      const postMessage = vi
        .fn<
          (
            threadId: string,
            req: PostMessageInput
          ) => Promise<AgentTurnAccepted>
        >()
        .mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-1' })
        .mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-2' })
      const conversation = useAgentConversationStore()
      const { source, emit } = fakeEvents()
      const session = useAgentSession({
        rest: fakeRest({ cancelMessage, postMessage }),
        events: source
      })
      session.start()

      await session.sendMessage('go')
      const stopping = session.stopTurn('button')
      emit(done('msg-1'))

      await session.sendMessage('go again')
      emit(delta('msg-2', 'working'))
      expect(conversation.activeTurnId).toBe('msg-2')

      assert(rejectCancel !== undefined)
      rejectCancel(rejection)
      await stopping

      expect(conversation.activeTurnId).toBe('msg-2')
      expect(session.isStreaming.value).toBe(true)
      expect(session.notices.value).toEqual([])
      expect(reportError).not.toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ errorType: 'agent_cancel_turn_failed' })
      )
    }
  )

  // The reconciliation GET outlives the turn that asked for it: the restored
  // turn settles and the user sends again while it is in flight, so the
  // snapshot it returns describes a turn nobody is showing. Applied anyway it
  // overwrites the newer transport, and the abort that follows takes the live
  // turn down with it.
  it('discards a reconciliation snapshot a newer turn has outrun', async () => {
    const streamingHistory: AgentMessages = [
      historyRow(1, 'user', 'turn-1', 'go'),
      {
        ...historyRow(2, 'assistant', 'turn-1', '', 'msg-1'),
        content: {},
        status: 'streaming'
      }
    ]
    let deliverReconcile: ((history: AgentMessages) => void) | undefined
    const getMessages = vi
      .fn<(threadId: string) => Promise<AgentMessages>>()
      .mockResolvedValueOnce(streamingHistory)
      .mockImplementationOnce(
        () =>
          new Promise<AgentMessages>((resolve) => {
            deliverReconcile = resolve
          })
      )
    const postMessage = vi
      .fn<
        (threadId: string, req: PostMessageInput) => Promise<AgentTurnAccepted>
      >()
      .mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-1' })
      .mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-2' })
    const cancelMessage = vi
      .fn()
      .mockRejectedValue(
        new AgentApiError('turn is no longer running', 404, undefined)
      )
    const rest = fakeRest({ getMessages, postMessage, cancelMessage })
    const conversation = useAgentConversationStore()

    const minimized = useAgentSession({ rest, events: fakeEvents().source })
    minimized.start()
    await minimized.sendMessage('go')
    minimized.stop()
    await Promise.resolve()

    const { source, emit } = fakeEvents()
    const reopened = useAgentSession({ rest, events: source })
    reopened.start()
    await vi.waitFor(() => expect(conversation.activeTurnId).toBe('msg-1'))

    const stopping = reopened.stopTurn('button')
    await vi.waitFor(() => assert(deliverReconcile !== undefined))

    emit(done('msg-1'))
    await reopened.sendMessage('go again')
    emit(delta('msg-2', 'working'))
    expect(conversation.activeTurnId).toBe('msg-2')

    assert(deliverReconcile !== undefined)
    deliverReconcile(streamingHistory)
    await stopping

    expect(conversation.activeTurnId).toBe('msg-2')
    expect(reopened.isStreaming.value).toBe(true)
  })

  it('retires a restored turn when reconciliation times out', async () => {
    vi.useFakeTimers()
    try {
      const streamingHistory: AgentMessages = [
        historyRow(1, 'user', 'turn-1', 'go'),
        {
          ...historyRow(2, 'assistant', 'turn-1', '', 'msg-1'),
          content: {},
          status: 'streaming'
        }
      ]
      let deliverReconcile: ((history: AgentMessages) => void) | undefined
      const getMessages = vi
        .fn<(threadId: string) => Promise<AgentMessages>>()
        .mockResolvedValueOnce(streamingHistory)
        .mockImplementationOnce(
          () =>
            new Promise<AgentMessages>((resolve) => {
              deliverReconcile = resolve
            })
        )
      const rest = fakeRest({
        getMessages,
        cancelMessage: vi
          .fn()
          .mockRejectedValue(
            new AgentApiError('turn is no longer running', 404, undefined)
          )
      })
      const conversation = useAgentConversationStore()

      const minimized = useAgentSession({
        rest,
        events: fakeEvents().source
      })
      minimized.start()
      await minimized.sendMessage('go')
      minimized.stop()
      await Promise.resolve()

      const reopened = useAgentSession({
        rest,
        events: fakeEvents().source
      })
      reopened.start()
      await vi.waitFor(() => expect(conversation.activeTurnId).toBe('msg-1'))

      const stopping = reopened.stopTurn('button')
      await vi.waitFor(() => assert(deliverReconcile !== undefined))
      await vi.advanceTimersByTimeAsync(5_000)
      await stopping

      expect(conversation.activeTurnId).toBeNull()
      expect(reopened.isStreaming.value).toBe(false)

      assert(deliverReconcile !== undefined)
      deliverReconcile(streamingHistory)
      await Promise.resolve()

      expect(conversation.activeTurnId).toBeNull()
      expect(reopened.isStreaming.value).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('tracks a stop when completion arrives before cancellation responds', async () => {
    let currentTime = 2_000
    const now = vi.spyOn(Date, 'now').mockImplementation(() => currentTime)
    let resolveCancellation!: (accepted: AgentCancelAccepted) => void
    const cancelMessage = vi.fn(
      () =>
        new Promise<AgentCancelAccepted>((resolve) => {
          resolveCancellation = resolve
        })
    )
    const { source, emit } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ cancelMessage }),
      events: source
    })
    session.start()
    await session.sendMessage('go')

    currentTime = 2_300
    const stopping = session.stopTurn('button')
    emit(done('msg-1'))
    currentTime = 2_900
    resolveCancellation({ status: 'cancelling' })
    await stopping

    expect(telemetry.trackAgentStopClicked).toHaveBeenCalledExactlyOnceWith({
      method: 'button',
      turn_id: 'msg-1',
      turn_elapsed_ms: 300
    })
    now.mockRestore()
  })

  it.for(['button', 'escape'] as const)(
    'tracks a %s stop after restoring a pending approval without a start time',
    async (method) => {
      const history: AgentMessages = [
        historyRow(1, 'user', 'restored-turn', 'Run it'),
        pendingApprovalRow(
          2,
          'restored-turn',
          'restored-approval',
          'restored-turn:call-1'
        )
      ]
      const rest = fakeRest({ getMessages: vi.fn(async () => history) })
      const session = useAgentSession({ rest, events: fakeEvents().source })
      session.start()

      await session.loadThread('th-1')
      expect(session.isStreaming.value).toBe(true)
      await session.stopTurn(method)

      expect(rest.cancelMessage).toHaveBeenCalledExactlyOnceWith(
        'th-1',
        'restored-approval'
      )
      expect(telemetry.trackAgentStopClicked).toHaveBeenCalledExactlyOnceWith({
        method,
        turn_id: 'restored-turn',
        turn_elapsed_ms: null
      })
    }
  )

  it('tracks one stop while cancellation is already in flight', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(3_000)
    let resolveCancellation!: (accepted: AgentCancelAccepted) => void
    const cancelMessage = vi.fn(
      () =>
        new Promise<AgentCancelAccepted>((resolve) => {
          resolveCancellation = resolve
        })
    )
    const session = useAgentSession({
      rest: fakeRest({ cancelMessage }),
      events: fakeEvents().source
    })
    session.start()
    await session.sendMessage('go')

    const firstStop = session.stopTurn('button')
    await session.stopTurn('escape')
    resolveCancellation({ status: 'cancelling' })
    await firstStop

    expect(cancelMessage).toHaveBeenCalledExactlyOnceWith('th-1', 'msg-1')
    expect(telemetry.trackAgentStopClicked).toHaveBeenCalledExactlyOnceWith({
      method: 'button',
      turn_id: 'msg-1',
      turn_elapsed_ms: 0
    })
    now.mockRestore()
  })

  it('(d1) a normally completed turn is not editable', async () => {
    const { source, emit } = fakeEvents()
    const session = useAgentSession({ rest: fakeRest(), events: source })
    session.start()

    await session.sendMessage('go')
    emit(done('msg-1'))

    expect(session.isStreaming.value).toBe(false)
    expect(session.editableTurnId.value).toBeNull()
  })

  it('(d2) stopTurn rejecting with a network TypeError surfaces a notice, not an unhandled rejection', async () => {
    const cancelMessage = vi
      .fn<
        (threadId: string, messageId: string) => Promise<AgentCancelAccepted>
      >()
      .mockRejectedValue(new TypeError('fetch failed'))
    const rest = fakeRest({ cancelMessage })
    const { source, emit } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()

    await session.sendMessage('go')
    emit(delta('msg-1', 'working'))

    await session.stopTurn()

    expect(cancelMessage).toHaveBeenCalledWith('th-1', 'msg-1')
    expect(session.notices.value).toEqual([
      { level: 'error', text: 'fetch failed' }
    ])
    expect(session.editableTurnId.value).toBeNull()
  })

  it.for([
    { method: undefined, expectedStops: [] },
    {
      method: 'button' as const,
      expectedStops: [
        { method: 'button', turn_id: 'msg-1', turn_elapsed_ms: 0 }
      ]
    },
    {
      method: 'escape' as const,
      expectedStops: [
        { method: 'escape', turn_id: 'msg-1', turn_elapsed_ms: 0 }
      ]
    }
  ])(
    '(d3) preserves a $method stop before the POST acknowledgement',
    async ({ method, expectedStops }) => {
      vi.spyOn(Date, 'now').mockReturnValue(1_000)
      let resolvePost: ((ack: AgentTurnAccepted) => void) | undefined
      const postMessage = vi.fn(
        () =>
          new Promise<AgentTurnAccepted>((resolve) => {
            resolvePost = resolve
          })
      )
      const cancelMessage = vi.fn<
        (threadId: string, messageId: string) => Promise<AgentCancelAccepted>
      >(async () => ({ status: 'cancelling' }))
      const rest = fakeRest({ postMessage, cancelMessage })
      const session = useAgentSession({ rest, events: fakeEvents().source })
      session.start()

      const sending = session.sendMessage('go')
      await session.stopTurn(method)
      expect(cancelMessage).not.toHaveBeenCalled()

      resolvePost?.({ thread_id: 'th-1', message_id: 'msg-1' })
      await sending

      expect(cancelMessage).toHaveBeenCalledTimes(1)
      expect(cancelMessage).toHaveBeenCalledWith('th-1', 'msg-1')
      expect(
        telemetry.trackAgentStopClicked.mock.calls.map(([metadata]) => metadata)
      ).toEqual(expectedStops)
    }
  )

  it('applies a pending stop to an active turn adopted after a refused send', async () => {
    let rejectPost: ((error: unknown) => void) | undefined
    const postMessage = vi
      .fn<
        (threadId: string, req: PostMessageInput) => Promise<AgentTurnAccepted>
      >()
      .mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-1' })
      .mockImplementationOnce(
        () =>
          new Promise<AgentTurnAccepted>((_resolve, reject) => {
            rejectPost = reject
          })
      )
    const cancelMessage = vi.fn(async (): Promise<AgentCancelAccepted> => ({
      status: 'cancelling'
    }))
    const rest = fakeRest({
      postMessage,
      cancelMessage,
      getMessages: vi.fn(async (): Promise<AgentMessages> => [
        historyRow(1, 'user', 'turn-2', 'other client'),
        {
          ...historyRow(2, 'assistant', 'turn-2', '', 'msg-2'),
          content: {},
          status: 'streaming'
        }
      ])
    })
    const { source, emit } = fakeEvents()
    const session = useAgentSession({
      rest,
      events: source,
      workflow: {
        current: () => undefined,
        adopted: vi.fn(),
        restored: async () => false
      }
    })
    session.start()
    await session.sendMessage('first')
    emit(done('msg-1'))

    const refused = session.sendMessage('refused')
    await session.stopTurn('button')
    rejectPost?.(
      new AgentApiError('turn in progress', 409, {
        error: 'turn in progress',
        type: 'TURN_IN_PROGRESS',
        active_message_id: 'msg-2',
        turn_id: 'turn-2'
      })
    )
    await refused

    expect(cancelMessage).toHaveBeenCalledExactlyOnceWith('th-1', 'msg-2')
    expect(session.entries.value.at(-1)).toMatchObject({
      role: 'user',
      text: 'refused',
      pending: {
        status: 'failed',
        failure: {
          kind: 'turn_in_progress',
          message:
            'This chat still has a response running. Wait for it to finish, or stop it, then send again.'
        }
      }
    })
  })

  it('clears a pending stop when the send fails before adopting a turn', async () => {
    let rejectPost: ((error: unknown) => void) | undefined
    const postMessage = vi
      .fn<
        (threadId: string, req: PostMessageInput) => Promise<AgentTurnAccepted>
      >()
      .mockImplementationOnce(
        () =>
          new Promise<AgentTurnAccepted>((_resolve, reject) => {
            rejectPost = reject
          })
      )
      .mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-2' })
    const cancelMessage = vi.fn(async (): Promise<AgentCancelAccepted> => ({
      status: 'cancelling'
    }))
    const session = useAgentSession({
      rest: fakeRest({ postMessage, cancelMessage }),
      events: fakeEvents().source
    })
    session.start()

    const failed = session.sendMessage('failed')
    await session.stopTurn('button')
    rejectPost?.(new TypeError('network down'))
    await failed
    await session.sendMessage('next')

    expect(cancelMessage).not.toHaveBeenCalled()
  })

  it('(g) a socket blip keeps the turn live and re-checks the server once on the way back up', async () => {
    // PM-1199 / PM-1200. The server never learns the socket went away: it
    // keeps running the turn and keeps the row `streaming`. Aborting locally
    // on `false` therefore strands the user behind a 409 with a reply that
    // looks finished.
    const rest = fakeRest()
    const { source, emit, status } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()
    status(true)

    await session.sendMessage('go')
    emit(delta('msg-1', 'partial'))
    expect(session.isStreaming.value).toBe(true)
    const postsBefore = vi.mocked(rest.postMessage).mock.calls.length
    const getsBefore = vi.mocked(rest.getMessages).mock.calls.length

    status(false)
    expect(session.isStreaming.value).toBe(true)

    status(true)
    await vi.waitFor(() =>
      expect(vi.mocked(rest.getMessages).mock.calls.length).toBe(getsBefore + 1)
    )
    expect(vi.mocked(rest.getMessages).mock.calls.at(-1)?.[0]).toBe('th-1')
    expect(vi.mocked(rest.postMessage).mock.calls.length).toBe(postsBefore)

    emit(done('msg-1'))
    expect(session.isStreaming.value).toBe(false)
  })

  it('(g2) an initial onStatus(false) snapshot does not abort a surviving turn', async () => {
    // agentEventSource.onStatus reports the current socket state synchronously
    // on subscribe, so the very first callback can be `false` before any real
    // reconnect transition (e.g. the socket hasn't opened yet). That must not
    // abort a turn that survived a remount.
    const rest = fakeRest({
      getMessages: vi.fn(async (): Promise<AgentMessages> => [
        historyRow(1, 'user', 'msg-1', 'go'),
        historyRow(2, 'assistant', 'msg-1', 'recovered', 'msg-1')
      ])
    })
    const { source, emit, status } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()

    status(false)
    await session.sendMessage('go')
    emit(delta('msg-1', 'partial'))
    expect(session.isStreaming.value).toBe(true)

    status(true)
    await vi.waitFor(() => expect(session.isStreaming.value).toBe(false))
    expect(rest.getMessages).toHaveBeenCalledWith('th-1', expect.anything())
  })

  it('(g2b) a later false after the initial snapshot marks the channel dropped', async () => {
    const { source, emit, status } = fakeEvents()
    const session = useAgentSession({ rest: fakeRest(), events: source })
    session.start()
    status(false)

    await session.sendMessage('go')
    emit(runApproval('msg-1'))
    status(false)
    await session.answerAsk('turn-1:call-1', { selected: ['run'] })

    expect(reportError).toHaveBeenCalledWith(expect.any(Error), {
      surface: 'agent',
      errorType: 'agent_ask_answer_winner_unconfirmed'
    })
  })

  // Backend invariant (cloud `newAssistantMessage` + the complete/fail writes):
  // an assistant row carries content only once it goes terminal, so a live turn
  // has nothing to re-hydrate from. Keep this row contentless — giving it text
  // would let a repair that re-hydrates mid-turn pass these, when that repair
  // blanks the reply on screen.
  const streamingTurnRest = () =>
    fakeRest({
      getMessages: vi.fn(async (): Promise<AgentMessages> => [
        historyRow(1, 'user', 'msg-1', 'go'),
        {
          ...historyRow(2, 'assistant', 'msg-1', '', 'msg-1'),
          content: {},
          status: 'streaming'
        }
      ])
    })

  it('(g3) a reconnect leaves the turn running instead of settling it', async () => {
    const rest = streamingTurnRest()
    const { source, emit, status } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()
    status(true)

    await session.sendMessage('go')
    emit(delta('msg-1', 'partial'))
    expect(session.isStreaming.value).toBe(true)

    status(false)
    status(true)

    await vi.waitFor(() =>
      expect(rest.getMessages).toHaveBeenCalledWith('th-1', expect.anything())
    )
    expect(session.isStreaming.value).toBe(true)
  })

  it('(g4) deltas that arrive after a reconnect still reach the turn', async () => {
    const rest = streamingTurnRest()
    const { source, emit, status } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()
    status(true)

    await session.sendMessage('go')
    emit(delta('msg-1', 'partial'))

    status(false)
    status(true)
    emit(delta('msg-1', ' and the rest'))

    await vi.waitFor(() =>
      expect(rest.getMessages).toHaveBeenCalledWith('th-1', expect.anything())
    )
    const assistant = session.entries.value.at(-1)
    assert(assistant !== undefined && 'parts' in assistant)
    expect(assistant.parts).toEqual([
      { type: 'text', text: 'partial and the rest', state: 'streaming' }
    ])
  })

  it('(g4b) a turn the socket settles after a reconnect shows the stored row, so a tool call missed in the drop appears', async () => {
    const getMessages = vi.fn(async (): Promise<AgentMessages> => [
      historyRow(1, 'user', 'msg-1', 'go'),
      {
        ...historyRow(2, 'assistant', 'msg-1', 'Added it.', 'msg-1'),
        content: {
          text: 'Added it.',
          thinking: [
            { text: 'round one', tool_call_id: 'tool-1' },
            { text: 'round two' }
          ],
          tool_calls: [
            {
              id: 'tool-1',
              tool_call_id: 'tool-1',
              tool_name: 'add_node',
              status: 'success'
            }
          ]
        }
      }
    ])
    const { source, emit, status } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ getMessages }),
      events: source
    })
    session.start()
    status(true)

    await session.sendMessage('go')
    emit(thinking('msg-1', 'round one'))
    status(false)
    status(true)
    emit(thinking('msg-1', 'round two'))
    emit(delta('msg-1', 'Added it.'))
    emit(done('msg-1'))

    await vi.waitFor(() => {
      const assistant = session.entries.value.at(-1)
      assert(assistant !== undefined && 'parts' in assistant)
      expect(
        assistant.parts.map((part) =>
          part.type === 'thinking' ? part.text : part.type
        )
      ).toEqual(['round one', 'tool', 'round two', 'text'])
    })
  })

  it('(g5) a turn that ended during the drop is settled from its persisted row and its stale approval card is dropped', async () => {
    const rest = fakeRest({
      getMessages: vi.fn(async (): Promise<AgentMessages> => [
        historyRow(1, 'user', 'msg-1', 'go'),
        historyRow(2, 'assistant', 'msg-1', 'final answer', 'msg-1')
      ])
    })
    const { source, emit, status } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()
    status(true)

    await session.sendMessage('go')
    emit(thinking('msg-1', 'planning'))
    emit(delta('msg-1', 'partial'))
    emit(runApproval('msg-1'))

    status(false)
    status(true)

    await vi.waitFor(() => expect(session.isStreaming.value).toBe(false))
    const assistant = session.entries.value.at(-1)
    assert(assistant?.role === 'assistant')
    expect(assistant.parts.map((part) => part.type)).toEqual([
      'thinking',
      'text'
    ])
    expect(assistant.parts.at(-1)).toEqual({
      type: 'text',
      text: 'final answer',
      state: 'done'
    })
    expect(session.notices.value).toEqual([])
  })

  it('(g5a) recovery preserves every persisted assistant row in a turn', async () => {
    const rest = fakeRest({
      getMessages: vi.fn(async (): Promise<AgentMessages> => [
        historyRow(1, 'user', 'msg-1', 'go'),
        historyRow(2, 'assistant', 'msg-1', 'first ', 'msg-1'),
        historyRow(3, 'assistant', 'msg-1', 'second')
      ])
    })
    const { source, emit, status } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()
    status(true)

    await session.sendMessage('go')
    emit(delta('msg-1', 'partial'))
    status(false)
    status(true)

    await vi.waitFor(() => expect(session.isStreaming.value).toBe(false))
    const assistant = session.entries.value.at(-1)
    assert(assistant?.role === 'assistant')
    expect(assistant.parts).toEqual([
      { type: 'text', text: 'first second', state: 'done' }
    ])
  })

  it('(g5b) recovery preserves text around a persisted tool call', async () => {
    const toolRow = historyRow(3, 'assistant', 'msg-1', '')
    toolRow.content = {
      tool_calls: [
        {
          id: 'tool-1',
          tool_call_id: 'tool-1',
          tool_name: 'add_node',
          status: 'success'
        }
      ]
    }
    const rest = fakeRest({
      getMessages: vi.fn(async (): Promise<AgentMessages> => [
        historyRow(1, 'user', 'msg-1', 'go'),
        historyRow(2, 'assistant', 'msg-1', 'before ', 'msg-1'),
        toolRow,
        historyRow(4, 'assistant', 'msg-1', 'after')
      ])
    })
    const { source, emit, status } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()
    status(true)

    await session.sendMessage('go')
    emit(delta('msg-1', 'partial'))
    status(false)
    status(true)

    await vi.waitFor(() => expect(session.isStreaming.value).toBe(false))
    const assistant = session.entries.value.at(-1)
    assert(assistant?.role === 'assistant')
    expect(assistant.parts.map((part) => part.type)).toEqual([
      'text',
      'tool',
      'text'
    ])
    expect(assistant.parts).toMatchObject([
      { type: 'text', text: 'before ' },
      { type: 'tool', callId: 'tool-1' },
      { type: 'text', text: 'after' }
    ])
  })

  it('an empty terminal row preserves the locally streamed reply', async () => {
    const terminalWithoutParts = {
      ...historyRow(2, 'assistant', 'msg-1', '', 'msg-1'),
      content: {}
    }
    const rest = fakeRest({
      getMessages: vi.fn(async (): Promise<AgentMessages> => [
        historyRow(1, 'user', 'msg-1', 'go'),
        terminalWithoutParts
      ])
    })
    const { source, emit, status } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()
    status(true)

    await session.sendMessage('go')
    emit(delta('msg-1', 'locally streamed answer'))
    status(false)
    status(true)

    await vi.waitFor(() => expect(session.isStreaming.value).toBe(false))
    const assistant = session.entries.value.at(-1)
    assert(assistant?.role === 'assistant')
    expect(assistant.parts).toEqual([
      { type: 'text', text: 'locally streamed answer', state: 'done' }
    ])
  })

  it('an empty failed row does not preserve a partial local reply', async () => {
    const failedWithoutParts = {
      ...historyRow(2, 'assistant', 'msg-1', '', 'msg-1'),
      content: {},
      status: 'error' as const
    }
    const rest = fakeRest({
      getMessages: vi.fn(async (): Promise<AgentMessages> => [
        historyRow(1, 'user', 'msg-1', 'go'),
        failedWithoutParts
      ])
    })
    const { source, emit, status } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()
    status(true)

    await session.sendMessage('go')
    emit(delta('msg-1', 'partial local answer'))
    status(false)
    status(true)

    await vi.waitFor(() => expect(session.isStreaming.value).toBe(false))
    const assistant = session.entries.value.at(-1)
    assert(assistant?.role === 'assistant')
    expect(assistant.parts).toEqual([
      {
        type: 'notice',
        level: 'error',
        text: 'The agent could not complete this response.'
      }
    ])
  })

  it.for([
    { statuses: ['complete'], completes: true },
    { statuses: ['error'], completes: false },
    { statuses: ['interrupted'], completes: false },
    { statuses: ['interrupted', 'complete'], completes: true },
    { statuses: ['complete', 'error'], completes: false }
  ] as const)(
    'reports a turn recovered with rows $statuses as completed: $completes',
    async ({ statuses, completes }) => {
      const rest = fakeRest({
        getMessages: vi.fn(async (): Promise<AgentMessages> => [
          historyRow(1, 'user', 'msg-1', 'go'),
          ...statuses.map((rowStatus, index) => ({
            ...historyRow(
              2 + index,
              'assistant',
              'msg-1',
              'answer',
              index === 0 ? 'msg-1' : `msg-1-${index}`
            ),
            status: rowStatus
          }))
        ])
      })
      useWorkflowStore().attachWorkflow(
        fromPartial<LoadedComfyWorkflow>({
          path: 'workflows/a.json',
          instanceId: 'tab-a'
        }),
        0
      )
      const conversation = useAgentConversationStore()
      conversation.setTurnTabResolver(() => ({
        status: 'known',
        workflowInstanceId: 'tab-a'
      }))
      const completed: string[] = []
      conversation.onTurnCompleted((path) => completed.push(path))
      const { source, emit, status } = fakeEvents()
      const session = useAgentSession({ rest, events: source })
      session.start()
      status(true)

      await session.sendMessage('go')
      emit(delta('msg-1', 'partial'))
      status(false)
      status(true)

      await vi.waitFor(() => expect(session.isStreaming.value).toBe(false))
      expect(completed).toEqual(completes ? ['workflows/a.json'] : [])
    }
  )

  it('an empty interrupted row preserves the locally streamed reply', async () => {
    const interruptedWithoutParts = {
      ...historyRow(2, 'assistant', 'msg-1', '', 'msg-1'),
      content: {},
      status: 'interrupted' as const
    }
    const rest = fakeRest({
      getMessages: vi.fn(async (): Promise<AgentMessages> => [
        historyRow(1, 'user', 'msg-1', 'go'),
        interruptedWithoutParts
      ])
    })
    const { source, emit, status } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()
    status(true)

    await session.sendMessage('go')
    emit(delta('msg-1', 'partial local answer'))
    status(false)
    status(true)

    await vi.waitFor(() => expect(session.isStreaming.value).toBe(false))
    const assistant = session.entries.value.at(-1)
    assert(assistant?.role === 'assistant')
    expect(assistant.parts).toEqual([
      { type: 'text', text: 'partial local answer', state: 'done' }
    ])
  })

  it('(g6) a row still streaming on the first check is polled with backoff until it goes terminal', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false })
    const getMessages = vi
      .fn<() => Promise<AgentMessages>>()
      .mockResolvedValueOnce([
        historyRow(1, 'user', 'msg-1', 'go'),
        {
          ...historyRow(2, 'assistant', 'msg-1', '', 'msg-1'),
          content: {},
          status: 'streaming'
        }
      ])
      .mockResolvedValue([
        historyRow(1, 'user', 'msg-1', 'go'),
        historyRow(2, 'assistant', 'msg-1', 'late answer', 'msg-1')
      ])
    const rest = fakeRest({ getMessages })
    const { source, emit, status } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()
    status(true)

    await session.sendMessage('go')
    emit(delta('msg-1', 'partial'))

    status(false)
    status(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(getMessages).toHaveBeenCalledTimes(1)
    expect(session.isStreaming.value).toBe(true)

    await vi.advanceTimersByTimeAsync(999)
    expect(getMessages).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(1)
    expect(getMessages).toHaveBeenCalledTimes(2)
    expect(session.isStreaming.value).toBe(false)

    await vi.advanceTimersByTimeAsync(60_000)
    expect(getMessages).toHaveBeenCalledTimes(2)
  })

  it('(g6a) a stopped turn settled from REST becomes editable after reconnect', async () => {
    const rest = fakeRest({
      getMessages: vi.fn(async (): Promise<AgentMessages> => [
        historyRow(1, 'user', 'msg-1', 'go'),
        {
          ...historyRow(2, 'assistant', 'msg-1', 'interrupted', 'msg-1'),
          status: 'interrupted'
        }
      ])
    })
    const { source, emit, status } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()
    status(true)

    await session.sendMessage('go')
    emit(delta('msg-1', 'partial'))
    await session.stopTurn()
    expect(session.editableTurnId.value).toBeNull()

    status(false)
    status(true)

    await vi.waitFor(() => expect(session.isStreaming.value).toBe(false))
    expect(session.editableTurnId.value).toBe('msg-1')
  })

  it('(g6b) an approval does not make a still-streaming stopped turn editable', async () => {
    const { source, emit, status } = fakeEvents()
    const session = useAgentSession({ rest: fakeRest(), events: source })
    session.start()
    status(true)

    await session.sendMessage('go')
    emit(delta('msg-1', 'partial'))
    await session.stopTurn()
    emit(runApproval('msg-1'))

    expect(approvalParts(session)).toHaveLength(1)
    expect(session.isStreaming.value).toBe(true)
    expect(session.editableTurnId.value).toBeNull()
  })

  it('(g7) a flapping socket starts one recovery job per turn, not one per reconnect', async () => {
    const rest = streamingTurnRest()
    const { source, emit, status } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()
    status(true)

    await session.sendMessage('go')
    emit(delta('msg-1', 'partial'))

    status(false)
    status(true)
    status(false)
    status(true)
    await vi.waitFor(() => expect(rest.getMessages).toHaveBeenCalledTimes(1))
  })

  it('keeps a successor recovery registered when an aborted job settles', async () => {
    const recoverySignals: AbortSignal[] = []
    const getMessages = vi.fn<AgentRestClient['getMessages']>(
      (_threadId, { signal } = {}) => {
        assert.exists(signal)
        recoverySignals.push(signal)
        return new Promise<AgentMessages>((_, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason))
        })
      }
    )
    const rest = fakeRest({ getMessages })
    const events = fakeEvents()
    const session = useAgentSession({ rest, events: events.source })
    session.start()
    events.status(true)

    await session.sendMessage('go')
    events.emit(delta('msg-1', 'partial'))
    events.status(false)
    events.status(true)
    await vi.waitFor(() => expect(getMessages).toHaveBeenCalledTimes(1))

    session.stop()
    session.start({ restore: false })
    events.status(false)
    events.status(true)
    await vi.waitFor(() => expect(getMessages).toHaveBeenCalledTimes(2))
    await Promise.resolve()

    session.stop()
    expect(recoverySignals).toHaveLength(2)
    expect(recoverySignals[1].aborted).toBe(true)
  })

  it('(g8) a recovery result landing after the session stopped touches nothing', async () => {
    const pendingHistory: Array<(rows: AgentMessages) => void> = []
    let deliveredResponses = 0
    const getMessages = vi.fn(() =>
      new Promise<AgentMessages>((resolve) => {
        pendingHistory.push(resolve)
      }).then((rows) => {
        deliveredResponses += 1
        return rows
      })
    )
    const rest = fakeRest({ getMessages })
    const { source, emit, status } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()
    status(true)

    await session.sendMessage('go')
    emit(delta('msg-1', 'partial'))

    status(false)
    status(true)
    await vi.waitFor(() => expect(getMessages).toHaveBeenCalledTimes(1))

    const successorEvents = fakeEvents()
    const successor = useAgentSession({
      rest,
      events: successorEvents.source
    })
    session.stop()
    successor.start()
    await vi.waitFor(() => expect(pendingHistory).toHaveLength(2))
    const [staleRecovery, remountHydrate] = pendingHistory
    assert.exists(staleRecovery)
    assert.exists(remountHydrate)

    remountHydrate([])
    await vi.waitFor(() => expect(successor.isStreaming.value).toBe(true))
    successorEvents.emit(delta('msg-1', ' still going'))

    staleRecovery([
      historyRow(1, 'user', 'msg-1', 'go'),
      historyRow(2, 'assistant', 'msg-1', 'stale', 'msg-1')
    ])
    await vi.waitFor(() => expect(deliveredResponses).toBe(2))
    const assistant = successor.entries.value.at(-1)
    assert(assistant?.role === 'assistant')
    expect(assistant.parts).toEqual([
      { type: 'text', text: 'partial still going', state: 'streaming' }
    ])
  })

  it('(g9) every backgrounded turn is checked on reconnect, each against its own thread', async () => {
    const postMessage = vi
      .fn<
        (threadId: string, req: PostMessageInput) => Promise<AgentTurnAccepted>
      >()
      .mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-1' })
      .mockResolvedValueOnce({ thread_id: 'th-2', message_id: 'msg-2' })
    const rest = fakeRest({ postMessage })
    const { source, emit, status } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()
    status(true)

    await session.sendMessage('first')
    emit(deltaIn('th-1', 'msg-1', 'one'))
    session.newChat()
    await session.sendMessage('second')
    emit(deltaIn('th-2', 'msg-2', 'two'))
    session.newChat()
    const getsBefore = vi.mocked(rest.getMessages).mock.calls.length

    status(false)
    status(true)

    await vi.waitFor(() =>
      expect(
        vi
          .mocked(rest.getMessages)
          .mock.calls.slice(getsBefore)
          .map(([threadId]) => threadId)
          .sort()
      ).toEqual(['th-1', 'th-2'])
    )
  })

  it('(g9a) first live status reconciles turns retained across a remount', async () => {
    const postMessage = vi
      .fn<
        (threadId: string, req: PostMessageInput) => Promise<AgentTurnAccepted>
      >()
      .mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-1' })
      .mockResolvedValueOnce({ thread_id: 'th-2', message_id: 'msg-2' })
    const getMessages = vi.fn(async (): Promise<AgentMessages> => [])
    const firstEvents = fakeEvents()
    const first = useAgentSession({
      rest: fakeRest({ postMessage, getMessages }),
      events: firstEvents.source
    })
    first.start()
    firstEvents.status(true)
    await first.sendMessage('first')
    firstEvents.emit(deltaIn('th-1', 'msg-1', 'one'))
    first.newChat()
    await first.sendMessage('second')
    firstEvents.emit(deltaIn('th-2', 'msg-2', 'two'))

    first.stop()
    getMessages.mockClear()
    const secondEvents = fakeEvents()
    const second = useAgentSession({
      rest: fakeRest({ getMessages }),
      events: secondEvents.source
    })
    second.start()
    await vi.waitFor(() =>
      expect(getMessages).toHaveBeenCalledWith('th-2', expect.anything())
    )
    secondEvents.status(true)

    await vi.waitFor(() =>
      expect(getMessages).toHaveBeenCalledWith('th-1', expect.anything())
    )
  })

  it('(g10) a failing recovery fetch does not amplify backend failure and leaves the turn live', async () => {
    const rest = fakeRest({
      getMessages: vi.fn(async (): Promise<AgentMessages> => {
        throw new TypeError('Failed to fetch')
      })
    })
    const { source, emit, status } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()
    status(true)

    await session.sendMessage('go')
    emit(delta('msg-1', 'partial'))

    status(false)
    status(true)
    await vi.advanceTimersByTimeAsync(60_000)

    expect(rest.getMessages).toHaveBeenCalledTimes(6)
    expect(session.notices.value).toEqual([])
    expect(session.isStreaming.value).toBe(true)

    emit(done('msg-1'))
    expect(session.isStreaming.value).toBe(false)
  })

  it('(g11) a thread that no longer exists on the server settles its turn without inventing text', async () => {
    const rest = fakeRest({
      getMessages: vi.fn(async (): Promise<AgentMessages> => {
        throw new AgentApiError('gone', 404, undefined)
      })
    })
    const { source, emit, status } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()
    status(true)

    await session.sendMessage('go')
    emit(delta('msg-1', 'partial'))

    status(false)
    status(true)

    await vi.waitFor(() => expect(session.isStreaming.value).toBe(false))
    expect(rest.getMessages).toHaveBeenCalledTimes(2)
    expect(session.entries.value).toEqual([])
    expect(session.notices.value).toEqual([])
  })

  it('(g11aa) one final thread 404 does not delete a live thread', async () => {
    const streaming = [
      historyRow(1, 'user', 'msg-1', 'go'),
      {
        ...historyRow(2, 'assistant', 'msg-1', '', 'msg-1'),
        content: {},
        status: 'streaming' as const
      }
    ] as AgentMessages
    const getMessages = vi
      .fn<AgentRestClient['getMessages']>()
      .mockResolvedValueOnce(streaming)
      .mockImplementationOnce(hangingGetMessages)
      .mockResolvedValueOnce(streaming)
      .mockResolvedValueOnce(streaming)
      .mockResolvedValueOnce(streaming)
      .mockResolvedValueOnce(streaming)
      .mockResolvedValueOnce(streaming)
      .mockRejectedValueOnce(new AgentApiError('gone', 404, undefined))
    const conversation = useAgentConversationStore()
    conversation.setThreadId('th-1')
    const events = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ getMessages }),
      events: events.source
    })
    session.start()
    await vi.waitFor(() => expect(getMessages).toHaveBeenCalledTimes(2))

    vi.useFakeTimers()
    try {
      events.emit(thinking('msg-1', 'live after reload'))
      events.emit(done('msg-1'))
      await vi.advanceTimersByTimeAsync(40_000)
    } finally {
      vi.useRealTimers()
    }

    expect(getMessages).toHaveBeenCalledTimes(8)
    expect(session.threadId.value).toBe('th-1')
    expect(session.entries.value).not.toEqual([])
    expect(reportError).toHaveBeenCalledWith(expect.any(Error), {
      surface: 'agent',
      errorType: 'failure_recovering_agent_turn'
    })
  })

  it('(g11a) a committed delete of visible history discards its ask recovery state', async () => {
    const session = useAgentSession({
      rest: fakeRest(),
      events: fakeEvents().source
    })
    session.start()
    await session.sendMessage('go')
    const store = useAgentConversationStore()
    store.recordAskAnswer('ask-1', { selected: ['run'] }, 'th-1')
    store.retireAsk('ask-2', { status: 'retired' }, 'th-1')

    session.newChat('history_delete')
    expect(store.isAskRetired('ask-2', 'th-1')).toBe(true)
    session.discardThread('th-1')

    expect(store.submittedAskAnswer('ask-1')).toBeUndefined()
    expect(store.isAskRetired('ask-2', 'th-1')).toBe(false)
  })

  it('(g11b) a deleted thread invalidates an in-flight send before its acknowledgement', async () => {
    let resolvePost: ((ack: AgentTurnAccepted) => void) | undefined
    const postMessage = vi
      .fn<AgentRestClient['postMessage']>()
      .mockResolvedValueOnce({
        thread_id: 'th-1',
        message_id: 'msg-1',
        workflow_id: 'wf-bound'
      })
      .mockImplementationOnce(
        () =>
          new Promise<AgentTurnAccepted>((resolve) => {
            resolvePost = resolve
          })
      )
      .mockResolvedValueOnce({
        thread_id: 'th-2',
        message_id: 'msg-3',
        workflow_id: 'wf-fresh'
      })
    const rest = fakeRest({
      postMessage,
      getMessages: vi.fn(async (): Promise<AgentMessages> => {
        throw new AgentApiError('gone', 404, undefined)
      })
    })
    const { source, emit, status } = fakeEvents()
    let target: WorkflowTurnContext = {
      id: 'wf-bound',
      tabPath: 'workflows/bound.json'
    }
    const session = useAgentSession({
      rest,
      events: source,
      workflow: {
        current: () => target,
        adopted: vi.fn(),
        draft: () => ({ content: { nodes: [{ id: 1 }], links: [] } })
      }
    })
    session.start()
    status(true)

    await session.sendMessage('first')
    emit(delta('msg-1', 'partial'))
    target = { tabPath: 'workflows/Unsaved Workflow.json' }
    const staleSend = session.sendMessage('second')
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledTimes(2))

    status(false)
    status(true)
    await vi.waitFor(() => expect(session.threadId.value).toBeNull())
    resolvePost?.({
      thread_id: 'th-1',
      message_id: 'msg-2',
      workflow_id: 'wf-minted'
    })

    await expect(staleSend).resolves.toBe(false)
    expect(session.threadId.value).toBeNull()
    await session.sendMessage('start over')
    expect(postMessage.mock.calls[2][0]).toBe('new')
    expect(postMessage.mock.calls[2][1].currentTabUnbound).toBe(true)
  })

  it('(g15) a deleted team-workspace thread is forgotten without touching another workspace', async () => {
    sessionStorage.setItem(
      'Comfy.Workspace.Current',
      JSON.stringify({ type: 'team', id: 'workspace-b' })
    )
    localStorage.setItem(StorageKeys.agentThread('workspace-a'), 'th-a')
    const rest = fakeRest({
      getMessages: vi.fn(async (): Promise<AgentMessages> => {
        throw new AgentApiError('gone', 404, undefined)
      })
    })
    const { source, emit, status } = fakeEvents()
    const onThreadActivated = vi.fn()
    const session = useAgentSession({
      rest,
      events: source,
      onThreadActivated
    })
    session.start()
    status(true)
    session.bindWorkflow('wf-1')

    await session.sendMessage('go')
    emit(delta('msg-1', 'partial'))
    expect(localStorage.getItem(StorageKeys.agentThread('workspace-b'))).toBe(
      'th-1'
    )

    status(false)
    status(true)

    await vi.waitFor(() => expect(session.isStreaming.value).toBe(false))
    expect(session.threadId.value).toBeNull()
    expect(onThreadActivated).toHaveBeenLastCalledWith(null)
    expect(session.boundWorkflowId.value).toBeNull()
    expect(
      localStorage.getItem(StorageKeys.agentThread('workspace-b'))
    ).toBeNull()
    expect(localStorage.getItem(StorageKeys.agentThread('workspace-a'))).toBe(
      'th-a'
    )

    await session.sendMessage('again')
    expect(vi.mocked(rest.postMessage).mock.calls.at(-1)?.[0]).toBe('new')
  })

  it('(g16) a deleted backgrounded thread settles its turn without touching the current thread', async () => {
    const postMessage = vi
      .fn<
        (threadId: string, req: PostMessageInput) => Promise<AgentTurnAccepted>
      >()
      .mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-1' })
      .mockResolvedValueOnce({ thread_id: 'th-2', message_id: 'msg-2' })
    const getMessages = vi.fn<(threadId: string) => Promise<AgentMessages>>(
      async () => []
    )
    const rest = fakeRest({
      postMessage,
      getMessages
    })
    const { source, emit, status } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()
    status(true)

    await session.sendMessage('first')
    emit(deltaIn('th-1', 'msg-1', 'one'))
    const store = useAgentConversationStore()
    store.recordAskAnswer('ask-1', { selected: ['run'] }, 'th-1')
    store.retireAsk('ask-2', { status: 'retired' }, 'th-1')
    session.newChat()
    await session.sendMessage('second')
    emit(deltaIn('th-2', 'msg-2', 'two'))
    emit(doneIn('th-2', 'msg-2'))

    getMessages.mockReset()
    getMessages.mockRejectedValue(new AgentApiError('gone', 404, undefined))
    status(false)
    status(true)

    await vi.waitFor(() =>
      expect(getMessages.mock.calls.map(([threadId]) => threadId)).toEqual([
        'th-1'
      ])
    )
    await vi.waitFor(() =>
      expect(
        useAgentConversationStore()
          .liveTurns()
          .map((turn) => turn.threadId)
      ).toEqual([])
    )
    expect(session.threadId.value).toBe('th-2')
    expect(session.entries.value.at(-1)).toMatchObject({
      role: 'assistant',
      parts: [{ type: 'text', text: 'two', state: 'done' }]
    })
    expect(localStorage.getItem(StorageKeys.agentThread('personal'))).toBe(
      'th-2'
    )
    expect(store.submittedAskAnswer('ask-1')).toBeUndefined()
    expect(store.isAskRetired('ask-2', 'th-1')).toBe(false)
  })

  it('(g18) a history fetch that never answers stops at its deadline', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false })
    const getMessages = vi.fn(hangingGetMessages)
    const rest = fakeRest({ getMessages })
    const { source, emit, status } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()
    status(true)

    await session.sendMessage('go')
    emit(delta('msg-1', 'partial'))

    status(false)
    status(true)
    await vi.advanceTimersByTimeAsync(59_000)
    expect(getMessages).toHaveBeenCalledTimes(1)
    const signal = getMessages.mock.calls[0]?.[1]?.signal
    assert.exists(signal)
    expect(signal.aborted).toBe(false)

    await vi.advanceTimersByTimeAsync(1_000)
    expect(signal.aborted).toBe(true)
    expect(session.isStreaming.value).toBe(true)
    expect(reportError).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(getMessages).toHaveBeenCalledOnce())
  })

  it('(g19) stopping the session cancels its in-flight history fetch', async () => {
    const getMessages = vi.fn(hangingGetMessages)
    const rest = fakeRest({ getMessages })
    const { source, emit, status } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()
    status(true)

    await session.sendMessage('go')
    emit(delta('msg-1', 'partial'))

    status(false)
    status(true)
    await vi.waitFor(() => expect(getMessages).toHaveBeenCalledTimes(1))
    const signal = getMessages.mock.calls[0]?.[1]?.signal
    assert.exists(signal)

    session.stop()

    expect(signal.aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(getMessages).toHaveBeenCalledTimes(1)
    expect(session.notices.value).toEqual([])
    expect(reportError).not.toHaveBeenCalled()
  })

  it('(g20) finishing one recovery does not unmark a sibling turn whose ids concatenate identically', async () => {
    const postMessage = vi
      .fn<
        (threadId: string, req: PostMessageInput) => Promise<AgentTurnAccepted>
      >()
      .mockResolvedValueOnce({ thread_id: 'th/1', message_id: 'msg-1' })
      .mockResolvedValueOnce({ thread_id: 'th', message_id: '1/msg-1' })
    const pendingHistory = new Map<string, (rows: AgentMessages) => void>()
    const getMessages = vi.fn(
      (threadId: string) =>
        new Promise<AgentMessages>((resolve) => {
          pendingHistory.set(threadId, resolve)
        })
    )
    const rest = fakeRest({ postMessage, getMessages })
    const { source, emit, status } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    try {
      session.start()
      status(true)

      await session.sendMessage('first')
      emit(deltaIn('th/1', 'msg-1', 'one'))
      session.newChat()
      await session.sendMessage('second')
      emit(deltaIn('th', '1/msg-1', 'two'))
      session.newChat()
      getMessages.mockClear()

      status(false)
      status(true)
      await vi.waitFor(() =>
        expect(getMessages.mock.calls.map(([id]) => id).sort()).toEqual([
          'th',
          'th/1'
        ])
      )

      pendingHistory.get('th/1')?.([
        { ...historyRow(1, 'user', 'msg-1', 'first'), thread_id: 'th/1' },
        {
          ...historyRow(2, 'assistant', 'msg-1', 'one done', 'msg-1'),
          thread_id: 'th/1'
        }
      ])
      await vi.waitFor(() =>
        expect(
          useAgentConversationStore()
            .liveTurns()
            .map((turn) => turn.threadId)
        ).toEqual(['th'])
      )

      status(false)
      status(true)
      await vi.waitFor(() => expect(getMessages).toHaveBeenCalledTimes(2))
    } finally {
      session.stop()
    }
  })

  it('(g21) a terminal event that beats the pending history fetch ignores that read and settles from a fresh one', async () => {
    const pendingHistory: Array<(rows: AgentMessages) => void> = []
    let deliveredResponses = 0
    const getMessages = vi.fn(() =>
      new Promise<AgentMessages>((resolve) => {
        pendingHistory.push(resolve)
      }).then((rows) => {
        deliveredResponses += 1
        return rows
      })
    )
    const rest = fakeRest({ getMessages })
    const { source, emit, status } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()
    status(true)

    await session.sendMessage('go')
    emit(delta('msg-1', 'partial'))

    status(false)
    status(true)
    await vi.waitFor(() => expect(pendingHistory).toHaveLength(1))
    const [recovery] = pendingHistory
    assert.exists(recovery)

    emit(delta('msg-1', ' from socket'))
    emit(done('msg-1'))
    expect(session.isStreaming.value).toBe(false)

    recovery([
      historyRow(1, 'user', 'msg-1', 'go'),
      historyRow(2, 'assistant', 'msg-1', 'rest wins', 'msg-1')
    ])
    await vi.waitFor(() => {
      expect(deliveredResponses).toBe(1)
      expect(getMessages).toHaveBeenCalledTimes(2)
      const assistant = session.entries.value.at(-1)
      assert(assistant?.role === 'assistant')
      expect(assistant.parts).toEqual([
        { type: 'text', text: 'partial from socket', state: 'done' }
      ])
    })

    const settledRead = pendingHistory.at(1)
    assert.exists(settledRead)
    settledRead([
      historyRow(1, 'user', 'msg-1', 'go'),
      historyRow(2, 'assistant', 'msg-1', 'stored final', 'msg-1')
    ])
    await vi.waitFor(() => {
      const assistant = session.entries.value.at(-1)
      assert(assistant?.role === 'assistant')
      expect(assistant.parts).toEqual([
        { type: 'text', text: 'stored final', state: 'done' }
      ])
    })
  })

  it('(g22) a settlement failure after the fetch is reported, not floated as an unhandled rejection', async () => {
    const storageFailure = new Error('conversation reset failed')
    const rest = fakeRest({
      getMessages: vi.fn(async (): Promise<AgentMessages> => {
        throw new AgentApiError('gone', 404, undefined)
      })
    })
    const { source, emit, status } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    const conversationStore = useAgentConversationStore()
    vi.spyOn(conversationStore, 'reset').mockImplementationOnce(() => {
      throw storageFailure
    })
    session.start()
    status(true)

    await session.sendMessage('go')
    emit(delta('msg-1', 'partial'))

    status(false)
    status(true)

    await vi.waitFor(() => expect(rest.getMessages).toHaveBeenCalledTimes(1))
    await vi.advanceTimersByTimeAsync(1000)
    await vi.waitFor(() => expect(rest.getMessages).toHaveBeenCalledTimes(2))
    await vi.waitFor(() =>
      expect(reportError).toHaveBeenCalledWith(storageFailure, {
        surface: 'agent',
        errorType: 'failure_recovering_agent_turn'
      })
    )
    expect(conversationStore.liveTurns()).toHaveLength(1)
  })

  it('(g47) each reconnect gets one bounded recovery pass', async () => {
    vi.useFakeTimers()
    try {
      const getMessages = vi.fn(async (): Promise<AgentMessages> => {
        throw new AgentApiError('temporary failure', 500, undefined)
      })
      const { source, emit, status } = fakeEvents()
      const session = useAgentSession({
        rest: fakeRest({ getMessages }),
        events: source
      })
      session.start({ restore: false })
      status(true)
      await session.sendMessage('go')
      emit(delta('msg-1', 'partial'))

      status(false)
      status(true)
      await vi.advanceTimersByTimeAsync(64_000)
      expect(getMessages).toHaveBeenCalledTimes(6)

      status(false)
      status(true)
      await vi.advanceTimersByTimeAsync(64_000)
      expect(getMessages).toHaveBeenCalledTimes(12)
    } finally {
      vi.useRealTimers()
    }
  })

  // PM-1738. A turn parked on a run approval stays `streaming` for as long as
  // the user takes to answer, so the drop that swallowed its `agent_ask` frame
  // leaves the server waiting on a card the panel never drew. Recovery already
  // polls the row, and the row carries the unanswered ask.
  const PARKED_ASK: NonNullable<AgentMessages[number]['pending_ask']> = {
    message_id: 'msg-1',
    ask_id: 'turn-1:call-1',
    kind: 'run_approval',
    context: {
      workflow_id: 'workflow-1',
      workflow_name: 'Portrait workflow'
    },
    prompt: 'Run it?',
    options: [
      { id: 'run', label: 'Run' },
      { id: 'cancel', label: 'Cancel' }
    ],
    min_selections: 1,
    max_selections: 1,
    allow_other: false
  }

  const parkedRow = (): AgentMessages[number] => ({
    ...historyRow(2, 'assistant', 'msg-1', '', 'msg-1'),
    content: {},
    status: 'streaming',
    pending_ask: PARKED_ASK
  })

  const unparkedRow = (): AgentMessages[number] => ({
    ...historyRow(2, 'assistant', 'msg-1', '', 'msg-1'),
    content: {},
    status: 'streaming'
  })

  const parkedOnApprovalRest = () =>
    fakeRest({
      getMessages: vi.fn(async (): Promise<AgentMessages> => [
        historyRow(1, 'user', 'msg-1', 'go'),
        parkedRow()
      ])
    })

  const approvalParts = (session: ReturnType<typeof useAgentSession>) => {
    const assistant = session.entries.value.at(-1)
    assert(assistant !== undefined && 'parts' in assistant)
    return assistant.parts.filter((part) => part.type === 'runApproval')
  }

  it('(g27) an approval the drop swallowed is restored from the row and reported once', async () => {
    vi.useFakeTimers()
    try {
      const rest = parkedOnApprovalRest()
      const { source, emit, status } = fakeEvents()
      const session = useAgentSession({ rest, events: source })
      session.start()
      status(true)

      await session.sendMessage('go')
      emit(delta('msg-1', 'partial'))
      expect(approvalParts(session)).toHaveLength(0)

      status(false)
      status(true)
      await vi.advanceTimersByTimeAsync(0)

      expect(approvalParts(session)).toEqual([
        {
          type: 'runApproval',
          askId: 'turn-1:call-1',
          workflowId: 'workflow-1',
          workflowName: 'Portrait workflow'
        }
      ])
      expect(session.isStreaming.value).toBe(true)

      await vi.advanceTimersByTimeAsync(31_000)

      expect(approvalParts(session)).toHaveLength(1)
      expect(reportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
        surface: 'agent',
        errorType: 'failure_delivering_agent_approval_ask',
        level: 'warning',
        fingerprint: ['agent-approval-ask-restored'],
        tags: {
          feature_area: 'agent',
          operation: 'recovery',
          recovery_cause: 'reconnect'
        },
        context: {
          threadId: 'th-1',
          messageId: 'msg-1',
          askId: 'turn-1:call-1'
        }
      })
      expect(
        telemetry.trackAgentRunApprovalRecoveryAttempted
      ).toHaveBeenCalledExactlyOnceWith({
        ask_id: 'turn-1:call-1',
        turn_id: 'msg-1',
        cause: 'reconnect'
      })
      expect(
        telemetry.trackAgentRunApprovalRecoveryOutcome
      ).toHaveBeenCalledExactlyOnceWith({
        ask_id: 'turn-1:call-1',
        turn_id: 'msg-1',
        cause: 'reconnect',
        outcome: 'restored'
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('(g28) an approval the socket did deliver is neither redrawn nor reported', async () => {
    vi.useFakeTimers()
    try {
      const rest = parkedOnApprovalRest()
      const { source, emit, status } = fakeEvents()
      const session = useAgentSession({ rest, events: source })
      session.start()
      status(true)

      await session.sendMessage('go')
      emit(runApproval('msg-1'))
      expect(approvalParts(session)).toHaveLength(1)

      status(false)
      status(true)
      await vi.advanceTimersByTimeAsync(31_000)

      expect(approvalParts(session)).toHaveLength(1)
      expect(reportError).not.toHaveBeenCalled()
      expect(
        telemetry.trackAgentRunApprovalRecoveryAttempted
      ).not.toHaveBeenCalled()
      expect(
        telemetry.trackAgentRunApprovalRecoveryOutcome
      ).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not count recovery of a non-run ask in the run approval funnel', async () => {
    vi.useFakeTimers()
    try {
      const rest = fakeRest({
        getMessages: vi.fn(async (): Promise<AgentMessages> => [
          historyRow(1, 'user', 'msg-1', 'go'),
          {
            ...parkedRow(),
            pending_ask: {
              ...PARKED_ASK,
              kind: 'ask_user',
              context: undefined
            }
          }
        ])
      })
      const { source, status } = fakeEvents()
      const session = useAgentSession({ rest, events: source })
      session.start()
      status(true)

      await session.sendMessage('go')
      status(false)
      status(true)
      await vi.advanceTimersByTimeAsync(31_000)

      expect(useAgentConversationStore().pendingAskIds).toContain(
        'turn-1:call-1'
      )
      expect(
        telemetry.trackAgentRunApprovalRecoveryAttempted
      ).not.toHaveBeenCalled()
      expect(
        telemetry.trackAgentRunApprovalRecoveryOutcome
      ).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('(g29) a poll whose snapshot predates the answer does not resurrect the card', async () => {
    vi.useFakeTimers()
    try {
      const rest = parkedOnApprovalRest()
      const { source, emit, status } = fakeEvents()
      const session = useAgentSession({ rest, events: source })
      session.start()
      status(true)

      await session.sendMessage('go')
      emit(runApproval('msg-1'))
      status(false)
      status(true)
      await vi.advanceTimersByTimeAsync(0)
      expect(approvalParts(session)).toHaveLength(1)

      emit(askResolved('msg-1'))
      expect(approvalParts(session)).toHaveLength(0)

      await vi.advanceTimersByTimeAsync(31_000)

      expect(approvalParts(session)).toHaveLength(0)
      expect(reportError).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('(g30) a broadcast that merely lagged the poll renders one card, is not reported, and settles the recovery as superseded', async () => {
    vi.useFakeTimers()
    try {
      const rest = parkedOnApprovalRest()
      const { source, emit, status } = fakeEvents()
      const session = useAgentSession({ rest, events: source })
      session.start()
      status(true)

      await session.sendMessage('go')
      status(false)
      status(true)
      await vi.advanceTimersByTimeAsync(0)
      expect(approvalParts(session)).toHaveLength(1)
      expect(
        telemetry.trackAgentRunApprovalRecoveryAttempted
      ).toHaveBeenCalledExactlyOnceWith({
        ask_id: 'turn-1:call-1',
        turn_id: 'msg-1',
        cause: 'reconnect'
      })

      emit(runApproval('msg-1'))
      await vi.advanceTimersByTimeAsync(31_000)

      expect(approvalParts(session)).toHaveLength(1)
      expect(reportError).not.toHaveBeenCalled()
      expect(
        telemetry.trackAgentRunApprovalRecoveryOutcome
      ).toHaveBeenCalledExactlyOnceWith({
        ask_id: 'turn-1:call-1',
        turn_id: 'msg-1',
        cause: 'reconnect',
        outcome: 'superseded'
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('(g32) an ask answered elsewhere is not resurrected by a stale poll', async () => {
    vi.useFakeTimers()
    try {
      const rest = parkedOnApprovalRest()
      vi.mocked(rest.answerAsk).mockRejectedValue(
        new AgentApiError('already answered', 409, undefined)
      )
      const { source, emit, status } = fakeEvents()
      const session = useAgentSession({ rest, events: source })
      session.start()
      status(true)

      await session.sendMessage('go')
      emit(runApproval('msg-1'))
      status(false)
      await session.answerAsk('turn-1:call-1', { selected: ['run'] })
      expect(approvalParts(session)).toHaveLength(0)

      status(true)
      await vi.advanceTimersByTimeAsync(31_000)

      expect(approvalParts(session)).toHaveLength(0)
      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({ errorType: 'agent_ask_answer_unconfirmed' })
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it('records an outcome when recovery redraws a card the socket had delivered', async () => {
    vi.useFakeTimers()
    try {
      let parked = false
      const rest = fakeRest({
        getMessages: vi.fn(async (): Promise<AgentMessages> => [
          historyRow(1, 'user', 'msg-1', 'go'),
          parked ? parkedRow() : unparkedRow()
        ])
      })
      const { source, emit, status } = fakeEvents()
      const session = useAgentSession({ rest, events: source })
      session.start()
      status(true)
      await session.sendMessage('go')
      emit(runApproval('msg-1'))

      status(false)
      status(true)
      await vi.advanceTimersByTimeAsync(31_000)
      expect(approvalParts(session)).toHaveLength(0)

      parked = true
      status(false)
      status(true)
      await vi.advanceTimersByTimeAsync(31_000)

      expect(approvalParts(session)).toHaveLength(1)
      expect(
        telemetry.trackAgentRunApprovalRecoveryAttempted
      ).toHaveBeenCalledOnce()
      expect(
        telemetry.trackAgentRunApprovalRecoveryOutcome
      ).toHaveBeenCalledExactlyOnceWith({
        ask_id: 'turn-1:call-1',
        turn_id: 'msg-1',
        cause: 'reconnect',
        outcome: 'restored'
      })
      expect(reportError).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('records the outcome when the panel closes before the delayed recovery report', async () => {
    vi.useFakeTimers()
    try {
      const rest = parkedOnApprovalRest()
      const { source, status } = fakeEvents()
      const session = useAgentSession({ rest, events: source })
      session.start()
      status(true)
      await session.sendMessage('go')

      status(false)
      status(true)
      await vi.advanceTimersByTimeAsync(0)
      expect(approvalParts(session)).toHaveLength(1)
      session.stop()
      await vi.advanceTimersByTimeAsync(31_000)

      expect(
        telemetry.trackAgentRunApprovalRecoveryOutcome
      ).toHaveBeenCalledExactlyOnceWith({
        ask_id: 'turn-1:call-1',
        turn_id: 'msg-1',
        cause: 'reconnect',
        outcome: 'restored'
      })
      expect(reportError).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  const hydrateThenPark = async () => {
    const userRow = historyRow(1, 'user', 'turn-h', 'go')
    const assistantRow = {
      ...historyRow(2, 'assistant', 'turn-h', '', 'row-h'),
      content: {},
      status: 'streaming' as const
    }
    const getMessages = vi
      .fn<() => Promise<AgentMessages>>()
      .mockResolvedValueOnce([userRow, assistantRow])
      .mockResolvedValue([
        userRow,
        {
          ...assistantRow,
          pending_ask: { ...PARKED_ASK, message_id: 'row-h' }
        }
      ])
    const events = fakeEvents()
    localStorage.setItem(StorageKeys.agentThread('personal'), 'th-1')
    const session = useAgentSession({
      rest: fakeRest({ getMessages }),
      events: events.source
    })
    session.start()
    events.status(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(
      telemetry.trackAgentRunApprovalRecoveryAttempted
    ).toHaveBeenCalledExactlyOnceWith({
      ask_id: 'turn-1:call-1',
      turn_id: 'turn-h',
      cause: 'hydrate'
    })
    return { session, getMessages, ...events }
  }

  it.for(['grace elapses', 'panel closes'] as const)(
    'keeps the attempt turn id on a restored outcome when the turn settles before the %s',
    async (ending) => {
      vi.useFakeTimers()
      try {
        const { session, emit } = await hydrateThenPark()
        expect(approvalParts(session)).toHaveLength(1)

        emit(done('row-h'))
        if (ending === 'panel closes') session.stop()
        await vi.advanceTimersByTimeAsync(2_001)

        expect(
          telemetry.trackAgentRunApprovalRecoveryOutcome
        ).toHaveBeenCalledExactlyOnceWith({
          ask_id: 'turn-1:call-1',
          turn_id: 'turn-h',
          cause: 'hydrate',
          outcome: 'restored'
        })
      } finally {
        vi.useRealTimers()
      }
    }
  )

  it('keeps one restored outcome under the attempt cause when a reconnect redraws the card before a late frame', async () => {
    vi.useFakeTimers()
    try {
      const { session, emit, status } = await hydrateThenPark()
      useAgentConversationStore().retireAsk(
        'turn-1:call-1',
        { status: 'retired' },
        'th-1',
        false
      )
      expect(approvalParts(session)).toHaveLength(0)

      status(false)
      status(true)
      await vi.advanceTimersByTimeAsync(1_000)
      expect(approvalParts(session)).toHaveLength(1)
      emit(runApproval('row-h'))
      await vi.advanceTimersByTimeAsync(31_000)

      expect(
        telemetry.trackAgentRunApprovalRecoveryOutcome
      ).toHaveBeenCalledExactlyOnceWith({
        ask_id: 'turn-1:call-1',
        turn_id: 'turn-h',
        cause: 'hydrate',
        outcome: 'restored'
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it.for([
    {
      name: 'the user deletes the chat',
      remove: ({ session }: Awaited<ReturnType<typeof hydrateThenPark>>) => {
        session.discardThread('th-1')
      }
    },
    {
      name: 'the server no longer has the chat',
      remove: ({
        getMessages,
        status
      }: Awaited<ReturnType<typeof hydrateThenPark>>) => {
        getMessages.mockRejectedValue(new AgentApiError('gone', 404, undefined))
        status(false)
        status(true)
      }
    }
  ])(
    'records an abandoned outcome when $name before the delayed recovery report',
    async ({ remove }) => {
      vi.useFakeTimers()
      try {
        remove(await hydrateThenPark())
        await vi.advanceTimersByTimeAsync(31_000)

        expect(
          telemetry.trackAgentRunApprovalRecoveryOutcome
        ).toHaveBeenCalledExactlyOnceWith({
          ask_id: 'turn-1:call-1',
          turn_id: 'turn-h',
          cause: 'hydrate',
          outcome: 'abandoned'
        })
        expect(reportError).not.toHaveBeenCalled()
      } finally {
        vi.useRealTimers()
      }
    }
  )

  it('reports a skipped retired ask once, apart from attempts and outcomes', async () => {
    vi.useFakeTimers()
    try {
      const rest = parkedOnApprovalRest()
      const { source, status } = fakeEvents()
      const session = useAgentSession({ rest, events: source })
      session.start()
      status(true)
      await session.sendMessage('go')
      useAgentConversationStore().retireAsk(
        'turn-1:call-1',
        { status: 'retired' },
        'th-1'
      )

      status(false)
      status(true)
      await vi.advanceTimersByTimeAsync(31_000)

      expect(
        telemetry.trackAgentRunApprovalRecoverySkipped
      ).toHaveBeenCalledExactlyOnceWith({
        ask_id: 'turn-1:call-1',
        turn_id: 'msg-1',
        cause: 'reconnect',
        reason: 'retired'
      })
      expect(
        telemetry.trackAgentRunApprovalRecoveryAttempted
      ).not.toHaveBeenCalled()
      expect(
        telemetry.trackAgentRunApprovalRecoveryOutcome
      ).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps a provisional retirement suppressed until polling confirms it pending', async () => {
    vi.useFakeTimers()
    try {
      const rest = parkedOnApprovalRest()
      const { source, status } = fakeEvents()
      const session = useAgentSession({ rest, events: source })
      session.start()
      status(true)
      await session.sendMessage('go')
      useAgentConversationStore().retireAsk(
        'turn-1:call-1',
        { status: 'retired' },
        'th-1',
        false
      )

      status(false)
      status(true)
      await vi.advanceTimersByTimeAsync(0)

      expect(approvalParts(session)).toHaveLength(0)
      expect(
        telemetry.trackAgentRunApprovalRecoveryOutcome
      ).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  // The 409 branch resolves the ask straight on the store, so the ledger only
  // learns of a hydrated card's ask from `answerAsk` itself. Without that the
  // next poll, whose row still carries the ask the server has not cleared yet,
  // would draw the card back over a reply the user had already released.
  it('(g33) answering a hydrated ask keeps a stale poll from drawing it again', async () => {
    vi.useFakeTimers()
    try {
      const rest = fakeRest({
        getMessages: vi.fn(async (): Promise<AgentMessages> => [
          historyRow(1, 'user', 'msg-1', 'go'),
          parkedRow()
        ])
      })
      vi.mocked(rest.answerAsk).mockRejectedValue(
        new AgentApiError('already answered', 409, undefined)
      )
      const { source, status } = fakeEvents()
      localStorage.setItem(StorageKeys.agentThread('personal'), 'th-1')
      const session = useAgentSession({ rest, events: source })
      session.start()
      status(true)
      await vi.advanceTimersByTimeAsync(0)
      expect(approvalParts(session)).toHaveLength(1)

      status(false)
      await session.answerAsk('turn-1:call-1', { selected: ['run'] })
      expect(approvalParts(session)).toHaveLength(0)

      await vi.advanceTimersByTimeAsync(31_000)

      expect(approvalParts(session)).toHaveLength(0)
      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({ errorType: 'agent_ask_answer_unconfirmed' })
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it('(g37) an uncertain hydrated answer keeps a stale poll from restoring its card', async () => {
    vi.useFakeTimers()
    try {
      let resolveStalePoll: ((history: AgentMessages) => void) | undefined
      const rest = fakeRest({
        getMessages: vi
          .fn<AgentRestClient['getMessages']>()
          .mockResolvedValueOnce([
            historyRow(1, 'user', 'msg-1', 'go'),
            parkedRow()
          ])
          .mockImplementationOnce(
            () =>
              new Promise<AgentMessages>((resolve) => {
                resolveStalePoll = resolve
              })
          ),
        answerAsk: vi
          .fn<AgentRestClient['answerAsk']>()
          .mockRejectedValue(new AgentApiError('backend blip', 500, undefined))
      })
      const { source, status } = fakeEvents()
      localStorage.setItem(StorageKeys.agentThread('personal'), 'th-1')
      const session = useAgentSession({ rest, events: source })
      session.start()
      status(true)
      await vi.advanceTimersByTimeAsync(0)
      expect(approvalParts(session)).toHaveLength(1)
      await vi.waitFor(() => expect(rest.getMessages).toHaveBeenCalledTimes(2))

      const answered = session.answerAsk('turn-1:call-1', {
        selected: ['run']
      })
      await vi.advanceTimersByTimeAsync(5_000)
      await answered
      expect(approvalParts(session)).toHaveLength(0)

      resolveStalePoll?.([historyRow(1, 'user', 'msg-1', 'go'), parkedRow()])
      await vi.advanceTimersByTimeAsync(0)

      expect(approvalParts(session)).toHaveLength(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it.for([false, true])(
    'keeps an approval retired after history churn when its card was shown: %s',
    async (showCard) => {
      vi.useFakeTimers()
      try {
        const rest = fakeRest({
          getMessages: vi.fn(async (): Promise<AgentMessages> => [
            historyRow(1, 'user', 'msg-1', 'go'),
            parkedRow()
          ])
        })
        const { source, emit, status } = fakeEvents()
        const session = useAgentSession({ rest, events: source })
        session.start({ restore: false })
        status(true)
        await session.sendMessage('go')
        if (showCard) {
          emit(runApproval('msg-1'))
          expect(approvalParts(session)).toHaveLength(1)
        }
        emit(askResolved('msg-1', 'turn-1:call-1', ['run']))

        for (let index = 0; index < 128; index++)
          emit(askResolved('msg-1', `turn-1:other-${index}`, ['run']))
        status(false)
        status(true)
        await vi.advanceTimersByTimeAsync(3_001)
        emit(runApproval('msg-1'))

        expect(approvalParts(session)).toHaveLength(0)
      } finally {
        vi.useRealTimers()
      }
    }
  )

  it('(g39) a 202 cannot silently confirm which answer won for a recovered card', async () => {
    const { source, emit, status } = fakeEvents()
    const session = useAgentSession({ rest: fakeRest(), events: source })
    session.start()
    status(true)
    await session.sendMessage('go')
    emit(runApproval('msg-1'))
    status(false)

    await session.answerAsk('turn-1:call-1', { selected: ['run'] })

    expect(reportError).toHaveBeenCalledWith(expect.any(Error), {
      surface: 'agent',
      errorType: 'agent_ask_answer_winner_unconfirmed'
    })
    expect(session.notices.value).toHaveLength(1)
  })

  it('(g39b) a drop and reconnect during the POST cannot silently confirm which answer won', async () => {
    let accept: (receipt: AgentAnswerAccepted) => void = () => {}
    const rest = fakeRest({
      answerAsk: vi.fn(
        () =>
          new Promise<AgentAnswerAccepted>((resolve) => {
            accept = resolve
          })
      )
    })
    const { source, emit, status } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()
    status(true)
    await session.sendMessage('go')
    emit(runApproval('msg-1'))

    const answered = session.answerAsk('turn-1:call-1', { selected: ['run'] })
    status(false)
    status(true)
    accept({ status: 'answered', selected: [] })
    await answered

    expect(reportError).toHaveBeenCalledWith(expect.any(Error), {
      surface: 'agent',
      errorType: 'agent_ask_answer_winner_unconfirmed'
    })
    expect(session.notices.value).toEqual([
      {
        level: 'error',
        text: enMessages.agent.runApproval.answerAcceptedUnconfirmed
      }
    ])
  })

  it('(g39c) a first open during the POST tracks the accepted answer instead of reporting it', async () => {
    let accept: (receipt: AgentAnswerAccepted) => void = () => {}
    const rest = fakeRest({
      answerAsk: vi.fn(
        () =>
          new Promise<AgentAnswerAccepted>((resolve) => {
            accept = resolve
          })
      )
    })
    const { source, emit, status } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()
    await session.sendMessage('go')
    emit(runApproval('msg-1'))

    const answered = session.answerAsk('turn-1:call-1', { selected: ['run'] })
    status(true)
    accept({ status: 'answered', selected: [] })
    await answered

    expect(session.notices.value).toEqual([])

    status(false)

    expect(session.notices.value).toEqual([
      {
        level: 'error',
        text: enMessages.agent.runApproval.answerAcceptedUnconfirmed
      }
    ])
  })

  it('(g39d) turn completion preserves an unresolved accepted-answer report', async () => {
    vi.useFakeTimers()
    try {
      const { source, emit, status } = fakeEvents()
      const session = useAgentSession({ rest: fakeRest(), events: source })
      session.start()
      status(true)
      await session.sendMessage('go')
      emit(runApproval('msg-1'))

      await session.answerAsk('turn-1:call-1', { selected: ['run'] })
      emit(done('msg-1'))
      await vi.advanceTimersByTimeAsync(15_000)

      expect(reportError).toHaveBeenCalledWith(expect.any(Error), {
        surface: 'agent',
        errorType: 'agent_ask_answer_winner_unconfirmed'
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('(g39e) an expired answer from another chat reports without showing there', async () => {
    vi.useFakeTimers()
    try {
      const { source, emit, status } = fakeEvents()
      const session = useAgentSession({ rest: fakeRest(), events: source })
      session.start()
      status(true)
      await session.sendMessage('go')
      emit(runApproval('msg-1'))

      await session.answerAsk('turn-1:call-1', { selected: ['run'] })
      session.newChat()
      await vi.advanceTimersByTimeAsync(15_000)

      expect(reportError).toHaveBeenCalledWith(expect.any(Error), {
        surface: 'agent',
        errorType: 'agent_ask_answer_winner_unconfirmed'
      })
      expect(session.notices.value).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it('(g39f) an offline answer from another chat reports without showing there', async () => {
    const { source, emit, status } = fakeEvents()
    const session = useAgentSession({ rest: fakeRest(), events: source })
    session.start()
    status(true)
    await session.sendMessage('go')
    emit(runApproval('msg-1'))

    await session.answerAsk('turn-1:call-1', { selected: ['run'] })
    session.newChat()
    status(false)

    expect(reportError).toHaveBeenCalledWith(expect.any(Error), {
      surface: 'agent',
      errorType: 'agent_ask_answer_winner_unconfirmed'
    })
    expect(session.notices.value).toEqual([])
  })

  it('(g39g) a channel-lost receipt after switching chats does not show there', async () => {
    let accept: (receipt: AgentAnswerAccepted) => void = () => {}
    const rest = fakeRest({
      answerAsk: vi.fn(
        () =>
          new Promise<AgentAnswerAccepted>((resolve) => {
            accept = resolve
          })
      )
    })
    const { source, emit, status } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()
    status(true)
    await session.sendMessage('go')
    emit(runApproval('msg-1'))

    const answering = session.answerAsk('turn-1:call-1', {
      selected: ['run']
    })
    status(false)
    session.newChat()
    accept({ status: 'answered', selected: [] })
    await answering

    expect(reportError).toHaveBeenCalledWith(expect.any(Error), {
      surface: 'agent',
      errorType: 'agent_ask_answer_winner_unconfirmed'
    })
    expect(session.notices.value).toEqual([])
  })

  it('(g38) a remount does not restore an ask the prior session retired', async () => {
    vi.useFakeTimers()
    try {
      const rest = parkedOnApprovalRest()
      vi.mocked(rest.answerAsk).mockRejectedValue(
        new AgentApiError('already answered', 409, undefined)
      )
      const firstEvents = fakeEvents()
      localStorage.setItem(StorageKeys.agentThread('personal'), 'th-1')
      const first = useAgentSession({ rest, events: firstEvents.source })
      first.start()
      firstEvents.status(true)
      await vi.advanceTimersByTimeAsync(0)
      expect(approvalParts(first)).toHaveLength(1)

      await first.answerAsk('turn-1:call-1', { selected: ['run'] })
      first.stop()

      const secondEvents = fakeEvents()
      const second = useAgentSession({ rest, events: secondEvents.source })
      second.start()
      secondEvents.status(true)
      await vi.advanceTimersByTimeAsync(31_000)

      expect(approvalParts(second)).toHaveLength(0)
      expect(
        telemetry.trackAgentRunApprovalRecoveryAttempted
      ).not.toHaveBeenCalled()
      expect(
        telemetry.trackAgentRunApprovalRecoveryOutcome
      ).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('(g38a) an initially offline remount reports a deferred conflict', async () => {
    const rest = parkedOnApprovalRest()
    vi.mocked(rest.answerAsk).mockRejectedValue(
      new AgentApiError('already answered', 409, undefined)
    )
    const firstEvents = fakeEvents()
    localStorage.setItem(StorageKeys.agentThread('personal'), 'th-1')
    const first = useAgentSession({ rest, events: firstEvents.source })
    first.start()
    firstEvents.status(true)
    await vi.advanceTimersByTimeAsync(0)
    await first.answerAsk('turn-1:call-1', { selected: ['run'] })
    first.stop()

    const secondEvents = fakeEvents()
    const second = useAgentSession({ rest, events: secondEvents.source })
    second.start({ restore: false })
    secondEvents.status(false)

    expect(reportError).toHaveBeenCalledWith(expect.any(Error), {
      surface: 'agent',
      errorType: 'agent_ask_answer_unconfirmed'
    })
    expect(second.notices.value).toEqual([
      { level: 'error', text: enMessages.agent.runApproval.answerUncertain }
    ])
    expect(second.answeringAskIds.value.has('turn-1:call-1')).toBe(false)
  })

  // The same lag `(g33)` describes, read from the other side: the server
  // clears `pending_ask` behind the answer, so a row it has already closed can
  // still be carrying a spent one. A later row keeps the turn open, so
  // recovery still polls -- and must take the ask only from the open row, or
  // the turn's own closed row resurrects a card nobody can answer. The
  // hydrate path is already gated this way (`applyAssistantRow`).
  it('(g36) a closed row still carrying a spent ask does not restore a card', async () => {
    vi.useFakeTimers()
    try {
      const rest = fakeRest({
        getMessages: vi.fn(async (): Promise<AgentMessages> => [
          historyRow(1, 'user', 'msg-1', 'go'),
          {
            ...parkedRow(),
            status: 'interrupted'
          },
          {
            ...historyRow(3, 'assistant', 'msg-1', '', 'row-3'),
            content: {},
            status: 'streaming'
          }
        ])
      })
      const { source, emit, status } = fakeEvents()
      const session = useAgentSession({ rest, events: source })
      session.start()
      status(true)

      await session.sendMessage('go')
      emit(delta('msg-1', 'partial'))

      status(false)
      status(true)
      await vi.advanceTimersByTimeAsync(31_000)

      expect(approvalParts(session)).toHaveLength(0)
      expect(reportError).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  // A frame published while the first history fetch is still in flight has no
  // turn in memory to reach: `ingest` drops it. Recovery is the only thing
  // left that can draw the card, so the drop must not be recorded as a
  // delivery.
  it('(g34) a frame the store could not route yet is still restored by recovery', async () => {
    vi.useFakeTimers()
    try {
      let releaseHistory = (): void => {}
      const history = new Promise<void>((resolve) => {
        releaseHistory = resolve
      })
      let served = 0
      const rest = fakeRest({
        getMessages: vi.fn(async (): Promise<AgentMessages> => {
          // The first response is the one that predates the ask row, so
          // hydration has nothing to draw the card from.
          if (served++ === 0) {
            await history
            return [historyRow(1, 'user', 'msg-1', 'go'), unparkedRow()]
          }
          return [historyRow(1, 'user', 'msg-1', 'go'), parkedRow()]
        }),
        answerAsk: vi
          .fn<AgentRestClient['answerAsk']>()
          .mockRejectedValue(
            new AgentApiError('already answered', 409, undefined)
          )
      })
      const { source, status } = fakeEvents()
      localStorage.setItem(StorageKeys.agentThread('personal'), 'th-1')
      const session = useAgentSession({ rest, events: source })
      useAgentConversationStore().ingest(
        zAgentWsEvent.parse(runApproval('msg-1'))
      )
      session.start()
      status(true)

      expect(session.entries.value).toHaveLength(0)

      releaseHistory()
      await vi.advanceTimersByTimeAsync(31_000)

      expect(approvalParts(session)).toHaveLength(1)
      status(false)
      await session.answerAsk('turn-1:call-1', { selected: ['run'] })
      expect(session.notices.value).toEqual([
        {
          level: 'error',
          text: enMessages.agent.runApproval.answerUncertain
        }
      ])
    } finally {
      vi.useRealTimers()
    }
  })

  it('(g35) a drop while a hydrate job is polling files the ask as a lost frame', async () => {
    vi.useFakeTimers()
    try {
      // The row parks only once the socket is down, so the hydrate job's own
      // polls see nothing and the restore can only come from the reconnect
      // job that takes it over. Keyed on the drop rather than on a call count
      // because hydrate and its first poll share the 0ms head of the schedule.
      let parked = false
      const rest = fakeRest({
        getMessages: vi.fn(async (): Promise<AgentMessages> => [
          historyRow(1, 'user', 'msg-1', 'go'),
          parked ? parkedRow() : unparkedRow()
        ])
      })
      const { source, status } = fakeEvents()
      localStorage.setItem(StorageKeys.agentThread('personal'), 'th-1')
      const session = useAgentSession({ rest, events: source })
      session.start()
      status(true)
      await vi.advanceTimersByTimeAsync(0)
      expect(approvalParts(session)).toHaveLength(0)

      parked = true
      status(false)
      status(true)
      await vi.advanceTimersByTimeAsync(31_000)

      expect(approvalParts(session)).toHaveLength(1)
      expect(reportError).toHaveBeenCalledExactlyOnceWith(
        expect.any(Error),
        expect.objectContaining({
          level: 'warning',
          tags: expect.objectContaining({ recovery_cause: 'reconnect' })
        })
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it('retries when the last recovery poll protects a different shown approval', async () => {
    vi.useFakeTimers()
    try {
      const newAskId = 'turn-1:call-2'
      const snapshot: AgentMessages = [
        historyRow(1, 'user', 'msg-1', 'go'),
        { ...parkedRow(), pending_ask: { ...PARKED_ASK, ask_id: newAskId } }
      ]
      let finishFirstSuccessfulRead: (rows: AgentMessages) => void = () => {}
      const firstSuccessfulRead = new Promise<AgentMessages>((resolve) => {
        finishFirstSuccessfulRead = resolve
      })
      const getMessages = vi.fn(async () => snapshot)
      for (let index = 0; index < 4; index++)
        getMessages.mockRejectedValueOnce(new Error('temporarily unavailable'))
      getMessages.mockReturnValueOnce(firstSuccessfulRead)
      const { source, status, emit } = fakeEvents()
      const session = useAgentSession({
        rest: fakeRest({ getMessages }),
        events: source
      })
      session.start({ restore: false })
      status(true)
      await session.sendMessage('go')
      status(false)
      status(true)
      await vi.advanceTimersByTimeAsync(15_001)
      expect(getMessages).toHaveBeenCalledTimes(5)
      emit(runApproval('msg-1'))
      finishFirstSuccessfulRead(snapshot)
      await vi.advanceTimersByTimeAsync(18_000)

      expect(getMessages.mock.calls.length).toBeGreaterThan(6)
      expect(approvalParts(session).map((part) => part.askId)).toEqual([
        newAskId
      ])
    } finally {
      vi.useRealTimers()
    }
  })

  it('defers a confirmed approval and recovers it after the previous answer outlasts recovery', async () => {
    vi.useFakeTimers()
    try {
      const newAskId = 'turn-1:call-2'
      let finishAnswer: (receipt: AgentAnswerReceipt) => void = () => {}
      const rest = fakeRest({
        answerAsk: vi.fn(
          () =>
            new Promise<AgentAnswerReceipt>((resolve) => {
              finishAnswer = resolve
            })
        ),
        getMessages: vi.fn(async (): Promise<AgentMessages> => [
          historyRow(1, 'user', 'msg-1', 'go'),
          {
            ...parkedRow(),
            pending_ask: { ...PARKED_ASK, ask_id: newAskId }
          }
        ])
      })
      const { source, emit, status } = fakeEvents()
      const session = useAgentSession({ rest, events: source })
      session.start({ restore: false })
      status(true)
      await session.sendMessage('go')
      emit(runApproval('msg-1'))

      const answering = session.answerAsk('turn-1:call-1', {
        selected: ['run']
      })
      status(false)
      status(true)
      await vi.advanceTimersByTimeAsync(125_000)
      const readsBeforeAnswer = vi.mocked(rest.getMessages).mock.calls.length
      await vi.advanceTimersByTimeAsync(10_000)
      expect(rest.getMessages).toHaveBeenCalledTimes(readsBeforeAnswer)

      expect(approvalParts(session).map((part) => part.askId)).toEqual([
        'turn-1:call-1'
      ])
      finishAnswer({ status: 'answered', selected: ['run'] })
      await answering
      await vi.advanceTimersByTimeAsync(0)
      expect(vi.mocked(rest.getMessages).mock.calls.length).toBeGreaterThan(
        readsBeforeAnswer
      )
      await vi.advanceTimersByTimeAsync(32_000)
      expect(approvalParts(session).map((part) => part.askId)).toContain(
        newAskId
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it('recovers a replacement first seen on the final retry after the earlier answer grace period', async () => {
    vi.useFakeTimers()
    try {
      const askId = 'turn-1:call-1'
      const newAskId = 'turn-1:call-2'
      let reads = 0
      const rest = fakeRest({
        getMessages: vi.fn(async (): Promise<AgentMessages> => {
          reads++
          if (reads === 6) throw new Error('temporarily unavailable')
          return [
            historyRow(1, 'user', 'msg-1', 'go'),
            {
              ...parkedRow(),
              pending_ask: {
                ...PARKED_ASK,
                ask_id: reads >= 12 ? newAskId : askId
              }
            }
          ]
        })
      })
      const { source, emit, status } = fakeEvents()
      const session = useAgentSession({ rest, events: source })
      session.start({ restore: false })
      status(true)
      await session.sendMessage('go')
      emit(runApproval('msg-1'))
      status(false)
      status(true)
      await vi.advanceTimersByTimeAsync(60_000)
      await expect(
        session.answerAsk(askId, { selected: ['run'] })
      ).resolves.toBe(true)
      await vi.advanceTimersByTimeAsync(2_001)

      expect(reads).toBe(12)
      expect(approvalParts(session).map((part) => part.askId)).toEqual([askId])
      await vi.advanceTimersByTimeAsync(15_000)

      expect(reads).toBeGreaterThan(12)
      expect(approvalParts(session).map((part) => part.askId)).toEqual([
        newAskId
      ])
    } finally {
      vi.useRealTimers()
    }
  })

  it('(g40) recovery replaces a stale approval with the row current ask', async () => {
    vi.useFakeTimers()
    try {
      const currentAskId = 'turn-1:call-2'
      const rest = fakeRest({
        getMessages: vi.fn(async (): Promise<AgentMessages> => [
          historyRow(1, 'user', 'msg-1', 'go'),
          {
            ...parkedRow(),
            pending_ask: { ...PARKED_ASK, ask_id: currentAskId }
          }
        ])
      })
      const { source, emit, status } = fakeEvents()
      const session = useAgentSession({ rest, events: source })
      session.start({ restore: false })
      status(true)
      await session.sendMessage('go')
      emit(runApproval('msg-1'))

      status(false)
      status(true)
      await vi.advanceTimersByTimeAsync(0)
      expect(approvalParts(session).map((part) => part.askId)).toEqual([
        'turn-1:call-1'
      ])

      await vi.advanceTimersByTimeAsync(3_000)

      expect(approvalParts(session).map((part) => part.askId)).toEqual([
        currentAskId
      ])
    } finally {
      vi.useRealTimers()
    }
  })

  it('(g46) a confirmed row with no pending ask retires a stale approval', async () => {
    vi.useFakeTimers()
    try {
      const rest = fakeRest({
        getMessages: vi.fn(async (): Promise<AgentMessages> => [
          historyRow(1, 'user', 'msg-1', 'go'),
          unparkedRow()
        ])
      })
      const { source, emit, status } = fakeEvents()
      const session = useAgentSession({ rest, events: source })
      session.start({ restore: false })
      status(true)
      await session.sendMessage('go')
      emit(runApproval('msg-1'))

      status(false)
      status(true)
      await vi.advanceTimersByTimeAsync(3_000)

      expect(approvalParts(session)).toHaveLength(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('(g46b) a restored ask loses snapshot protection after confirmed omission', async () => {
    vi.useFakeTimers()
    try {
      const getMessages = vi
        .fn<() => Promise<AgentMessages>>()
        .mockResolvedValueOnce([
          historyRow(1, 'user', 'msg-1', 'go'),
          parkedRow()
        ])
        .mockResolvedValue([
          historyRow(1, 'user', 'msg-1', 'go'),
          unparkedRow()
        ])
      const { source, status } = fakeEvents()
      const session = useAgentSession({
        rest: fakeRest({ getMessages }),
        events: source
      })
      session.start({ restore: false })
      status(true)
      await session.sendMessage('go')

      status(false)
      status(true)
      await vi.advanceTimersByTimeAsync(0)
      expect(approvalParts(session)).toHaveLength(1)

      await vi.advanceTimersByTimeAsync(3_001)
      expect(approvalParts(session)).toHaveLength(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('(g46c) a mid-recovery delivery loses protection after confirmed omission', async () => {
    vi.useFakeTimers()
    try {
      const rest = fakeRest({
        getMessages: vi.fn(async (): Promise<AgentMessages> => [
          historyRow(1, 'user', 'msg-1', 'go'),
          unparkedRow()
        ])
      })
      const { source, emit, status } = fakeEvents()
      const session = useAgentSession({ rest, events: source })
      session.start({ restore: false })
      status(true)
      await session.sendMessage('go')

      status(false)
      status(true)
      await vi.advanceTimersByTimeAsync(0)
      emit(runApproval('msg-1'))
      expect(approvalParts(session)).toHaveLength(1)

      await vi.advanceTimersByTimeAsync(3_001)
      expect(approvalParts(session)).toHaveLength(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('(g47) a delayed duplicate frame cannot redraw a confirmed-stale approval', async () => {
    vi.useFakeTimers()
    try {
      const rest = fakeRest({
        getMessages: vi.fn(async (): Promise<AgentMessages> => [
          historyRow(1, 'user', 'msg-1', 'go'),
          unparkedRow()
        ])
      })
      const { source, emit, status } = fakeEvents()
      const session = useAgentSession({ rest, events: source })
      session.start({ restore: false })
      status(true)
      await session.sendMessage('go')
      emit(runApproval('msg-1'))

      status(false)
      status(true)
      await vi.advanceTimersByTimeAsync(3_001)
      expect(approvalParts(session)).toHaveLength(0)
      expect(
        useAgentConversationStore().isAskRetired('turn-1:call-1', 'th-1')
      ).toBe(true)
      expect(
        useAgentConversationStore().isAskPermanentlyRetired(
          'turn-1:call-1',
          'th-1'
        )
      ).toBe(false)

      emit(runApproval('msg-1'))
      expect(approvalParts(session)).toHaveLength(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('(g41) a missing turn row cannot retire a live approval', async () => {
    vi.useFakeTimers()
    try {
      const rest = fakeRest({
        getMessages: vi.fn(async (): Promise<AgentMessages> => [
          historyRow(1, 'user', 'msg-1', 'go')
        ])
      })
      const { source, emit, status } = fakeEvents()
      const session = useAgentSession({ rest, events: source })
      session.start({ restore: false })
      status(true)
      await session.sendMessage('go')
      emit(runApproval('msg-1'))

      status(false)
      status(true)
      await vi.advanceTimersByTimeAsync(31_000)

      expect(approvalParts(session)).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('(g42) a newer terminal row retires an older pending approval', async () => {
    vi.useFakeTimers()
    try {
      const rest = fakeRest({
        getMessages: vi.fn(async (): Promise<AgentMessages> => [
          historyRow(1, 'user', 'msg-1', 'go'),
          parkedRow(),
          {
            ...historyRow(3, 'assistant', 'msg-1', 'done', 'row-3'),
            status: 'complete'
          }
        ])
      })
      const { source, emit, status } = fakeEvents()
      const session = useAgentSession({ rest, events: source })
      session.start({ restore: false })
      status(true)
      await session.sendMessage('go')
      emit(runApproval('msg-1'))

      status(false)
      status(true)
      await vi.advanceTimersByTimeAsync(0)

      expect(session.isStreaming.value).toBe(false)
      expect(approvalParts(session)).toHaveLength(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('(g43) a confirmed current ask clears reconnect-only answer warnings', async () => {
    vi.useFakeTimers()
    try {
      const rest = parkedOnApprovalRest()
      const { source, emit, status } = fakeEvents()
      const session = useAgentSession({ rest, events: source })
      session.start({ restore: false })
      status(true)
      await session.sendMessage('go')
      emit(runApproval('msg-1'))

      status(false)
      status(true)
      await vi.advanceTimersByTimeAsync(0)
      emit(runApproval('msg-1'))
      await session.answerAsk('turn-1:call-1', { selected: ['run'] })

      expect(session.notices.value).toHaveLength(0)
      expect(reportError).not.toHaveBeenCalledWith(expect.any(Error), {
        surface: 'agent',
        errorType: 'agent_ask_answer_unconfirmed'
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('(g44) a restored approval answered on a live socket is not uncertain', async () => {
    vi.useFakeTimers()
    try {
      const rest = parkedOnApprovalRest()
      const { source, status } = fakeEvents()
      const session = useAgentSession({ rest, events: source })
      session.start({ restore: false })
      status(true)
      await session.sendMessage('go')

      status(false)
      status(true)
      await vi.advanceTimersByTimeAsync(3_000)
      await session.answerAsk('turn-1:call-1', { selected: ['run'] })

      expect(reportError).not.toHaveBeenCalledWith(expect.any(Error), {
        surface: 'agent',
        errorType: 'agent_ask_answer_unconfirmed'
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it.for([
    { earlierStatus: 'streaming', restored: true },
    { earlierStatus: 'complete', restored: false },
    { earlierStatus: 'interrupted', restored: false },
    { earlierStatus: 'error', restored: false }
  ] as const)(
    '(g45) recovery considers earlier approvals after a $earlierStatus row',
    async ({ earlierStatus, restored }) => {
      vi.useFakeTimers()
      try {
        const rest = fakeRest({
          getMessages: vi.fn(async (): Promise<AgentMessages> => [
            historyRow(1, 'user', 'msg-1', 'go'),
            parkedRow(),
            {
              ...historyRow(3, 'assistant', 'msg-1', '', 'row-3'),
              content: {},
              status: earlierStatus
            },
            {
              ...historyRow(4, 'assistant', 'msg-1', '', 'row-4'),
              content: {},
              status: 'streaming'
            }
          ])
        })
        const { source, status } = fakeEvents()
        const session = useAgentSession({ rest, events: source })
        session.start({ restore: false })
        status(true)
        await session.sendMessage('go')

        status(false)
        status(true)
        await vi.advanceTimersByTimeAsync(0)

        expect(approvalParts(session).map((part) => part.askId)).toEqual(
          restored ? ['turn-1:call-1'] : []
        )
      } finally {
        vi.useRealTimers()
      }
    }
  )

  it('(g31) an ask the server parks during a hydrate fetch is restored as a warning', async () => {
    vi.useFakeTimers()
    try {
      const getMessages = vi
        .fn<() => Promise<AgentMessages>>()
        .mockResolvedValueOnce([
          historyRow(1, 'user', 'msg-1', 'go'),
          unparkedRow()
        ])
        .mockResolvedValue([historyRow(1, 'user', 'msg-1', 'go'), parkedRow()])
      const rest = fakeRest({ getMessages })
      const { source, status } = fakeEvents()
      localStorage.setItem(StorageKeys.agentThread('personal'), 'th-1')
      const session = useAgentSession({ rest, events: source })
      session.start()
      status(true)

      // Hydrate and its first recovery poll share the 0ms head of the
      // schedule, so the restore lands in the same tick as the hydrate that
      // missed the ask -- and it is filed as the benign publish race, not as
      // a lost frame, because no socket ever dropped here.
      await vi.advanceTimersByTimeAsync(0)

      expect(approvalParts(session)).toHaveLength(1)
      expect(reportError).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(2_001)
      expect(reportError).toHaveBeenCalledExactlyOnceWith(
        expect.any(Error),
        expect.objectContaining({
          errorType: 'failure_delivering_agent_approval_ask',
          level: 'warning',
          tags: expect.objectContaining({ recovery_cause: 'hydrate' })
        })
      )
      expect(
        telemetry.trackAgentRunApprovalRecoveryAttempted
      ).toHaveBeenCalledExactlyOnceWith({
        ask_id: 'turn-1:call-1',
        turn_id: 'msg-1',
        cause: 'hydrate'
      })
      expect(
        telemetry.trackAgentRunApprovalRecoveryOutcome
      ).toHaveBeenCalledExactlyOnceWith({
        ask_id: 'turn-1:call-1',
        turn_id: 'msg-1',
        cause: 'hydrate',
        outcome: 'restored'
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('(h) attachments pass through to the postMessage wire body', async () => {
    const rest = fakeRest()
    const { source } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()

    await session.sendMessage('with files', [
      { ref: 'upload_a.png', name: 'a.png', previewUrl: 'blob:a' },
      { ref: 'upload_b.png', name: 'b.png' }
    ])

    expect(rest.postMessage).toHaveBeenCalledWith('new', {
      content: 'with files',
      workflowReferences: [],
      selection: undefined,
      attachments: ['upload_a.png', 'upload_b.png']
    })
  })

  it('keeps the media URL on the sent user entry', async () => {
    const session = useAgentSession({
      rest: fakeRest(),
      events: fakeEvents().source
    })
    session.start()

    await session.sendMessage('use this', [
      {
        ref: 'clip.mp4',
        name: 'clip.mp4',
        mediaUrl: '/api/view?filename=clip.mp4&type=input'
      }
    ])

    expect(session.entries.value[0]).toMatchObject({
      role: 'user',
      attachments: [{ mediaUrl: '/api/view?filename=clip.mp4&type=input' }]
    })
  })

  it('keeps the kind and stored preview on a sent EXR', async () => {
    const session = useAgentSession({
      rest: fakeRest(),
      events: fakeEvents().source
    })
    session.start()

    await session.sendMessage('use this plate', [
      {
        ref: 'a1b2c3',
        name: 'plate.exr',
        mediaKind: 'image',
        previewUrl: '/stored-preview.png'
      }
    ])

    expect(session.entries.value[0]).toMatchObject({
      role: 'user',
      attachments: [{ kind: 'image', previewUrl: '/stored-preview.png' }]
    })
  })

  it('serializes stable attachment refs without unrelated fields', async () => {
    const { postedBody, send } = wireSend()

    await send('upscale this', [
      { ref: storedAttachmentRef, name: 'Beach photo.png' }
    ])

    const body = zAgentPostMessageRequest.parse(postedBody())
    expect(body).toMatchObject({
      content: 'upscale this',
      attachments: [storedAttachmentRef]
    })
  })

  it('(h2) tags ride as node_ids on the POST selection', async () => {
    const rest = fakeRest()
    const session = useAgentSession({ rest, events: fakeEvents().source })
    const tags: SelectedNode[] = [
      {
        id: '5',
        locatorId: createNodeLocatorId(null, toNodeId('5')),
        title: 'K'
      },
      {
        id: '6',
        locatorId: createNodeLocatorId(
          '00000000-0000-0000-0000-000000000001',
          toNodeId('6')
        ),
        address: '70/6',
        title: 'Decode'
      }
    ]
    session.start()
    await session.sendMessage('explain', undefined, tags)
    const body = vi.mocked(rest.postMessage).mock.calls[0][1]
    expect(body.selection).toEqual({ node_ids: ['5', '70/6'] })
  })

  it('(h2b) sends each copy of a repeated subgraph node by its instance address', async () => {
    const rest = fakeRest()
    const session = useAgentSession({ rest, events: fakeEvents().source })
    const locatorId = createNodeLocatorId(
      '00000000-0000-0000-0000-000000000002',
      toNodeId('1')
    )
    const tags: SelectedNode[] = [
      { id: '1', locatorId, address: '70/1', title: 'KSampler' },
      { id: '1', locatorId, address: '71/1', title: 'KSampler' },
      { id: '7', address: '10/3/7', title: 'Nested' }
    ]
    session.start()
    await session.sendMessage('explain', undefined, tags)
    const body = vi.mocked(rest.postMessage).mock.calls[0][1]
    expect(body.selection).toEqual({ node_ids: ['70/1', '71/1', '10/3/7'] })
  })

  it('(h2b) sends root nodes by their raw id and omits subgraph nodes without an instance address', async () => {
    const rest = fakeRest()
    const session = useAgentSession({ rest, events: fakeEvents().source })
    const remappedId = 'insert:0fbd38ecb13037d0b3b0ca78b8a20a5a:root:node:9'
    const tags: SelectedNode[] = [
      {
        id: '3',
        locatorId: createNodeLocatorId(null, toNodeId('3')),
        title: 'Root node'
      },
      {
        id: '3',
        locatorId: createNodeLocatorId(
          '00000000-0000-0000-0000-000000000002',
          toNodeId('3')
        ),
        title: 'Subgraph node'
      },
      {
        id: remappedId,
        locatorId: createNodeLocatorId(null, toNodeId(remappedId)),
        title: 'Inserted node'
      }
    ]
    session.start()
    await session.sendMessage('explain', undefined, tags)
    const body = vi.mocked(rest.postMessage).mock.calls[0][1]
    expect(body.selection).toEqual({ node_ids: ['3', remappedId] })
  })

  it('(h2b) identifies the workflow that owns the selected nodes', async () => {
    const rest = fakeRest()
    const session = useAgentSession({ rest, events: fakeEvents().source })
    const tags: SelectedNode[] = [{ id: '5', title: 'KSampler' }]
    session.start()

    await session.sendMessage(
      'explain',
      undefined,
      tags,
      undefined,
      () => 'wf-selected'
    )

    const body = vi.mocked(rest.postMessage).mock.calls[0][1]
    expect(body.selection).toEqual({
      node_ids: ['5'],
      workflow_id: 'wf-selected'
    })
  })

  it('sends a plain canvas selection as canvas_selection, not as the tagged selection', async () => {
    const rest = fakeRest()
    const session = useAgentSession({
      rest,
      events: fakeEvents().source,
      workflow: {
        current: () => undefined,
        adopted: () => {},
        canvasSelection: () => ['7']
      }
    })
    session.start()

    await session.sendMessage(
      'what node is selected',
      undefined,
      undefined,
      undefined,
      () => 'wf-selected'
    )

    const body = vi.mocked(rest.postMessage).mock.calls[0][1]
    expect(body.selection).toBeUndefined()
    expect(body.canvasSelection).toEqual({
      node_ids: ['7'],
      workflow_id: 'wf-selected'
    })
  })

  it.for([
    { tags: ['5'], expected: { node_ids: ['9'] } },
    { tags: ['5', '9'], expected: undefined }
  ])(
    'leaves tagged nodes $tags out of the canvas selection',
    async ({ tags, expected }) => {
      const rest = fakeRest()
      const session = useAgentSession({
        rest,
        events: fakeEvents().source,
        workflow: {
          current: () => undefined,
          adopted: () => {},
          canvasSelection: () => ['5', '9']
        }
      })
      session.start()

      await session.sendMessage(
        'compare',
        undefined,
        tags.map((id) => ({ id, title: `Node ${id}` }))
      )

      const body = vi.mocked(rest.postMessage).mock.calls[0][1]
      expect(body.selection).toEqual({ node_ids: tags })
      expect(body.canvasSelection).toEqual(expected)
    }
  )

  it('excludes only the tagged instance from canvas context', async () => {
    const rest = fakeRest()
    const session = useAgentSession({
      rest,
      events: fakeEvents().source,
      workflow: {
        current: () => undefined,
        adopted: () => {},
        canvasSelection: () => ['70/1', '71/1']
      }
    })
    session.start()
    await session.sendMessage('compare', undefined, [
      { id: '1', address: '70/1', title: 'KSampler' }
    ])

    const body = vi.mocked(rest.postMessage).mock.calls[0][1]
    expect(body.canvasSelection).toEqual({ node_ids: ['71/1'] })
  })

  it('caps a large plain canvas selection and reports the total', async () => {
    const rest = fakeRest()
    const ids = Array.from({ length: 25 }, (_, index) => String(index + 1))
    const session = useAgentSession({
      rest,
      events: fakeEvents().source,
      workflow: {
        current: () => undefined,
        adopted: () => {},
        canvasSelection: () => ids
      }
    })
    session.start()

    await session.sendMessage('what are these')

    const body = vi.mocked(rest.postMessage).mock.calls[0][1]
    expect(body.canvasSelection).toEqual({
      node_ids: ids.slice(0, 20),
      total_selected: 25
    })
  })

  it('sends a skill invocation unchanged as ordinary message content', async () => {
    const rest = fakeRest()
    const session = useAgentSession({ rest, events: fakeEvents().source })
    session.start()
    const content =
      '[Use the saved skill /portrait](skill://portrait?description=Use%20defaults) render it'
    expect(await session.sendMessage(content)).toBe(true)
    expect(vi.mocked(rest.postMessage).mock.calls[0][1]).toEqual({
      content,
      workflowReferences: [],
      selection: undefined,
      attachments: undefined
    })
  })

  it('(h3) sends workflow references separately and keeps them in the local turn', async () => {
    const rest = fakeRest()
    const session = useAgentSession({ rest, events: fakeEvents().source })
    const references = [
      { id: 'wf-context', name: 'Context workflow', textOffset: 0 }
    ]
    session.start()

    await session.sendMessage('compare this', undefined, undefined, references)

    expect(vi.mocked(rest.postMessage).mock.calls[0][1]).toEqual({
      content: '[Context workflow](workflow://wf-context)compare this',
      workflowReferences: [
        { workflow_id: 'wf-context', name: 'Context workflow' }
      ],
      selection: undefined,
      attachments: undefined
    })
    expect(useAgentConversationStore().entries[0]).toMatchObject({
      role: 'user',
      workflowReferences: references
    })
  })

  it('sends inline workflow identities in sentence order while retaining the local chip draft', async () => {
    const rest = fakeRest()
    const session = useAgentSession({ rest, events: fakeEvents().source })
    const references = [
      { id: 'wf-a', name: 'A', textOffset: 5 },
      { id: 'wf-b', name: 'B', textOffset: 11 }
    ]
    session.start()

    await session.sendMessage('Copy  into .', undefined, undefined, references)

    expect(rest.postMessage).toHaveBeenCalledWith(
      'new',
      expect.objectContaining({
        content: 'Copy [A](workflow://wf-a) into [B](workflow://wf-b).',
        workflowReferences: [
          { workflow_id: 'wf-a', name: 'A' },
          { workflow_id: 'wf-b', name: 'B' }
        ]
      })
    )
    expect(useAgentConversationStore().entries[0]).toMatchObject({
      role: 'user',
      text: 'Copy  into .',
      workflowReferences: references
    })
  })

  it('(h4) the turn post never carries a draft field (upload retired)', async () => {
    const postMessage = vi.fn<AgentRestClient['postMessage']>(async () => ({
      thread_id: 'th-1',
      message_id: 'msg-1',
      workflow_id: 'wf-1'
    }))
    const rest = fakeRest({ postMessage })
    const { source } = fakeEvents()
    const adopted = vi.fn()
    const session = useAgentSession({
      rest,
      events: source,
      workflow: {
        current: () => undefined,
        adopted
      }
    })
    session.start()

    await session.sendMessage('hello')

    expect(vi.mocked(postMessage).mock.calls[0][1]).not.toHaveProperty('draft')
    expect(adopted).toHaveBeenCalledWith(
      'wf-1',
      undefined,
      null,
      undefined,
      expect.any(String)
    )
    expect(session.boundWorkflowId.value).toBe('wf-1')
  })

  it.for(['foreground', 'background'] as const)(
    'adopts without a result turn when a %s send was stopped before acceptance',
    async (placement) => {
      let accept: (ack: AgentTurnAccepted) => void = () => undefined
      const accepted = new Promise<AgentTurnAccepted>((resolve) => {
        accept = resolve
      })
      const rest = fakeRest({ postMessage: vi.fn(() => accepted) })
      const { source } = fakeEvents()
      const adopted = vi.fn()
      const session = useAgentSession({
        rest,
        events: source,
        workflow: { current: () => undefined, adopted }
      })
      session.start()

      const sent = session.sendMessage('hello')
      await session.stopTurn('button')
      if (placement === 'background') session.newChat()
      accept({
        thread_id: 'th-1',
        message_id: 'msg-1',
        workflow_id: 'wf-1'
      })
      await sent

      expect(adopted).toHaveBeenCalledExactlyOnceWith(
        'wf-1',
        undefined,
        null,
        placement === 'background' ? 'th-1' : undefined,
        undefined
      )
      session.stop()
    }
  )

  it('(h5) a workflow.draft() snapshot is forwarded on the turn (PM-813/ecw-128)', async () => {
    const postMessage = vi.fn<AgentRestClient['postMessage']>(async () => ({
      thread_id: 'th-1',
      message_id: 'msg-1',
      workflow_id: 'wf-1'
    }))
    const rest = fakeRest({ postMessage })
    const { source } = fakeEvents()
    const draftSnapshot = {
      content: { nodes: [{ id: 1, type: 'LoadImage' }], links: [] }
    }
    const session = useAgentSession({
      rest,
      events: source,
      workflow: {
        current: () => undefined,
        adopted: vi.fn(),
        draft: () => draftSnapshot
      }
    })
    session.start()

    await session.sendMessage('what is on my canvas')

    const body = postMessage.mock.calls[0][1]
    expect(body.draft).toEqual(draftSnapshot)
  })

  it('(h6) no draft field is sent when workflow.draft() returns undefined (e.g. detached tab)', async () => {
    const postMessage = vi.fn<AgentRestClient['postMessage']>(async () => ({
      thread_id: 'th-1',
      message_id: 'msg-1',
      workflow_id: 'wf-1'
    }))
    const rest = fakeRest({ postMessage })
    const { source } = fakeEvents()
    const session = useAgentSession({
      rest,
      events: source,
      workflow: {
        current: () => undefined,
        adopted: vi.fn(),
        draft: () => undefined
      }
    })
    session.start()

    await session.sendMessage('what is on my canvas')

    expect(vi.mocked(postMessage).mock.calls[0][1]).not.toHaveProperty('draft')
  })

  // PM-1429/PM-1430: an unbound target (a tab with no cloud id yet) must be
  // flagged as such - and carry its draft, since the server mints a
  // workflow for it and an empty mint would drop whatever is already on
  // the tab's canvas. This must hold even once the thread already exists
  // (started elsewhere, or an earlier turn already exists), not only on the
  // very first "new" turn - canSendDraft's own threadId==='new' clause would
  // otherwise drop the draft here.
  it('(h9) an unbound target on an existing thread is flagged unbound and keeps its draft', async () => {
    const postMessage = vi.fn<AgentRestClient['postMessage']>(async () => ({
      thread_id: 'th-9',
      message_id: 'msg-1',
      workflow_id: 'wf-fresh'
    }))
    const rest = fakeRest({ postMessage })
    const { source } = fakeEvents()
    const conversation = useAgentConversationStore()
    const draftSnapshot = {
      content: { nodes: [{ id: 1, type: 'TextInput' }], links: [] }
    }
    const session = useAgentSession({
      rest,
      events: source,
      workflow: {
        current: () => ({ tabPath: 'workflows/scratch.json' }),
        adopted: vi.fn(),
        draft: () => draftSnapshot
      }
    })
    session.start()
    conversation.setThreadId('th-9')

    await session.sendMessage('add a text input node')

    const body = postMessage.mock.calls[0][1]
    expect(body).not.toHaveProperty('workflowId')
    expect(body.currentTabUnbound).toBe(true)
    expect(body.draft).toEqual(draftSnapshot)
  })

  const OTHER_TAB_TABS: OpenTabsSnapshot = {
    open_tabs: [{ workflow_id: 'wf-other-tab', name: 'other.json' }]
  }

  function unboundTabSession(options: {
    acks: string[]
    draft: () => DraftSnapshot | undefined
    tabs?: () => OpenTabsSnapshot | undefined
    adoptIntoStore?: boolean
    currentTabPath?: () => string
    currentTabInstanceId?: () => string
  }) {
    const postMessage = vi.fn<AgentRestClient['postMessage']>()
    options.acks.forEach((workflowId, index) =>
      postMessage.mockResolvedValueOnce({
        thread_id: 'th-9',
        message_id: `msg-${index + 1}`,
        workflow_id: workflowId
      })
    )
    const bindingStore = useAgentWorkflowTabBindingStore()
    bindingStore.bind('wf-other-tab', 'workflows/other.json')
    const defaultTabPath = 'workflows/Unsaved Workflow.json'
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source,
      workflow: {
        current: () => {
          const tabPath = options.currentTabPath?.() ?? defaultTabPath
          const tabInstanceId = options.currentTabInstanceId?.()
          const id = bindingStore.workflowIdFor(tabPath)
          return id === undefined
            ? { tabPath, tabInstanceId }
            : { id, tabPath, tabInstanceId }
        },
        adopted: (workflowId, sent) => {
          if (options.adoptIntoStore && sent && sent.id === undefined)
            bindingStore.bind(workflowId, sent.tabPath)
        },
        draft: options.draft,
        tabs: options.tabs ?? (() => OTHER_TAB_TABS)
      }
    })
    session.start()
    return { session, postMessage, bindingStore }
  }

  it('(h10) a continuing turn re-flags a tab that never adopted the workflow another tab holds, with its draft', async () => {
    const draftSnapshot = { content: { nodes: [], links: [] } }
    const draft = vi.fn(() => draftSnapshot)
    const { session, postMessage } = unboundTabSession({
      acks: ['wf-other-tab', 'wf-minted'],
      draft
    })

    await session.sendMessage('add a text input node')
    await session.sendMessage('and a load image node')

    const second = postMessage.mock.calls[1][1]
    expect(second).not.toHaveProperty('workflowId')
    expect(second.currentTabUnbound).toBe(true)
    expect(second.draft).toEqual(draftSnapshot)
    expect(draft).toHaveBeenCalledTimes(2)
  })

  it('(h10b) a continuing turn with no canvas is held instead of retargeting the remembered workflow', async () => {
    let draft: DraftSnapshot | undefined = {
      content: { nodes: [], links: [] }
    }
    const { session, postMessage } = unboundTabSession({
      acks: ['wf-other-tab'],
      draft: () => draft
    })

    await session.sendMessage('add a text input node')
    draft = undefined
    const sent = await session.sendMessage(
      'and a load image node',
      undefined,
      undefined,
      undefined,
      undefined,
      'cm-refused'
    )

    expect(sent).toBe(false)
    expect(postMessage).toHaveBeenCalledTimes(1)
    expect(session.entries.value.at(-1)).toMatchObject({
      role: 'user',
      text: 'and a load image node',
      pending: {
        status: 'failed',
        failure: {
          kind: 'target_unavailable',
          message:
            "This tab's canvas isn't ready yet, so your message wasn't sent. Try again in a moment."
        }
      }
    })
    expect(telemetry.trackAgentSendGated).toHaveBeenCalledWith({
      gate: 'composer',
      outcome: 'dropped',
      reason: 'target_unavailable',
      client_message_id: 'cm-refused',
      held_ms: null,
      thread_id: expect.any(String),
      client_session_id: expect.any(String)
    })
  })

  it('(h10b2) a workflow changed during preparation is refused with the target notice', async () => {
    let context: WorkflowTurnContext = {
      id: 'wf-a',
      tabPath: 'workflows/a.json'
    }
    const postMessage = vi.fn<AgentRestClient['postMessage']>()
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source,
      workflow: {
        current: () => context,
        adopted: vi.fn(),
        prepare: async () => {
          context = { id: 'wf-b', tabPath: 'workflows/a.json' }
        }
      }
    })
    session.start()

    const sent = await session.sendMessage(
      'continue on this workflow',
      undefined,
      undefined,
      undefined,
      undefined,
      'cm-target-changed'
    )

    expect(sent).toBe(false)
    expect(postMessage).not.toHaveBeenCalled()
    expect(session.entries.value.at(-1)).toMatchObject({
      role: 'user',
      text: 'continue on this workflow',
      pending: {
        status: 'failed',
        failure: {
          kind: 'target_unavailable',
          message: 'This workflow target is no longer available.'
        }
      }
    })
    expect(telemetry.trackAgentSendGated).toHaveBeenCalledExactlyOnceWith({
      gate: 'composer',
      outcome: 'dropped',
      reason: 'target_unavailable',
      client_message_id: 'cm-target-changed',
      held_ms: null,
      thread_id: null,
      client_session_id: expect.any(String)
    })
  })

  it('allows the same open tab instance to transition to a new workflow id discovered during prepare', async () => {
    let context: WorkflowTurnContext = {
      id: 'wf-old',
      tabPath: 'workflows/renamed.json',
      tabInstanceId: 'tab-1'
    }
    const postMessage = vi.fn<AgentRestClient['postMessage']>(async () => ({
      thread_id: 't-1',
      message_id: 'm-1',
      workflow_id: 'wf-new'
    }))
    const adopted = vi.fn()
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source,
      workflow: {
        current: () => context,
        adopted,
        prepare: async () => {
          context = {
            id: 'wf-new',
            tabPath: 'workflows/renamed.json',
            tabInstanceId: 'tab-1'
          }
        }
      }
    })
    session.start()

    const sent = await session.sendMessage(
      'continue after rename',
      undefined,
      undefined,
      undefined,
      undefined,
      'cm-same-tab-new-id'
    )

    expect(sent).toBe(true)
    expect(postMessage).toHaveBeenCalledOnce()
    expect(postMessage.mock.calls[0][1]).toMatchObject({
      workflowId: 'wf-new'
    })
    expect(adopted).toHaveBeenCalledWith(
      'wf-new',
      expect.objectContaining({
        id: 'wf-new',
        tabPath: 'workflows/renamed.json',
        tabInstanceId: 'tab-1'
      }),
      null,
      undefined,
      expect.any(String)
    )
  })

  it('still refuses when the same open tab instance loses its workflow id during prepare', async () => {
    let context: WorkflowTurnContext = {
      id: 'wf-old',
      tabPath: 'workflows/renamed.json',
      tabInstanceId: 'tab-1'
    }
    const postMessage = vi.fn<AgentRestClient['postMessage']>()
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source,
      workflow: {
        current: () => context,
        adopted: vi.fn(),
        prepare: async () => {
          context = {
            tabPath: 'workflows/renamed.json',
            tabInstanceId: 'tab-1'
          }
        }
      }
    })
    session.start()

    const sent = await session.sendMessage(
      'lost id during prepare',
      undefined,
      undefined,
      undefined,
      undefined,
      'cm-same-tab-lost-id'
    )

    expect(sent).toBe(false)
    expect(postMessage).not.toHaveBeenCalled()
    expect(session.entries.value.at(-1)).toMatchObject({
      pending: {
        status: 'failed',
        failure: {
          kind: 'target_unavailable',
          message: 'This workflow target is no longer available.'
        }
      }
    })
  })

  it('resolves the accepted background tab workflow id against the tab live path when renamed mid-post', async () => {
    let livePath = 'workflows/Unsaved Workflow.json'
    let resolvePost!: (ack: AgentTurnAccepted) => void
    const onBackgroundTurnAccepted = vi.fn()
    const bindingStore = useAgentWorkflowTabBindingStore()
    const session = useAgentSession({
      rest: fakeRest({
        postMessage: vi.fn(
          () =>
            new Promise<AgentTurnAccepted>((resolve) => {
              resolvePost = resolve
            })
        )
      }),
      events: fakeEvents().source,
      onBackgroundTurnAccepted,
      workflow: {
        current: () => ({
          tabPath: livePath,
          tabInstanceId: 'tab-rename-mid-post',
          canMint: true
        }),
        adopted: (workflowId) => {
          bindingStore.bind(workflowId, livePath)
        },
        liveTabPath: () => livePath,
        hasTab: () => true
      }
    })
    session.start()

    const sending = session.sendMessage('start on unsaved')
    await vi.waitFor(() => expect(resolvePost).toBeTypeOf('function'))

    session.newChat(undefined, 'blank-other')
    livePath = 'workflows/Renamed Mid Post.json'
    resolvePost({
      thread_id: 'th-bg-rename',
      message_id: 'msg-bg-rename',
      workflow_id: 'wf-minted-bg'
    })

    await sending
    expect(bindingStore.tabPathFor('wf-minted-bg')).toBe(
      'workflows/Renamed Mid Post.json'
    )
    expect(onBackgroundTurnAccepted).toHaveBeenCalledWith(
      expect.objectContaining({
        thread_id: 'th-bg-rename',
        workflow_id: 'wf-minted-bg'
      }),
      'start on unsaved',
      'wf-minted-bg',
      expect.any(String)
    )
  })

  it('(h10c) once the re-flagged mint is adopted, the next turn names it instead of minting again', async () => {
    const { session, postMessage } = unboundTabSession({
      acks: ['wf-other-tab', 'wf-minted', 'wf-minted'],
      draft: () => ({ content: { nodes: [], links: [] } }),
      adoptIntoStore: true
    })

    await session.sendMessage('add a text input node')
    await session.sendMessage('and a load image node')
    await session.sendMessage('and a sampler')

    expect(postMessage.mock.calls[1][1].currentTabUnbound).toBe(true)
    const third = postMessage.mock.calls[2][1]
    expect(third).not.toHaveProperty('currentTabUnbound')
    expect(third.workflowId).toBe('wf-minted')
  })

  it('(h10d) a mint the tab could not adopt is not minted again', async () => {
    const { session, postMessage } = unboundTabSession({
      acks: ['wf-minted', 'wf-minted'],
      draft: () => ({ content: { nodes: [], links: [] } }),
      tabs: () => ({ open_tabs: [] })
    })

    await session.sendMessage('add a text input node')
    await session.sendMessage('and a load image node')

    expect(postMessage.mock.calls[0][1].currentTabUnbound).toBe(true)
    expect(postMessage.mock.calls[1][1]).not.toHaveProperty('currentTabUnbound')
  })

  it('(h10d2) a replacement tab at the path of a closed tab whose background mint was refused still mints', async () => {
    let tabInstanceId = 'origin'
    const { session, postMessage } = unboundTabSession({
      acks: [],
      draft: () => ({ content: { nodes: [], links: [] } }),
      tabs: () => ({ open_tabs: [] }),
      currentTabInstanceId: () => tabInstanceId
    })
    postMessage.mockImplementationOnce(async () => {
      session.newChat()
      return {
        thread_id: 'th-9',
        message_id: 'msg-1',
        workflow_id: 'wf-minted'
      }
    })
    postMessage.mockResolvedValueOnce({
      thread_id: 'th-10',
      message_id: 'msg-2',
      workflow_id: 'wf-second'
    })

    await session.sendMessage('add a text input node')
    tabInstanceId = 'replacement'
    await session.sendMessage('and a load image node')

    expect(postMessage.mock.calls[1][1].currentTabUnbound).toBe(true)
  })

  it('(h10e) a continuing turn re-flags the tab once the tab holding the remembered workflow has closed', async () => {
    const draftSnapshot = { content: { nodes: [{ id: 1 }], links: [] } }
    const { session, postMessage, bindingStore } = unboundTabSession({
      acks: ['wf-other-tab', 'wf-minted'],
      draft: () => draftSnapshot,
      tabs: () => ({ open_tabs: [] })
    })

    await session.sendMessage('add a text input node')
    bindingStore.unbindWorkflow('wf-other-tab')
    await session.sendMessage('and a load image node')

    const second = postMessage.mock.calls[1][1]
    expect(second).not.toHaveProperty('workflowId')
    expect(second.currentTabUnbound).toBe(true)
    expect(second.draft).toEqual(draftSnapshot)
  })

  it('(h10e2) a blank tab keeps the thread workflow once the tab holding it has closed', async () => {
    const { session, postMessage, bindingStore } = unboundTabSession({
      acks: ['wf-other-tab', 'wf-other-tab'],
      draft: () => ({ content: { nodes: [], links: [] } }),
      tabs: () => ({ open_tabs: [] })
    })

    await session.sendMessage('build a workflow')
    bindingStore.unbindWorkflow('wf-other-tab')
    await session.sendMessage('now add a sampler')

    expect(postMessage.mock.calls[1][1]).not.toHaveProperty('currentTabUnbound')
    expect(postMessage.mock.calls[1][1]).not.toHaveProperty('draft')
  })

  it('(h10e2b) a tab holding only a group is not blank', async () => {
    let currentTabPath = 'workflows/other.json'
    const draftSnapshot = {
      content: { nodes: [], links: [], groups: [{ id: 1 }] }
    }
    const { session, postMessage, bindingStore } = unboundTabSession({
      acks: ['wf-other-tab', 'wf-minted'],
      draft: () => draftSnapshot,
      tabs: () => ({ open_tabs: [] }),
      currentTabPath: () => currentTabPath
    })

    await session.sendMessage('build a workflow')
    currentTabPath = 'workflows/Unsaved Workflow.json'
    bindingStore.unbindWorkflow('wf-other-tab')
    await session.sendMessage('what is in the group?')

    expect(postMessage.mock.calls[1][1].currentTabUnbound).toBe(true)
  })

  it('(h10e3) a new tab reusing the path of a closed adopted tab mints for itself', async () => {
    const draftSnapshot = { content: { nodes: [{ id: 1 }], links: [] } }
    const { session, postMessage, bindingStore } = unboundTabSession({
      acks: ['wf-minted', 'wf-minted', 'wf-reused'],
      draft: () => draftSnapshot,
      adoptIntoStore: true
    })

    await session.sendMessage('add a text input node')
    await session.sendMessage('and a load image node')
    bindingStore.unbindWorkflow('wf-minted')
    await session.sendMessage('and a sampler')

    const third = postMessage.mock.calls[2][1]
    expect(third.currentTabUnbound).toBe(true)
    expect(third.draft).toEqual(draftSnapshot)
  })

  it('(h10f) a reply without a workflow id does not mint again on every later turn', async () => {
    const postMessage = vi.fn<AgentRestClient['postMessage']>(async () => ({
      thread_id: 'th-9',
      message_id: 'msg-1'
    }))
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source,
      workflow: {
        current: () => ({ tabPath: 'workflows/Unsaved Workflow.json' }),
        adopted: vi.fn(),
        draft: () => ({ content: { nodes: [], links: [] } })
      }
    })
    session.start()

    await session.sendMessage('add a text input node')
    await session.sendMessage('and a load image node')

    expect(postMessage.mock.calls[0][1].currentTabUnbound).toBe(true)
    expect(postMessage.mock.calls[1][1]).not.toHaveProperty('currentTabUnbound')
  })

  function movableTabSession(acks: (string | undefined)[]) {
    const postMessage = vi.fn<AgentRestClient['postMessage']>()
    acks.forEach((workflowId, index) =>
      postMessage.mockResolvedValueOnce({
        thread_id: 'th-9',
        message_id: `msg-${index + 1}`,
        ...(workflowId === undefined ? {} : { workflow_id: workflowId })
      })
    )
    const target: { context: WorkflowTurnContext } = {
      context: { id: 'wf-a', tabPath: 'workflows/a.json' }
    }
    const canvas: { draft: DraftSnapshot | undefined } = {
      draft: { content: { nodes: [{ id: 1 }], links: [] } }
    }
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source,
      workflow: {
        current: () => target.context,
        adopted: vi.fn(),
        draft: () => canvas.draft
      }
    })
    session.start()
    return { session, postMessage, target, canvas }
  }

  it('(h10f2) an id-less reply stops suppressing the mint once the binding moves', async () => {
    const { session, postMessage, target } = movableTabSession([
      'wf-a',
      undefined,
      'wf-b',
      'wf-minted'
    ])
    const unsaved = { tabPath: 'workflows/Unsaved Workflow.json' }

    await session.sendMessage('on a')
    target.context = unsaved
    await session.sendMessage('on the unsaved tab')
    target.context = { id: 'wf-b', tabPath: 'workflows/b.json' }
    await session.sendMessage('on b')
    target.context = unsaved
    await session.sendMessage('back on the unsaved tab')

    expect(postMessage.mock.calls[1][1].currentTabUnbound).toBe(true)
    expect(postMessage.mock.calls[3][1].currentTabUnbound).toBe(true)
  })

  it('(h10f3) a tab with a recorded mint still holds a send with no canvas', async () => {
    const { session, postMessage, target, canvas } = movableTabSession([
      'wf-a',
      undefined
    ])

    await session.sendMessage('on a')
    target.context = { tabPath: 'workflows/Unsaved Workflow.json' }
    await session.sendMessage('on the unsaved tab')
    canvas.draft = undefined
    const sent = await session.sendMessage('with no canvas')

    expect(sent).toBe(false)
    expect(postMessage).toHaveBeenCalledTimes(2)
  })

  it('(h10f4) a host with no canvas provider still sends', async () => {
    const postMessage = vi.fn<AgentRestClient['postMessage']>(async () => ({
      thread_id: 'th-9',
      message_id: 'msg-1',
      workflow_id: 'wf-a'
    }))
    let context: WorkflowTurnContext = {
      id: 'wf-a',
      tabPath: 'workflows/a.json'
    }
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source,
      workflow: { current: () => context, adopted: vi.fn() }
    })
    session.start()

    await session.sendMessage('on a')
    context = { tabPath: 'workflows/Unsaved Workflow.json' }

    expect(await session.sendMessage('on the unsaved tab')).toBe(true)
  })

  it('(h10g) a new chat forgets the mint a tab already requested', async () => {
    const postMessage = vi.fn<AgentRestClient['postMessage']>(async () => ({
      thread_id: 'th-9',
      message_id: 'msg-1'
    }))
    const conversation = useAgentConversationStore()
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source,
      workflow: {
        current: () => ({ tabPath: 'workflows/Unsaved Workflow.json' }),
        adopted: vi.fn(),
        draft: () => ({ content: { nodes: [], links: [] } })
      }
    })
    session.start()

    await session.sendMessage('add a text input node')
    session.newChat()
    conversation.setThreadId('th-10')
    await session.sendMessage('start over')

    expect(postMessage.mock.calls[1][1].currentTabUnbound).toBe(true)
  })

  const LINKED_DRAFT: DraftSnapshot = {
    content: {
      nodes: [
        { id: 1, type: 'CheckpointLoaderSimple' },
        { id: 2, type: 'CLIPTextEncode' }
      ],
      links: [[1, 1, 1, 2, 1, 'CLIP']]
    }
  }
  const SEVERED_DRAFT: DraftSnapshot = {
    content: { nodes: LINKED_DRAFT.content.nodes, links: [] }
  }

  it('(h11) a continuing turn on a still-unbound tab carries the connection the user severed (PM-1410)', async () => {
    let draft = LINKED_DRAFT
    const { session, postMessage } = unboundTabSession({
      acks: ['wf-other-tab', 'wf-minted'],
      draft: () => draft
    })

    await session.sendMessage('what is connected here?')
    expect(postMessage.mock.calls[0][1].draft).toEqual(LINKED_DRAFT)
    draft = SEVERED_DRAFT
    await session.sendMessage('is it still connected?')

    expect(postMessage.mock.calls[1][1].draft).toEqual(SEVERED_DRAFT)
  })

  it.for(['new-chat', 'history'])(
    'continues preparation and routes accepted turn to background after switching conversation: %s',
    async (context) => {
      const rest = fakeRest()
      const { source } = fakeEvents()
      let releasePrepare = () => {}
      const prepare = vi.fn(
        () =>
          new Promise<void>((resolve) => {
            releasePrepare = resolve
          })
      )
      const adopted = vi.fn()
      const onBackgroundTurnAccepted = vi.fn()
      const session = useAgentSession({
        rest,
        events: source,
        onBackgroundTurnAccepted,
        workflow: {
          current: () => ({ id: 'wf-a', tabPath: 'tab-a' }),
          prepare,
          adopted
        }
      })
      session.start()
      const sending = session.sendMessage('Old draft')
      expect(prepare).toHaveBeenCalledOnce()
      if (context === 'new-chat') session.newChat()
      else await session.loadThread('th-history')
      releasePrepare()
      expect(await sending).toBe(true)
      expect(rest.postMessage).toHaveBeenCalledOnce()
      expect(onBackgroundTurnAccepted).toHaveBeenCalledOnce()
      expect(session.entries.value).toEqual([])
      expect(session.threadId.value).toBe(
        context === 'new-chat' ? null : 'th-history'
      )
      expect(session.isSending.value).toBe(false)
      session.stop()
    }
  )

  it('(h7) a tab switch while prepare() is pending does not reattribute the send to the new tab', async () => {
    const postMessage = vi.fn<AgentRestClient['postMessage']>(async () => ({
      thread_id: 'th-1',
      message_id: 'msg-1',
      workflow_id: 'wf-1'
    }))
    const rest = fakeRest({ postMessage })
    const { source } = fakeEvents()
    const adopted = vi.fn()
    let releasePrepare: () => void = () => undefined
    const prepare = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          releasePrepare = resolve
        })
    )
    let activePath = 'tab-a'
    const idForPath = (path: string) => (path === 'tab-a' ? 'wf-a' : 'wf-b')
    const session = useAgentSession({
      rest,
      events: source,
      workflow: {
        // Mirrors the real deps: honor an explicit origin (resolved
        // post-prepare) and fall back to whatever tab is active right now
        // when called with no argument (the pre-await identity capture).
        current: (origin) => {
          const path = pathFor(origin, activePath)
          return path === undefined
            ? undefined
            : { id: idForPath(path), tabPath: path }
        },
        adopted,
        prepare,
        tabs: (origin) => {
          const path = pathFor(origin, activePath)
          return {
            open_tabs: [{ workflow_id: 'wf-a', name: 'tab-a' }],
            current_tab: path === undefined ? undefined : idForPath(path)
          }
        }
      }
    })
    session.start()

    const sendPromise = session.sendMessage('hello')
    // Simulate the user switching tabs while prepare() is still in flight.
    activePath = 'tab-b'
    releasePrepare()
    await sendPromise

    expect(adopted).toHaveBeenCalledWith(
      'wf-1',
      {
        id: 'wf-a',
        tabPath: 'tab-a'
      },
      null,
      undefined,
      expect.any(String)
    )
    expect(vi.mocked(postMessage).mock.calls[0][1]).toMatchObject({
      workflowId: 'wf-a',
      tabs: { current_tab: 'wf-a' }
    })
  })

  it('(h8) the draft snapshot follows the originating tab, not the tab switched to during prepare()', async () => {
    const postMessage = vi.fn<AgentRestClient['postMessage']>(async () => ({
      thread_id: 'th-1',
      message_id: 'msg-1',
      workflow_id: 'wf-1'
    }))
    const rest = fakeRest({ postMessage })
    const { source } = fakeEvents()
    let releasePrepare: () => void = () => undefined
    const prepare = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          releasePrepare = resolve
        })
    )
    let activePath = 'tab-a'
    const idForPath = (path: string) => (path === 'tab-a' ? 'wf-a' : 'wf-b')
    const session = useAgentSession({
      rest,
      events: source,
      workflow: {
        current: (origin) => {
          const path = pathFor(origin, activePath)
          return path === undefined
            ? undefined
            : { id: idForPath(path), tabPath: path }
        },
        adopted: vi.fn(),
        prepare,
        // The draft is read on the same post-await leg as current()/tabs(), so
        // it has to honor the same pinned identity or the turn ships one tab's
        // canvas under another tab's workflow id.
        draft: (origin) => {
          const path = pathFor(origin, activePath)
          return path === undefined
            ? undefined
            : { content: { nodes: [{ id: 1, type: path }], links: [] } }
        }
      }
    })
    session.start()

    const sendPromise = session.sendMessage('what is on my canvas')
    activePath = 'tab-b'
    releasePrepare()
    await sendPromise

    expect(vi.mocked(postMessage).mock.calls[0][1]).toMatchObject({
      workflowId: 'wf-a',
      draft: { content: { nodes: [{ id: 1, type: 'tab-a' }], links: [] } }
    })
  })

  it('(h9) a send that starts with no origin tab is not reattributed to a tab attached during prepare()', async () => {
    const postMessage = vi.fn<AgentRestClient['postMessage']>(async () => ({
      thread_id: 'th-1',
      message_id: 'msg-1',
      workflow_id: 'wf-b'
    }))
    const rest = fakeRest({ postMessage })
    const { source } = fakeEvents()
    const adopted = vi.fn()
    let releasePrepare: () => void = () => undefined
    const prepare = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          releasePrepare = resolve
        })
    )
    // The panel is detached when the user hits send, so there is no origin
    // tab: activeWorkflowTurnContext() returns undefined for every lookup
    // while `detached` holds, exactly like the real deps.
    let detached = true
    let activePath: string | undefined = undefined
    const resolve = (origin: TurnOrigin | undefined) =>
      detached ? undefined : pathFor(origin, activePath)
    const session = useAgentSession({
      rest,
      events: source,
      workflow: {
        current: (origin) => {
          const path = resolve(origin)
          return path === undefined ? undefined : { id: 'wf-b', tabPath: path }
        },
        adopted,
        prepare,
        tabs: (origin) => {
          const path = resolve(origin)
          return {
            open_tabs: [{ workflow_id: 'wf-b', name: 'tab-b' }],
            current_tab: path === undefined ? undefined : 'wf-b'
          }
        },
        draft: (origin) => {
          const path = resolve(origin)
          return path === undefined
            ? undefined
            : { content: { nodes: [{ id: 1, type: path }], links: [] } }
        }
      }
    })
    session.start()

    const sendPromise = session.sendMessage('hello')
    // The user re-attaches (onSelectTab clears workflowDetached) and selects
    // tab-b while prepare() is still in flight.
    detached = false
    activePath = 'tab-b'
    releasePrepare()
    await sendPromise

    const sent = vi.mocked(postMessage).mock.calls[0][1]
    expect(sent).not.toHaveProperty('workflowId')
    expect(sent).not.toHaveProperty('draft')
    expect(sent.tabs?.current_tab).toBeUndefined()
    // open_tabs is context, not attribution, so it still travels.
    expect(sent.tabs?.open_tabs).toEqual([
      { workflow_id: 'wf-b', name: 'tab-b' }
    ])
    // The ack echoes wf-b; with no origin tab there is nothing to bind it to.
    expect(adopted).toHaveBeenCalledWith(
      'wf-b',
      undefined,
      null,
      undefined,
      expect.any(String)
    )
  })

  it('(h10) the selection owner is resolved after prepare() and stays with the staged tab through a switch during the hold', async () => {
    // Two failure modes share this window. Resolving the selection owner
    // before prepare() sends `selection` without a workflow_id when the tab's
    // cloud id was still unresolved on mount (QAF-19). Resolving it from the
    // tab active after the hold attributes the staged nodes to the tab the
    // user switched to while waiting. The callback runs once, after the
    // hold, and the send pins both ids to the originating tab.
    const postMessage = vi.fn<AgentRestClient['postMessage']>(async () => ({
      thread_id: 'th-1',
      message_id: 'msg-1',
      workflow_id: 'wf-a'
    }))
    const rest = fakeRest({ postMessage })
    const { source } = fakeEvents()
    let releasePrepare: () => void = () => undefined
    let prepared = false
    const prepare = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          releasePrepare = () => {
            prepared = true
            resolve()
          }
        })
    )
    let activePath = 'tab-a'
    const idForPath = (path: string) => (path === 'tab-a' ? 'wf-a' : 'wf-b')
    const session = useAgentSession({
      rest,
      events: source,
      workflow: {
        current: (origin) => {
          const path = pathFor(origin, activePath)
          return path === undefined
            ? undefined
            : { id: idForPath(path), tabPath: path }
        },
        adopted: vi.fn(),
        prepare
      }
    })
    session.start()

    // Mirrors AgentPanelRoot: the target is captured when Send is clicked and
    // its cloud id is looked up lazily, so an id that prepare() resolves is
    // only visible once the hold has released.
    const stagedTarget = activePath
    const selectionWorkflowId = vi.fn(() =>
      prepared ? idForPath(stagedTarget) : undefined
    )
    const tags: SelectedNode[] = [{ id: '12', title: 'KSampler' }]
    const sendPromise = session.sendMessage(
      'explain',
      undefined,
      tags,
      undefined,
      selectionWorkflowId
    )
    expect(selectionWorkflowId).not.toHaveBeenCalled()
    activePath = 'tab-b'
    // Drain microtasks while the hold is still up: a resolver queued before
    // prepare() settles fires here with `prepared` still false, instead of
    // being masked by releasePrepare() flipping it synchronously.
    await Promise.resolve()
    expect(selectionWorkflowId).not.toHaveBeenCalled()
    releasePrepare()
    await sendPromise

    expect(selectionWorkflowId).toHaveBeenCalledOnce()
    expect(vi.mocked(postMessage).mock.calls[0][1]).toMatchObject({
      workflowId: 'wf-a',
      selection: { node_ids: ['12'], workflow_id: 'wf-a' }
    })
  })

  it('(h6) a bind landing in the prepare()/POST window makes an echoed id read as an echo', async () => {
    // Regression for the r3929083595 race: priorWorkflowId was snapshotted
    // before prepare(), so a bindWorkflow() landing in that window (a late
    // agent_active_tab frame, loadThread, an overlapping send) left the guard
    // comparing the echoed id against a stale pre-turn binding and
    // re-binding the origin tab to a workflow the mid-turn event had already
    // bound elsewhere.
    const postMessage = vi.fn<AgentRestClient['postMessage']>(
      () =>
        new Promise<AgentTurnAccepted>((resolve) =>
          resolve({
            thread_id: 'th-1',
            message_id: 'msg-1',
            workflow_id: 'wf-x'
          })
        )
    )
    const rest = fakeRest({ postMessage })
    const { source } = fakeEvents()
    const adopted = vi.fn()
    const session = useAgentSession({
      rest,
      events: source,
      workflow: {
        current: () => undefined,
        adopted
      }
    })
    session.start()

    const sendPromise = session.sendMessage('hello')
    // The mid-turn bind establishes the thread's existing workflow while the
    // POST is in flight; the ack then echoes exactly that id.
    session.bindWorkflow('wf-x')
    await sendPromise

    // An echo of the current binding is not a mint: no re-adoption.
    expect(adopted).not.toHaveBeenCalled()
    expect(session.boundWorkflowId.value).toBe('wf-x')
  })

  it('(h10) reload does not adopt a resumed thread workflow onto an unsaved tab', async () => {
    useAgentWorkflowTabBindingStore().bind(
      'wf-existing',
      'workflows/existing.json'
    )
    await nextTick()
    useAgentWorkflowTabBindingStore().$dispose()
    localStorage.setItem(StorageKeys.agentThread('personal'), 'th-existing')

    const postMessage = vi.fn<AgentRestClient['postMessage']>(async () => ({
      thread_id: 'th-existing',
      message_id: 'msg-1',
      workflow_id: 'wf-existing'
    }))
    const getMessages = vi.fn<AgentRestClient['getMessages']>(async () => [])
    const adopted = vi.fn()
    const session = useAgentSession({
      rest: fakeRest({ postMessage, getMessages }),
      events: fakeEvents().source,
      workflow: {
        current: () => ({ tabPath: 'workflows/scratch.json' }),
        adopted
      }
    })
    session.start()
    await vi.waitFor(() =>
      expect(getMessages).toHaveBeenCalledWith('th-existing')
    )
    await session.loadThread('th-existing')

    expect(session.boundWorkflowId.value).toBeNull()
    await session.sendMessage('resume here')

    expect(postMessage).toHaveBeenCalledWith(
      'th-existing',
      expect.not.objectContaining({ workflowId: expect.anything() })
    )
    expect(adopted).not.toHaveBeenCalled()
    expect(useAgentWorkflowTabBindingStore().tabPathFor('wf-existing')).toBe(
      'workflows/existing.json'
    )
  })

  it("(i2) loadThread drops the previous thread's workflow binding", async () => {
    const rest = fakeRest()
    const { source } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()

    await session.sendMessage('bind me')
    expect(session.boundWorkflowId.value).toBe('wf-1')

    await session.loadThread('th-2')
    expect(session.boundWorkflowId.value).toBeNull()
  })

  // FE-2501: the tab -> workflow binding is persisted, so a workflow the
  // backend refuses to serve poisons its tab for good - every later turn from
  // that tab re-posts the same dead id, and a reload re-affirms the binding
  // from the thread's own workflow pointer. Only the workflow-scoped refusal
  // releases the binding; the thread-scoped one names a different resource.
  it.for([
    { refusal: 'workflow not found or access denied', released: true },
    { refusal: 'thread not found or access denied', released: false }
  ])('(k2) 403 $refusal releases the binding: $released', async (scenario) => {
    const tabPath = 'workflows/portrait.json'
    useAgentWorkflowTabBindingStore().bind('wf-dead', tabPath)
    const postMessage = vi
      .fn<AgentRestClient['postMessage']>()
      .mockRejectedValue(
        new AgentApiError(scenario.refusal, 403, { error: scenario.refusal })
      )
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source,
      workflow: {
        current: () => ({ id: 'wf-dead', tabPath }),
        adopted: vi.fn()
      }
    })
    session.start()
    session.bindWorkflow('wf-dead')

    expect(await session.sendMessage('run it')).toBe(false)

    expect(useAgentWorkflowTabBindingStore().tabPathFor('wf-dead')).toBe(
      scenario.released ? undefined : tabPath
    )
    expect(session.boundWorkflowId.value).toBe(
      scenario.released ? null : 'wf-dead'
    )
    expect(session.entries.value.at(-1)).toMatchObject({
      role: 'user',
      text: 'run it',
      pending: {
        status: 'failed',
        failure: {
          kind: scenario.released ? 'disowned' : 'request',
          message: scenario.released
            ? 'This workflow is no longer available.'
            : `Message failed to send: ${scenario.refusal}`
        }
      }
    })
  })

  // The refusal names a workflow, so the release must be keyed by that id.
  // `agent_active_tab`, reference navigation and commitWorkflowTarget all
  // rebind the same tab path mid-flight without bumping the send generation,
  // and a path-keyed release would delete whichever binding won that race.
  it('(k3) a late refusal does not disturb a binding the tab was rebound to', async () => {
    const tabPath = 'workflows/portrait.json'
    const bindings = useAgentWorkflowTabBindingStore()
    bindings.bind('wf-dead', tabPath)
    const postMessage = vi.fn<AgentRestClient['postMessage']>(async () => {
      bindings.bind('wf-live', tabPath)
      throw new AgentApiError('workflow not found or access denied', 403, {
        error: 'workflow not found or access denied'
      })
    })
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source,
      workflow: {
        current: () => ({ id: 'wf-dead', tabPath }),
        adopted: vi.fn()
      }
    })
    session.start()
    session.bindWorkflow('wf-dead')

    expect(await session.sendMessage('run it')).toBe(false)

    expect(bindings.tabPathFor('wf-dead')).toBeUndefined()
    expect(bindings.tabPathFor('wf-live')).toBe(tabPath)
    expect(bindings.workflowIdFor(tabPath)).toBe('wf-live')
  })

  // The binding store is page-global and persisted, so it outlives the send
  // generation. A refusal that lands after newChat()/loadThread() has moved on
  // must still release, or the dead id survives exactly as before the fix.
  it('(k4) releases the binding even when the send generation moved on', async () => {
    const tabPath = 'workflows/portrait.json'
    const bindings = useAgentWorkflowTabBindingStore()
    bindings.bind('wf-dead', tabPath)
    const disowned = vi.fn()
    let abandon: () => void = () => {}
    const postMessage = vi.fn<AgentRestClient['postMessage']>(async () => {
      abandon()
      throw new AgentApiError('workflow not found or access denied', 403, {
        error: 'workflow not found or access denied'
      })
    })
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source,
      workflow: {
        current: () => ({ id: 'wf-dead', tabPath }),
        adopted: vi.fn(),
        disowned
      }
    })
    session.start()
    session.bindWorkflow('wf-dead')
    abandon = () => session.newChat()

    expect(await session.sendMessage('run it')).toBe(false)

    expect(bindings.tabPathFor('wf-dead')).toBeUndefined()
    // The resolver prefers its name-derived cloud index over the binding
    // store, so the refused id has to leave that index too.
    expect(disowned).toHaveBeenCalledWith('wf-dead')
  })

  it('(k5) routes an accepted turn to background without reporting generation change when the user switched chats before ack', async () => {
    let abandon: () => void = () => {}
    const postMessage = vi.fn<AgentRestClient['postMessage']>(async () => {
      abandon()
      return { thread_id: 'th-1', message_id: 'msg-1' }
    })
    const onBackgroundTurnAccepted = vi.fn()
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source,
      onBackgroundTurnAccepted
    })
    session.start()
    abandon = () => session.newChat()

    expect(await session.sendMessage('run it')).toBe(true)

    expect(onBackgroundTurnAccepted).toHaveBeenCalledOnce()
    expect(reportError).not.toHaveBeenCalled()
    expect(session.entries.value).toEqual([])
  })

  it.for([
    {
      name: 'follows a renamed origin tab to its new binding',
      livePath: 'workflows/saved.json',
      expected: 'wf-fresh'
    },
    {
      name: 'reports no tab workflow once the origin tab closed',
      livePath: undefined,
      expected: undefined
    }
  ])(
    'resolves a background mint ack against the live origin tab: $name',
    async ({ livePath, expected }) => {
      const sendPath = 'workflows/Unsaved Workflow.json'
      useAgentWorkflowTabBindingStore().bind('wf-fresh', livePath ?? sendPath)
      let abandon: () => void = () => {}
      const postMessage = vi.fn<AgentRestClient['postMessage']>(async () => {
        abandon()
        return {
          thread_id: 'th-1',
          message_id: 'msg-1',
          workflow_id: 'wf-fresh'
        }
      })
      const onBackgroundTurnAccepted = vi.fn()
      const session = useAgentSession({
        rest: fakeRest({ postMessage }),
        events: fakeEvents().source,
        onBackgroundTurnAccepted,
        workflow: {
          current: () => ({ tabPath: sendPath, tabInstanceId: 'origin' }),
          adopted: vi.fn(),
          liveTabPath: () => livePath
        }
      })
      session.start()
      abandon = () => session.newChat()

      expect(await session.sendMessage('run it')).toBe(true)

      expect(onBackgroundTurnAccepted).toHaveBeenCalledWith(
        expect.anything(),
        'run it',
        expected,
        expect.anything()
      )
    }
  )

  it('keeps the origin tab binding from before prepare() in the adopted send context', async () => {
    let releasePrepare: () => void = () => undefined
    let boundIdAtSend = 'wf-before'
    const adopted = vi.fn()
    const session = useAgentSession({
      rest: fakeRest({
        postMessage: async () => ({
          thread_id: 'th-1',
          message_id: 'msg-1',
          workflow_id: 'wf-1'
        })
      }),
      events: fakeEvents().source,
      workflow: {
        current: () => ({ id: 'wf-1', tabPath: 'tab-a', boundIdAtSend }),
        adopted,
        prepare: () =>
          new Promise<void>((resolve) => {
            releasePrepare = resolve
          })
      }
    })
    session.start()

    const sendPromise = session.sendMessage('hello')
    boundIdAtSend = 'wf-rebound'
    releasePrepare()
    await sendPromise

    expect(adopted).toHaveBeenCalledWith(
      'wf-1',
      expect.objectContaining({ boundIdAtSend: 'wf-before' }),
      null,
      undefined,
      expect.any(String)
    )
  })

  it.for(['new-chat', 'history'] as const)(
    'O0-07: accepts a pending send into the background when switching via %s before the POST settles',
    async (chatChange) => {
      let resolvePost!: (ack: AgentTurnAccepted) => void
      const postMessage = vi.fn<AgentRestClient['postMessage']>(
        () =>
          new Promise<AgentTurnAccepted>((resolve) => {
            resolvePost = resolve
          })
      )
      const getMessages = vi.fn<AgentRestClient['getMessages']>(
        async (threadId) =>
          threadId === 'th-other'
            ? [
                historyRow(
                  1,
                  'user',
                  't-other',
                  'Other prompt',
                  'row-1',
                  threadId
                )
              ]
            : [
                historyRow(
                  1,
                  'user',
                  't-created',
                  'Build a cat workflow',
                  'row-1',
                  threadId
                ),
                {
                  ...historyRow(
                    2,
                    'assistant',
                    't-created',
                    '',
                    'msg-created',
                    threadId
                  ),
                  content: {},
                  status: 'streaming'
                }
              ]
      )
      const { source, emit } = fakeEvents()
      const conversation = useAgentConversationStore()
      const session = useAgentSession({
        rest: fakeRest({ postMessage, getMessages }),
        events: source
      })
      session.start()

      const sendPromise = session.sendMessage('Build a cat workflow')
      await vi.waitFor(() => expect(postMessage).toHaveBeenCalledOnce())

      if (chatChange === 'new-chat') session.newChat()
      else await session.loadThread('th-other')

      resolvePost({ thread_id: 'th-created', message_id: 'msg-created' })
      expect(await sendPromise).toBe(true)

      expect(reportError).not.toHaveBeenCalled()
      expect(session.threadId.value).toBe(
        chatChange === 'new-chat' ? null : 'th-other'
      )
      expect(
        session.entries.value.some(
          (entry) =>
            entry.role === 'user' && entry.text === 'Build a cat workflow'
        )
      ).toBe(false)
      expect(conversation.liveTurns()).toEqual([
        { threadId: 'th-created', messageId: toTurnId('msg-created') }
      ])

      emit({
        type: 'agent_message_delta',
        data: {
          thread_id: 'th-created',
          message_id: 'msg-created',
          delta: 'Working on it'
        }
      })

      await session.loadThread('th-created')
      expect(session.threadId.value).toBe('th-created')
      expect(session.entries.value).toMatchObject([
        { role: 'user', text: 'Build a cat workflow' },
        {
          role: 'assistant',
          streaming: true,
          parts: [{ type: 'text', text: 'Working on it' }]
        }
      ])
    }
  )

  it('(k) a failed POST records the user text plus a settled error reply and returns false', async () => {
    const postMessage = vi
      .fn<
        (threadId: string, req: PostMessageInput) => Promise<AgentTurnAccepted>
      >()
      .mockRejectedValue(new AgentApiError('server exploded', 500, undefined))
    const rest = fakeRest({ postMessage })
    const session = useAgentSession({ rest, events: fakeEvents().source })
    session.start()

    const ok = await session.sendMessage('boom')
    expect(ok).toBe(false)

    const entries = session.entries.value
    expect(entries.map((e) => e.role)).toEqual(['user'])
    expect(entries[0]).toMatchObject({
      role: 'user',
      text: 'boom',
      pending: {
        status: 'failed',
        failure: {
          kind: 'request',
          message: 'Message failed to send: server exploded'
        }
      }
    })
    expect(session.isStreaming.value).toBe(false)
    expect(reportError).toHaveBeenCalledWith(expect.any(AgentApiError), {
      surface: 'agent',
      errorType: 'agent_send_message_failed',
      tags: { status: 500, operation: undefined, retryAfterSeconds: undefined }
    })
  })

  it.for([
    [
      {
        error: 'the requested model is not available',
        code: 'model_unavailable'
      },
      'model_unavailable'
    ],
    [{ error: 'no credential', code: 'UNAUTHORIZED' }, 'UNAUTHORIZED'],
    [{ error: 'internal server error' }, undefined],
    [{ error: 'x', code: 'workspace_ab12cd' }, 'other']
  ] as const)(
    'tags a failed send with the response body code %j',
    async ([body, expected]) => {
      const postMessage = vi
        .fn<
          (
            threadId: string,
            req: PostMessageInput
          ) => Promise<AgentTurnAccepted>
        >()
        .mockRejectedValue(new AgentApiError(body.error, 422, body))
      const session = useAgentSession({
        rest: fakeRest({ postMessage }),
        events: fakeEvents().source
      })
      session.start()

      expect(await session.sendMessage('boom')).toBe(false)

      const call = vi
        .mocked(reportError)
        .mock.calls.find(
          ([, options]) => options.errorType === 'agent_send_message_failed'
        )
      expect(call?.[1].tags).toMatchObject({ status: 422 })
      expect(call?.[1].tags?.response_code).toBe(expected)
    }
  )

  it.for(['no_funds', 'budget_exceeded', 'manual_block'] as const)(
    'keeps a %s payment refusal out of Sentry and reports it to Datadog',
    async (reason) => {
      const postMessage = vi
        .fn<
          (
            threadId: string,
            req: PostMessageInput
          ) => Promise<AgentTurnAccepted>
        >()
        .mockRejectedValue(admissionError(reason, 'Refused'))
      const session = useAgentSession({
        rest: fakeRest({ postMessage }),
        events: fakeEvents().source
      })
      session.start()

      expect(await session.sendMessage('make a cat')).toBe(false)
      expect(reportError).toHaveBeenCalledWith(expect.any(AgentApiError), {
        surface: 'agent',
        errorType: 'agent_send_admission_refused',
        level: 'warning',
        sentryMode: 'never',
        tags: {
          status: 402,
          operation: undefined,
          reason,
          reattached: undefined
        }
      })
      expect(reportError).not.toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ errorType: 'agent_send_message_failed' })
      )
    }
  )

  it('keeps a funds_unavailable billing outage in Sentry', async () => {
    const postMessage = vi
      .fn<
        (threadId: string, req: PostMessageInput) => Promise<AgentTurnAccepted>
      >()
      .mockRejectedValue(admissionError('funds_unavailable', 'Retry', 30))
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source
    })
    session.start()

    expect(await session.sendMessage('make a cat')).toBe(false)
    expect(reportError).toHaveBeenCalledWith(expect.any(AgentApiError), {
      surface: 'agent',
      errorType: 'agent_send_message_failed',
      tags: { status: 503, operation: undefined, retryAfterSeconds: 30 }
    })
  })

  it('still sends a 402 without an admission body to Sentry', async () => {
    const postMessage = vi
      .fn<
        (threadId: string, req: PostMessageInput) => Promise<AgentTurnAccepted>
      >()
      .mockRejectedValue(
        new AgentApiError('payment required', 402, {
          error: { message: 'payment required', type: 'PAYMENT_REQUIRED' }
        })
      )
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source
    })
    session.start()

    expect(await session.sendMessage('make a cat')).toBe(false)
    expect(reportError).toHaveBeenCalledWith(expect.any(AgentApiError), {
      surface: 'agent',
      errorType: 'agent_send_message_failed',
      tags: { status: 402, operation: undefined, retryAfterSeconds: undefined }
    })
  })

  it('tags a send failure with its status and operation so a thin alert stays diagnosable (PM-2103)', async () => {
    const postMessage = vi
      .fn<
        (threadId: string, req: PostMessageInput) => Promise<AgentTurnAccepted>
      >()
      .mockRejectedValue(
        new AgentApiError('', 503, undefined, undefined, 'post_thread_message')
      )
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source
    })
    session.start()

    expect(await session.sendMessage('boom again')).toBe(false)
    expect(reportError).toHaveBeenCalledWith(expect.any(AgentApiError), {
      surface: 'agent',
      errorType: 'agent_send_message_failed',
      tags: {
        status: 503,
        operation: 'post_thread_message',
        retryAfterSeconds: undefined
      }
    })
  })

  it('keeps rejected attachment names inline without reporting them', async () => {
    const message =
      'private-client-name.pdf is not a file type the agent accepts'
    const postMessage = vi
      .fn<
        (threadId: string, req: PostMessageInput) => Promise<AgentTurnAccepted>
      >()
      .mockRejectedValue(
        new AgentApiError(message, 422, {
          type: 'ATTACHMENT_TYPE_NOT_ACCEPTED',
          rejected: ['private-client-name.pdf'],
          rejected_count: 1
        })
      )
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source
    })
    session.start()

    expect(await session.sendMessage('use this attachment')).toBe(false)
    expect(session.entries.value.at(-1)).toMatchObject({
      role: 'user',
      text: 'use this attachment',
      pending: {
        status: 'failed',
        failure: {
          kind: 'request',
          message: `Message failed to send: ${message}`
        }
      }
    })
    expect(reportError).not.toHaveBeenCalled()
  })

  it('still reports a 422 send failure that is not an attachment refusal', async () => {
    const postMessage = vi
      .fn<
        (threadId: string, req: PostMessageInput) => Promise<AgentTurnAccepted>
      >()
      .mockRejectedValue(
        new AgentApiError('content too long', 422, {
          type: 'VALIDATION_ERROR'
        })
      )
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source
    })
    session.start()

    expect(await session.sendMessage('use this attachment')).toBe(false)
    expect(reportError).toHaveBeenCalledWith(expect.any(AgentApiError), {
      surface: 'agent',
      errorType: 'agent_send_message_failed',
      tags: { status: 422, operation: undefined, retryAfterSeconds: undefined }
    })
  })

  it('(l) newChat keeps the active turn running instead of cancelling it', async () => {
    const cancelMessage = vi.fn<
      (threadId: string, messageId: string) => Promise<AgentCancelAccepted>
    >(async () => ({ status: 'cancelling' }))
    const getMessages = vi.fn(
      async (threadId: string): Promise<AgentMessages> =>
        threadId === 'th-1' ? [historyRow(1, 'user', 'turn-A', 'go')] : []
    )
    const rest = fakeRest({ cancelMessage, getMessages })
    const { source, emit } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()

    await session.sendMessage('go')
    emit(delta('msg-1', 'work'))
    expect(session.isStreaming.value).toBe(true)

    session.newChat()

    expect(cancelMessage).not.toHaveBeenCalled()
    expect(session.entries.value).toHaveLength(0)
    expect(session.threadId.value).toBeNull()

    emit(delta('msg-1', 'ing'))
    await session.loadThread('th-1')

    expect(session.isStreaming.value).toBe(true)
    emit(done('msg-1'))
    const assistant = session.entries.value.at(-1)
    expect(assistant?.role).toBe('assistant')
    if (assistant?.role === 'assistant')
      expect(assistant.parts).toEqual([
        { type: 'text', text: 'working', state: 'done' }
      ])
    expect(session.isStreaming.value).toBe(false)
  })

  it('(l2) switching threads keeps the turn streaming and re-attaches on return', async () => {
    const cancelMessage = vi.fn<
      (threadId: string, messageId: string) => Promise<AgentCancelAccepted>
    >(async () => ({ status: 'cancelling' }))
    const getMessages = vi.fn(
      async (threadId: string): Promise<AgentMessages> =>
        threadId === 'th-1' ? [historyRow(1, 'user', 'turn-A', 'go')] : []
    )
    const rest = fakeRest({ cancelMessage, getMessages })
    const { source, emit } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()

    await session.sendMessage('go')
    emit(delta('msg-1', 'work'))

    await session.loadThread('th-2')
    expect(cancelMessage).not.toHaveBeenCalled()
    expect(session.entries.value).toHaveLength(0)
    expect(session.isStreaming.value).toBe(false)

    emit(delta('msg-1', 'ing'))
    expect(session.entries.value).toHaveLength(0)

    await session.loadThread('th-1')
    expect(session.isStreaming.value).toBe(true)
    expect(session.entries.value.map((e) => e.role)).toEqual([
      'user',
      'assistant'
    ])
    const resumed = session.entries.value.at(-1)
    expect(resumed?.role).toBe('assistant')
    if (resumed?.role === 'assistant')
      expect(resumed.parts).toEqual([
        { type: 'text', text: 'working', state: 'streaming' }
      ])

    emit(delta('msg-1', '!'))
    emit(done('msg-1'))
    const assistant = session.entries.value.at(-1)
    expect(assistant?.role).toBe('assistant')
    if (assistant?.role === 'assistant')
      expect(assistant.parts).toEqual([
        { type: 'text', text: 'working!', state: 'done' }
      ])
    expect(session.isStreaming.value).toBe(false)
  })

  it('(l3) a turn that completes while away renders from history without duplication', async () => {
    const getMessages = vi.fn(
      async (threadId: string): Promise<AgentMessages> =>
        threadId === 'th-1'
          ? [
              historyRow(1, 'user', 'turn-A', 'go'),
              historyRow(2, 'assistant', 'turn-A', 'done deal', 'msg-1')
            ]
          : []
    )
    const rest = fakeRest({ getMessages })
    const { source, emit } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()

    await session.sendMessage('go')
    emit(delta('msg-1', 'done'))
    await session.loadThread('th-2')
    emit(delta('msg-1', ' deal'))
    emit(done('msg-1'))

    await session.loadThread('th-1')
    expect(session.isStreaming.value).toBe(false)
    expect(session.entries.value.map((e) => e.role)).toEqual([
      'user',
      'assistant'
    ])
    const assistant = session.entries.value.at(-1)
    expect(assistant?.role).toBe('assistant')
    if (assistant?.role === 'assistant')
      expect(assistant.parts).toEqual([
        { type: 'text', text: 'done deal', state: 'done' }
      ])
  })

  it("(l4) a background turn cannot bleed into another thread's live turn", async () => {
    const postMessage = vi
      .fn<
        (threadId: string, req: PostMessageInput) => Promise<AgentTurnAccepted>
      >()
      .mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-1' })
      .mockResolvedValueOnce({ thread_id: 'th-2', message_id: 'msg-2' })
    const rest = fakeRest({ postMessage })
    const { source, emit } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()

    await session.sendMessage('first')
    emit(delta('msg-1', 'A'))

    await session.loadThread('th-2')
    await session.sendMessage('second')
    emit(deltaIn('th-2', 'msg-2', 'B'))
    emit(delta('msg-1', 'A2'))
    emit(doneIn('th-1', 'msg-1'))

    expect(session.isStreaming.value).toBe(true)
    const assistant = session.entries.value.at(-1)
    expect(assistant?.role).toBe('assistant')
    if (assistant?.role === 'assistant')
      expect(assistant.parts).toEqual([
        { type: 'text', text: 'B', state: 'streaming' }
      ])
  })

  it('(l5) a done landing during the return hydrate still renders the full reply', async () => {
    let resolveHistory: ((rows: AgentMessages) => void) | undefined
    const getMessages = vi.fn((threadId: string): Promise<AgentMessages> =>
      threadId === 'th-1'
        ? new Promise((resolve) => {
            resolveHistory = resolve
          })
        : Promise.resolve([])
    )
    const rest = fakeRest({ getMessages })
    const { source, emit } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()

    await session.sendMessage('go')
    emit(delta('msg-1', 'the full'))
    await session.loadThread('th-2')
    emit(delta('msg-1', ' reply'))

    const returning = session.loadThread('th-1')
    emit(done('msg-1'))
    resolveHistory?.([historyRow(1, 'user', 'turn-A', 'go')])
    await returning

    expect(session.isStreaming.value).toBe(false)
    expect(session.entries.value.map((e) => e.role)).toEqual([
      'user',
      'assistant'
    ])
    const assistant = session.entries.value.at(-1)
    expect(assistant?.role).toBe('assistant')
    if (assistant?.role === 'assistant')
      expect(assistant.parts).toEqual([
        { type: 'text', text: 'the full reply', state: 'done' }
      ])
  })

  it('(l6) a stale same-thread load resolving last cannot detach the resumed turn', async () => {
    const pending: Array<{
      threadId: string
      resolve: (rows: AgentMessages) => void
    }> = []
    const getMessages = vi.fn(
      (threadId: string): Promise<AgentMessages> =>
        new Promise((resolve) => {
          pending.push({ threadId, resolve })
        })
    )
    const rest = fakeRest({ getMessages })
    const { source, emit } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()

    await session.sendMessage('go')
    emit(delta('msg-1', 'work'))

    const staleSameThread = session.loadThread('th-1')
    const detour = session.loadThread('th-2')
    session.forgetChat('th-1')
    const current = session.loadThread('th-1')

    pending[2].resolve([historyRow(1, 'user', 'turn-A', 'go')])
    await current
    expect(session.isStreaming.value).toBe(true)

    pending[1].resolve([])
    await detour
    pending[0].resolve([historyRow(1, 'user', 'turn-A', 'go')])
    await staleSameThread
    expect(session.isStreaming.value).toBe(true)

    emit(delta('msg-1', 'ing'))
    emit(done('msg-1'))
    const assistant = session.entries.value.at(-1)
    expect(assistant?.role).toBe('assistant')
    if (assistant?.role === 'assistant')
      expect(assistant.parts).toEqual([
        { type: 'text', text: 'working', state: 'done' }
      ])
  })

  it('(l7) double-clicking the same history row keeps the turn attached', async () => {
    const getMessages = vi.fn(
      async (threadId: string): Promise<AgentMessages> =>
        threadId === 'th-1' ? [historyRow(1, 'user', 'turn-A', 'go')] : []
    )
    const rest = fakeRest({ getMessages })
    const { source, emit } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()

    await session.sendMessage('go')
    emit(delta('msg-1', 'work'))

    await Promise.all([session.loadThread('th-1'), session.loadThread('th-1')])
    expect(session.isStreaming.value).toBe(true)
    expect(session.entries.value.map((e) => e.role)).toEqual([
      'user',
      'assistant'
    ])

    emit(delta('msg-1', 'ing'))
    emit(done('msg-1'))
    const assistant = session.entries.value.at(-1)
    expect(assistant?.role).toBe('assistant')
    if (assistant?.role === 'assistant')
      expect(assistant.parts).toEqual([
        { type: 'text', text: 'working', state: 'done' }
      ])
  })

  it('(l8) a background turn that finished during a socket drop is settled from REST on reconnect', async () => {
    const getMessages = vi.fn(
      async (threadId: string): Promise<AgentMessages> =>
        threadId === 'th-1'
          ? [
              historyRow(1, 'user', 'msg-1', 'go'),
              historyRow(2, 'assistant', 'msg-1', 'from server', 'msg-1')
            ]
          : []
    )
    const rest = fakeRest({ getMessages })
    const { source, emit, status } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()
    status(true)

    await session.sendMessage('go')
    emit(delta('msg-1', 'partial'))
    await session.loadThread('th-2')
    const getsBefore = getMessages.mock.calls.length

    status(false)
    status(true)
    await vi.waitFor(() =>
      expect(
        getMessages.mock.calls.slice(getsBefore).map(([threadId]) => threadId)
      ).toEqual(['th-1'])
    )

    await session.loadThread('th-1')
    expect(session.isStreaming.value).toBe(false)
    expect(session.entries.value.map((e) => e.role)).toEqual([
      'user',
      'assistant'
    ])
    const assistant = session.entries.value.at(-1)
    assert(assistant?.role === 'assistant')
    expect(assistant.parts).toEqual([
      { type: 'text', text: 'from server', state: 'done' }
    ])
  })

  it('(l9) two backgrounded threads accumulate independently and resume live', async () => {
    const postMessage = vi
      .fn<
        (threadId: string, req: PostMessageInput) => Promise<AgentTurnAccepted>
      >()
      .mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-1' })
      .mockResolvedValueOnce({ thread_id: 'th-2', message_id: 'msg-2' })
    const rest = fakeRest({ postMessage })
    const { source, emit } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()

    await session.sendMessage('first')
    emit(delta('msg-1', 'A'))
    await session.loadThread('th-2')
    await session.sendMessage('second')
    emit(deltaIn('th-2', 'msg-2', 'B'))
    await session.loadThread('th-3')

    emit(delta('msg-1', 'A2'))
    emit(deltaIn('th-2', 'msg-2', 'B2'))
    emit(doneIn('th-1', 'msg-1'))

    await session.loadThread('th-2')
    expect(session.isStreaming.value).toBe(true)
    const assistant = session.entries.value.at(-1)
    expect(assistant?.role).toBe('assistant')
    if (assistant?.role === 'assistant')
      expect(assistant.parts).toEqual([
        { type: 'text', text: 'BB2', state: 'streaming' }
      ])
  })

  it('(l10) a 404 thread load does not lose a stashed turn in another thread', async () => {
    const getMessages = vi.fn(
      async (threadId: string): Promise<AgentMessages> => {
        if (threadId === 'th-gone')
          throw new AgentApiError('gone', 404, undefined)
        return threadId === 'th-1'
          ? [historyRow(1, 'user', 'turn-A', 'go')]
          : []
      }
    )
    const rest = fakeRest({ getMessages })
    const { source, emit } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()

    await session.sendMessage('go')
    emit(delta('msg-1', 'work'))

    await session.loadThread('th-gone')
    expect(session.threadId.value).toBeNull()
    expect(localStorage.getItem(StorageKeys.agentThread('personal'))).toBe(
      'th-1'
    )

    await session.loadThread('th-1')
    expect(session.isStreaming.value).toBe(true)
    emit(delta('msg-1', 'ing'))
    emit(done('msg-1'))
    const assistant = session.entries.value.at(-1)
    expect(assistant?.role).toBe('assistant')
    if (assistant?.role === 'assistant')
      expect(assistant.parts).toEqual([
        { type: 'text', text: 'working', state: 'done' }
      ])
  })

  it('(l11) an explicit Stop cancels only the displayed turn, not backgrounded ones', async () => {
    const postMessage = vi
      .fn<
        (threadId: string, req: PostMessageInput) => Promise<AgentTurnAccepted>
      >()
      .mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-1' })
      .mockResolvedValueOnce({ thread_id: 'th-2', message_id: 'msg-2' })
    const cancelMessage = vi.fn<
      (threadId: string, messageId: string) => Promise<AgentCancelAccepted>
    >(async () => ({ status: 'cancelling' }))
    const rest = fakeRest({ postMessage, cancelMessage })
    const { source, emit } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()

    await session.sendMessage('first')
    emit(delta('msg-1', 'A'))
    await session.loadThread('th-2')
    await session.sendMessage('second')

    await session.stopTurn()
    expect(cancelMessage).toHaveBeenCalledTimes(1)
    expect(cancelMessage).toHaveBeenCalledWith('th-2', 'msg-2')

    emit(delta('msg-1', 'A2'))
    await session.loadThread('th-1')
    expect(session.isStreaming.value).toBe(true)
  })

  it('(l13) newChat during a pending thread load discards that load and keeps the stash', async () => {
    const resolvers: Array<(rows: AgentMessages) => void> = []
    const getMessages = vi.fn((threadId: string): Promise<AgentMessages> =>
      threadId === 'th-1'
        ? new Promise((resolve) => {
            resolvers.push(resolve)
          })
        : Promise.resolve([])
    )
    const rest = fakeRest({ getMessages })
    const { source, emit } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()

    await session.sendMessage('go')
    emit(delta('msg-1', 'work'))
    await session.loadThread('th-2')
    session.forgetChat('th-1')

    const pendingBack = session.loadThread('th-1')
    session.newChat()
    resolvers[0]([historyRow(1, 'user', 'turn-A', 'go')])
    await pendingBack

    expect(session.entries.value).toHaveLength(0)
    expect(session.threadId.value).toBeNull()

    emit(delta('msg-1', 'ing'))
    const returning = session.loadThread('th-1')
    resolvers[1]([historyRow(1, 'user', 'turn-A', 'go')])
    await returning
    expect(session.isStreaming.value).toBe(true)
    emit(done('msg-1'))
    const assistant = session.entries.value.at(-1)
    expect(assistant?.role).toBe('assistant')
    if (assistant?.role === 'assistant')
      expect(assistant.parts).toEqual([
        { type: 'text', text: 'working', state: 'done' }
      ])
  })

  it('(l14) a settled turn already inside a longer history is not duplicated', async () => {
    const getMessages = vi.fn(
      async (threadId: string): Promise<AgentMessages> =>
        threadId === 'th-1'
          ? [
              historyRow(1, 'user', 'turn-A', 'go'),
              historyRow(2, 'assistant', 'turn-A', 'the reply', 'msg-1'),
              historyRow(3, 'user', 'turn-B', 'newer question'),
              historyRow(4, 'assistant', 'turn-B', 'newer reply')
            ]
          : []
    )
    const rest = fakeRest({ getMessages })
    const { source, emit } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()

    await session.sendMessage('go')
    emit(delta('msg-1', 'the reply'))
    await session.loadThread('th-2')
    emit(done('msg-1'))

    await session.loadThread('th-1')
    expect(session.isStreaming.value).toBe(false)
    await vi.waitFor(() =>
      expect(session.entries.value.map((e) => e.role)).toEqual([
        'user',
        'assistant',
        'user',
        'assistant'
      ])
    )
  })

  it('(l15) reopening after a mid-turn close renders history, not a dead live turn', async () => {
    const getMessages = vi.fn(
      async (threadId: string): Promise<AgentMessages> =>
        threadId === 'th-1'
          ? [
              historyRow(1, 'user', 'turn-A', 'go'),
              historyRow(2, 'assistant', 'turn-A', 'from server')
            ]
          : []
    )
    const rest = fakeRest({ getMessages })

    const first = useAgentSession({ rest, events: fakeEvents().source })
    first.start()
    await first.sendMessage('go')
    expect(first.isStreaming.value).toBe(true)
    first.stop()
    await Promise.resolve()

    const second = useAgentSession({ rest, events: fakeEvents().source })
    second.start()
    await second.loadThread('th-1')

    expect(second.isStreaming.value).toBe(false)
    const assistant = second.entries.value.at(-1)
    expect(assistant?.role).toBe('assistant')
    if (assistant?.role === 'assistant')
      expect(assistant.parts).toEqual([
        { type: 'text', text: 'from server', state: 'done' }
      ])
  })

  it('(l16) a malformed done for a background turn defers to server history on return', async () => {
    const getMessages = vi.fn(
      async (threadId: string): Promise<AgentMessages> =>
        threadId === 'th-1'
          ? [
              historyRow(1, 'user', 'turn-A', 'go'),
              historyRow(2, 'assistant', 'turn-A', 'server truth')
            ]
          : []
    )
    const rest = fakeRest({ getMessages })
    const { source, emit } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()

    await session.sendMessage('go')
    emit(delta('msg-1', 'trunc'))
    await session.loadThread('th-2')

    emit({ type: 'agent_message_done', data: { message_id: 'msg-1' } })
    emit(delta('msg-1', 'ated tail that never lands'))

    await session.loadThread('th-1')
    expect(session.isStreaming.value).toBe(false)
    const assistant = session.entries.value.at(-1)
    expect(assistant?.role).toBe('assistant')
    if (assistant?.role === 'assistant')
      expect(assistant.parts).toEqual([
        { type: 'text', text: 'server truth', state: 'done' }
      ])
  })

  it('(l17) remounting the panel refreshes a surviving thread from history', async () => {
    const getMessages = vi.fn(
      async (threadId: string): Promise<AgentMessages> =>
        threadId === 'th-1'
          ? [
              historyRow(1, 'user', 'go', 'go'),
              historyRow(2, 'assistant', 'go', 'finished while closed')
            ]
          : []
    )
    const rest = fakeRest({ getMessages })

    const first = useAgentSession({ rest, events: fakeEvents().source })
    first.start()
    await first.sendMessage('go')
    first.stop()
    await Promise.resolve()

    const second = useAgentSession({ rest, events: fakeEvents().source })
    second.start()

    await vi.waitFor(() => {
      const assistant = second.entries.value.at(-1)
      expect(assistant?.role).toBe('assistant')
      if (assistant?.role === 'assistant')
        expect(assistant.parts).toEqual([
          { type: 'text', text: 'finished while closed', state: 'done' }
        ])
    })
    expect(second.isStreaming.value).toBe(false)
  })

  it('(l18) agent_active_tab routes to the workflow dep only for the displayed thread', async () => {
    const activeTab = vi.fn()
    const rest = fakeRest()
    const { source, emit } = fakeEvents()
    const session = useAgentSession({
      rest,
      events: source,
      workflow: { current: () => undefined, adopted: vi.fn(), activeTab }
    })
    session.start()
    await session.sendMessage('go')

    emit(
      wire({
        type: 'agent_active_tab',
        data: {
          workflow_id: 'wf-9',
          name: 'Video test',
          thread_id: 'th-OTHER'
        }
      })
    )
    expect(activeTab).not.toHaveBeenCalled()

    emit(
      wire({
        type: 'agent_active_tab',
        data: { workflow_id: 'wf-9', name: 'Video test', thread_id: 'th-1' }
      })
    )
    expect(activeTab).toHaveBeenCalledWith(
      expect.objectContaining({ workflow_id: 'wf-9', name: 'Video test' })
    )

    emit(
      wire({
        type: 'agent_active_tab',
        data: { workflow_id: 'wf-10' }
      })
    )
    expect(activeTab).toHaveBeenCalledWith(
      expect.objectContaining({ workflow_id: 'wf-10' })
    )
  })

  it('(l19) a backgrounded thread still records tab links in its own transcript', async () => {
    const activeTab = vi.fn()
    const rest = fakeRest()
    const { source, emit } = fakeEvents()
    const session = useAgentSession({
      rest,
      events: source,
      workflow: { current: () => undefined, adopted: vi.fn(), activeTab }
    })
    session.start()
    await session.sendMessage('go')
    emit(delta('msg-1', 'working'))
    await session.loadThread('th-2')

    emit(
      wire({
        type: 'agent_active_tab',
        data: { workflow_id: 'wf-9', message_id: 'msg-1', thread_id: 'th-1' }
      })
    )
    expect(activeTab).not.toHaveBeenCalled()

    await session.loadThread('th-1')
    const assistant = session.entries.value.at(-1)
    expect(assistant?.role).toBe('assistant')
    if (assistant?.role === 'assistant')
      expect(assistant.parts).toContainEqual({
        type: 'tabLink',
        workflowId: 'wf-9',
        name: undefined
      })
  })

  it('(m) a second send while the first POST is pending posts once and records a busy notice', async () => {
    let resolvePost: ((ack: AgentTurnAccepted) => void) | undefined
    const postMessage = vi
      .fn<
        (threadId: string, req: PostMessageInput) => Promise<AgentTurnAccepted>
      >()
      .mockImplementationOnce(
        () =>
          new Promise<AgentTurnAccepted>((resolve) => {
            resolvePost = resolve
          })
      )
    const rest = fakeRest({ postMessage })
    const session = useAgentSession({ rest, events: fakeEvents().source })
    session.start()

    const first = session.sendMessage('first')
    const second = await session.sendMessage(
      'second',
      undefined,
      undefined,
      undefined,
      undefined,
      'cm-second'
    )
    expect(second).toBe(false)
    expect(postMessage).toHaveBeenCalledTimes(1)

    const busyEntry = session.entries.value.find(
      (e) =>
        e.role === 'user' &&
        e.pending?.status === 'failed' &&
        e.pending.failure?.message === 'A message is already being sent'
    )
    expect(busyEntry).toBeDefined()
    expect(telemetry.trackAgentSendGated).toHaveBeenCalledWith({
      gate: 'composer',
      outcome: 'dropped',
      reason: 'send_busy',
      client_message_id: 'cm-second',
      held_ms: null,
      thread_id: null,
      client_session_id: expect.any(String)
    })

    resolvePost?.({ thread_id: 'th-1', message_id: 'msg-1' })
    await first

    expect(session.entries.value).toMatchObject([
      { id: 'msg-1', role: 'user', text: 'first' },
      { id: 'msg-1', role: 'assistant' },
      {
        id: 'cm-second',
        role: 'user',
        text: 'second',
        pending: {
          status: 'failed',
          failure: { message: 'A message is already being sent' }
        }
      }
    ])
  })

  it('orders an earlier failure before and a concurrent send_busy failure after the accepted starter', async () => {
    let resolveStarter: ((ack: AgentTurnAccepted) => void) | undefined
    const postMessage = vi
      .fn<AgentRestClient['postMessage']>()
      .mockRejectedValueOnce(
        new AgentApiError('Server failed before accepting', 500, undefined)
      )
      .mockImplementationOnce(
        () =>
          new Promise<AgentTurnAccepted>((resolve) => {
            resolveStarter = resolve
          })
      )
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source
    })
    session.start()

    expect(
      await session.sendMessage(
        'earlier failure',
        undefined,
        undefined,
        undefined,
        undefined,
        'cm-earlier'
      )
    ).toBe(false)

    const starter = session.sendMessage(
      'starter',
      undefined,
      undefined,
      undefined,
      undefined,
      'cm-starter'
    )
    expect(
      await session.sendMessage(
        'busy while starter in flight',
        undefined,
        undefined,
        undefined,
        undefined,
        'cm-busy'
      )
    ).toBe(false)

    resolveStarter?.({ thread_id: 'th-mixed', message_id: 'msg-starter' })
    expect(await starter).toBe(true)

    expect(session.entries.value).toMatchObject([
      {
        id: 'cm-earlier',
        role: 'user',
        text: 'earlier failure',
        pending: { status: 'failed' }
      },
      { id: 'msg-starter', role: 'user', text: 'starter' },
      { id: 'msg-starter', role: 'assistant' },
      {
        id: 'cm-busy',
        role: 'user',
        text: 'busy while starter in flight',
        pending: {
          status: 'failed',
          failure: { message: 'A message is already being sent' }
        }
      }
    ])
  })

  it('batch-adopts multiple blank-chat failures, keeps reload backups bound, and lets an adopted failure be deleted', async () => {
    const postMessage = vi
      .fn<AgentRestClient['postMessage']>()
      .mockRejectedValueOnce(new AgentApiError('First fail', 500, undefined))
      .mockRejectedValueOnce(new AgentApiError('Second fail', 500, undefined))
      .mockResolvedValueOnce({ thread_id: 'th-multi', message_id: 'msg-3' })
    const conversation = useAgentConversationStore()
    const composer = useAgentComposerStore()
    composer.trackDraftThread(null)
    conversation.onBlankChatFailuresBound(
      ({ clientMessageIds, threadId, acceptedTurnId }) => {
        composer.rebindPendingSendDrafts(
          clientMessageIds,
          threadId,
          acceptedTurnId
        )
      }
    )

    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source
    })
    session.start()

    for (const [id, text] of [
      ['cm-fail-1', 'Repeated prompt'],
      ['cm-fail-2', 'Second failed prompt']
    ] as const) {
      composer.holdPendingSendDraft(id, {
        text,
        expectedText: text,
        workflowReferences: []
      })
      expect(
        await session.sendMessage(
          text,
          undefined,
          undefined,
          undefined,
          undefined,
          id
        )
      ).toBe(false)
    }

    expect(
      await session.sendMessage(
        'Repeated prompt',
        undefined,
        undefined,
        undefined,
        undefined,
        'cm-accepted'
      )
    ).toBe(true)

    expect(session.entries.value).toMatchObject([
      {
        id: 'cm-fail-1',
        role: 'user',
        text: 'Repeated prompt',
        pending: { status: 'failed' }
      },
      {
        id: 'cm-fail-2',
        role: 'user',
        text: 'Second failed prompt',
        pending: { status: 'failed' }
      },
      { id: 'msg-3', role: 'user', text: 'Repeated prompt' },
      { id: 'msg-3', role: 'assistant' }
    ])

    conversation.takePendingSend('cm-fail-2')
    composer.clearPendingSendDraft('cm-fail-2')
    expect(session.entries.value).toMatchObject([
      {
        id: 'cm-fail-1',
        role: 'user',
        text: 'Repeated prompt',
        pending: { status: 'failed' }
      },
      { id: 'msg-3', role: 'user', text: 'Repeated prompt' },
      { id: 'msg-3', role: 'assistant' }
    ])

    await nextTick()
    composer.$dispose()
    delete getActivePinia()?.state.value[composer.$id]
    const reloadedComposer = useAgentComposerStore()
    reloadedComposer.trackDraftThread('th-multi')
    reloadedComposer.reconcilePendingSendDraft('th-multi', [
      { turnId: 'msg-3', text: 'Repeated prompt' }
    ])
    expect(reloadedComposer.draft).toBe('Repeated prompt')
  })

  it('(o) a malformed done for the active turn settles it; a foreign malformed done does not', async () => {
    const rest = fakeRest()
    const { source, emit } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()

    await session.sendMessage('go')
    emit(delta('msg-1', 'partial'))
    expect(session.isStreaming.value).toBe(true)

    emit({ type: 'agent_message_done', data: { message_id: 'msg-OTHER' } })
    expect(session.isStreaming.value).toBe(true)

    emit({ type: 'agent_message_done', data: { message_id: 'msg-1' } })
    expect(session.isStreaming.value).toBe(false)
  })

  it('(p) non-object and foreign host frames are dropped silently mid-turn', async () => {
    const rest = fakeRest()
    const { source, emit } = fakeEvents()
    const session = useAgentSession({ rest, events: source })
    session.start()

    await session.sendMessage('go')
    emit(delta('msg-1', 'working'))
    expect(session.isStreaming.value).toBe(true)

    emit('not an object')
    emit({ type: 'status', data: { sid: 1 } })

    expect(session.isStreaming.value).toBe(true)
    expect(session.entries.value.map((e) => e.role)).toEqual([
      'user',
      'assistant'
    ])
    expect(session.notices.value).toHaveLength(0)
  })

  // PM-1660: the gate has to be taken in sendMessage, before performSend
  // awaits prepareWorkflow(), and released however the POST settles. Without
  // these two cases the wiring can be removed or moved into the success branch
  // with every agent unit suite still green — only the @cloud spec notices,
  // and only on the success path.
  it.for([
    ['resolves', (resolve: () => void) => resolve()],
    ['rejects', (_resolve: () => void, reject: () => void) => reject()]
  ] as const)(
    'holds the send gate from send until the POST %s, across New Chat',
    async ([, settlePost]) => {
      let settle: () => void = () => {}
      const postMessage = vi.fn(
        () =>
          new Promise<AgentTurnAccepted>((resolve, reject) => {
            settle = () =>
              settlePost(
                () =>
                  resolve({
                    thread_id: 'th-1',
                    message_id: 'msg-1',
                    workflow_id: 'wf-1'
                  }),
                () => reject(new Error('post failed'))
              )
          })
      )
      const rest = fakeRest({ postMessage })
      const session = useAgentSession({ rest, events: fakeEvents().source })
      session.start()
      const gate = useAgentSendGateStore()

      const sent = session.sendMessage('go')
      await vi.waitFor(() => expect(postMessage).toHaveBeenCalled())
      session.newChat('new_chat_button')

      expect(gate.isSending).toBe(true)
      settle()
      await sent

      expect(gate.isSending).toBe(false)
    }
  )
})

describe('thread resume (B17)', () => {
  const HISTORY: AgentMessages = [
    {
      id: 'row-1',
      thread_id: 'th-9',
      seq: 0,
      role: 'user',
      status: 'complete',
      turn_id: 'turn-1',
      content: { text: 'build a duck' }
    },
    {
      id: 'row-2',
      thread_id: 'th-9',
      seq: 1,
      role: 'assistant',
      status: 'complete',
      turn_id: 'turn-1',
      content: { text: 'Duck workflow ready.' }
    }
  ]

  beforeEach(() => {
    localStorage.clear()
  })

  it('restores the persisted thread and hydrates its transcript on start', async () => {
    localStorage.setItem(StorageKeys.agentThread('personal'), 'th-9')
    const getMessages = vi.fn(async (): Promise<AgentMessages> => HISTORY)
    const session = useAgentSession({
      rest: fakeRest({ getMessages }),
      events: fakeEvents().source
    })
    session.start()
    await vi.waitFor(() => expect(getMessages).toHaveBeenCalledWith('th-9'))
    await vi.waitFor(() => expect(session.entries.value).toHaveLength(2))

    const [user, assistant] = session.entries.value
    expect(user).toMatchObject({ role: 'user', text: 'build a duck' })
    expect(assistant).toMatchObject({ role: 'assistant', streaming: false })
    expect(session.threadId.value).toBe('th-9')
    expect(session.isStreaming.value).toBe(false)
  })

  it('reconciles a hydrated streaming turn without waiting for a socket transition', async () => {
    localStorage.setItem(StorageKeys.agentThread('personal'), 'th-9')
    const streaming = HISTORY.map((row) =>
      row.role === 'assistant'
        ? { ...row, status: 'streaming' as const, content: {} }
        : row
    )
    const getMessages = vi
      .fn<() => Promise<AgentMessages>>()
      .mockResolvedValueOnce(streaming)
      .mockResolvedValueOnce(HISTORY)
    const session = useAgentSession({
      rest: fakeRest({ getMessages }),
      events: fakeEvents().source
    })

    session.start()

    await vi.waitFor(() => expect(getMessages).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(session.isStreaming.value).toBe(false))
    expect(session.entries.value.at(-1)).toMatchObject({
      role: 'assistant',
      parts: [{ type: 'text', text: 'Duck workflow ready.' }]
    })
  })

  it('forgets a stale persisted thread on 404 without surfacing an error', async () => {
    localStorage.setItem(StorageKeys.agentThread('personal'), 'th-gone')
    const onThreadActivated = vi.fn()
    const getMessages = vi.fn(async (): Promise<AgentMessages> => {
      throw new AgentApiError('not found', 404, null)
    })
    const session = useAgentSession({
      rest: fakeRest({ getMessages }),
      events: fakeEvents().source,
      onThreadActivated
    })
    session.start()
    await vi.waitFor(() =>
      expect(
        localStorage.getItem(StorageKeys.agentThread('personal'))
      ).toBeNull()
    )
    expect(session.threadId.value).toBeNull()
    expect(session.entries.value).toHaveLength(0)
    expect(session.notices.value).toHaveLength(0)
    await vi.waitFor(() =>
      expect(onThreadActivated).toHaveBeenLastCalledWith(null)
    )
  })

  it('persists the thread on send and clears it on newChat', async () => {
    const session = useAgentSession({
      rest: fakeRest(),
      events: fakeEvents().source
    })
    session.start()
    await session.sendMessage('hello')
    expect(localStorage.getItem(StorageKeys.agentThread('personal'))).toBe(
      'th-1'
    )

    session.newChat()
    expect(localStorage.getItem(StorageKeys.agentThread('personal'))).toBeNull()
    expect(useAgentConversationStore().threadId).toBeNull()
  })

  it('panel reopen refreshes the surviving conversation without losing the sent message', async () => {
    const getMessages = vi.fn(async (): Promise<AgentMessages> => [
      historyRow(1, 'user', 'turn-A', 'live message'),
      historyRow(2, 'assistant', 'turn-A', 'finished while closed')
    ])
    const rest = fakeRest({ getMessages })
    const first = useAgentSession({ rest, events: fakeEvents().source })
    first.start()
    await first.sendMessage('live message')
    first.stop()
    await Promise.resolve()

    const second = useAgentSession({ rest, events: fakeEvents().source })
    second.start()
    expect(
      second.entries.value.some(
        (entry) => entry.role === 'user' && entry.text === 'live message'
      )
    ).toBe(true)
    await vi.waitFor(() => {
      expect(getMessages).toHaveBeenCalledWith('th-1')
      const assistant = second.entries.value.at(-1)
      expect(assistant?.role).toBe('assistant')
      if (assistant?.role === 'assistant')
        expect(assistant.parts).toEqual([
          { type: 'text', text: 'finished while closed', state: 'done' }
        ])
    })
  })

  it('loadThread adopts, persists and hydrates a chat picked from history', async () => {
    const getMessages = vi.fn(async (): Promise<AgentMessages> => HISTORY)
    const session = useAgentSession({
      rest: fakeRest({ getMessages }),
      events: fakeEvents().source
    })
    session.start()

    await session.loadThread('th-9')

    expect(getMessages).toHaveBeenCalledWith('th-9')
    expect(session.threadId.value).toBe('th-9')
    expect(localStorage.getItem(StorageKeys.agentThread('personal'))).toBe(
      'th-9'
    )
    await vi.waitFor(() => expect(session.entries.value).toHaveLength(2))
    expect(session.entries.value[0]).toMatchObject({
      role: 'user',
      text: 'build a duck'
    })
  })

  it('ignores an unscoped thread from an unknown account', () => {
    localStorage.setItem('Comfy.Agent.ThreadId', 'th-other-account')
    const getMessages = vi.fn(async (): Promise<AgentMessages> => HISTORY)
    const session = useAgentSession({
      rest: fakeRest({ getMessages }),
      events: fakeEvents().source
    })

    session.start()

    expect(getMessages).not.toHaveBeenCalled()
    expect(session.threadId.value).toBeNull()
    expect(localStorage.getItem('Comfy.Agent.ThreadId')).toBeNull()
  })

  it('restores only the active team workspace thread', async () => {
    sessionStorage.setItem(
      'Comfy.Workspace.Current',
      JSON.stringify({ type: 'team', id: 'workspace-b' })
    )
    localStorage.setItem(StorageKeys.agentThread('workspace-a'), 'th-a')
    localStorage.setItem(StorageKeys.agentThread('workspace-b'), 'th-b')
    const getMessages = vi.fn(async (): Promise<AgentMessages> => HISTORY)
    const session = useAgentSession({
      rest: fakeRest({ getMessages }),
      events: fakeEvents().source
    })

    session.start()

    await vi.waitFor(() => expect(getMessages).toHaveBeenCalledWith('th-b'))
    expect(session.threadId.value).toBe('th-b')
    expect(localStorage.getItem(StorageKeys.agentThread('workspace-a'))).toBe(
      'th-a'
    )
  })

  it('invalidates an in-flight workflow restoration when starting a new chat', async () => {
    let finishRestore = () => {}
    let stillCurrent = () => true
    const restored = vi.fn(
      async (_id: string | undefined, isCurrent: () => boolean) => {
        stillCurrent = isCurrent
        await new Promise<void>((resolve) => {
          finishRestore = resolve
        })
        return true
      }
    )
    const session = useAgentSession({
      rest: fakeRest({
        getMessages: vi.fn(async () => [
          historyRow(1, 'user', 'turn-a', 'Prompt')
        ])
      }),
      events: fakeEvents().source,
      workflow: { current: () => undefined, adopted: vi.fn(), restored }
    })
    session.start()
    const first = session.loadThread('first')
    await vi.waitFor(() => expect(restored).toHaveBeenCalledOnce())
    expect(stillCurrent()).toBe(true)
    session.newChat()
    expect(stillCurrent()).toBe(false)
    finishRestore()
    await first
  })

  it('keeps the first restoration stale when a later thread finishes loading', async () => {
    let releaseFirst = () => {}
    let firstIsCurrent = () => true
    const restored = vi
      .fn(async (_id: string | undefined, _isCurrent: () => boolean) => true)
      .mockImplementationOnce(
        async (_id: string | undefined, isCurrent: () => boolean) => {
          firstIsCurrent = isCurrent
          await new Promise<void>((resolve) => {
            releaseFirst = resolve
          })
          return true
        }
      )
    const session = useAgentSession({
      rest: fakeRest({
        getMessages: vi.fn(async () => [
          historyRow(1, 'user', 'turn', 'Prompt')
        ])
      }),
      events: fakeEvents().source,
      workflow: { current: () => undefined, adopted: vi.fn(), restored }
    })
    session.start()
    const first = session.loadThread('first')
    await vi.waitFor(() => expect(restored).toHaveBeenCalledOnce())
    await session.loadThread('second')
    expect(firstIsCurrent()).toBe(false)
    releaseFirst()
    await first
    expect(session.threadId.value).toBe('second')
  })

  it('restores the target from the latest persisted user message', async () => {
    const older = historyRow(1, 'user', 'turn-a', 'First')
    older.workflow_id = 'wf-a'
    const latest = historyRow(3, 'user', 'turn-b', 'Second')
    latest.workflow_id = 'wf-b'
    const restored = vi.fn()
    const session = useAgentSession({
      rest: fakeRest({
        getMessages: vi.fn(async (): Promise<AgentMessages> => [
          latest,
          historyRow(2, 'assistant', 'turn-a', 'Done'),
          older
        ])
      }),
      events: fakeEvents().source,
      workflow: {
        current: () => undefined,
        adopted: vi.fn(),
        restored
      }
    })
    session.start()

    await session.loadThread('th-9')

    expect(restored).toHaveBeenCalledWith('wf-b', expect.any(Function))
  })

  it('reports an unsuccessful history selection when its workflow cannot open', async () => {
    const session = useAgentSession({
      rest: fakeRest({
        getMessages: vi.fn(async () => [
          historyRow(1, 'user', 'turn', 'Prompt')
        ])
      }),
      events: fakeEvents().source,
      workflow: {
        current: () => undefined,
        adopted: vi.fn(),
        restored: async () => false
      }
    })
    session.start()

    expect(await session.loadThread('th-history')).toBe(false)
  })
})

describe('app:agent_error telemetry (TEL-8)', () => {
  beforeEach(() => {
    localStorage.clear()
    telemetry.trackAgentError.mockClear()
    vi.mocked(reportError).mockClear()
  })

  it('reports unexpected agent failures to the unified error sinks', async () => {
    const { source, emit } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({
        getMessages: vi.fn(async () => {
          throw new Error('history boom')
        }),
        cancelMessage: vi.fn(async () => {
          throw new AgentApiError('cancel boom', 500, null)
        })
      }),
      events: source
    })
    session.start()
    await session.loadThread('th-9')
    await session.sendMessage('go')
    await session.stopTurn()
    emit({ type: 'agent_message_done', data: { thread_id: 'th-1' } })

    const errorTypes = vi
      .mocked(reportError)
      .mock.calls.map(([, options]) => options.errorType)
    expect(errorTypes).toEqual([
      'agent_history_load_failed',
      'agent_cancel_turn_failed',
      'agent_malformed_stream_event'
    ])
  })

  it('dedupes interleaved malformed frames per turn in A-B-A order', async () => {
    const postMessage = vi
      .fn<
        (threadId: string, req: PostMessageInput) => Promise<AgentTurnAccepted>
      >()
      .mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-1' })
      .mockResolvedValueOnce({ thread_id: 'th-2', message_id: 'msg-2' })
    const { source, emit } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: source
    })
    session.start()
    await session.sendMessage('first')
    await session.loadThread('th-2')
    await session.sendMessage('second')
    telemetry.trackAgentError.mockClear()

    emit({ type: 'agent_message_delta', data: { message_id: 'msg-2' } })
    emit({ type: 'agent_message_delta', data: { message_id: 'msg-1' } })
    emit({ type: 'agent_message_delta', data: { message_id: 'msg-2' } })

    expect(telemetry.trackAgentError).toHaveBeenCalledTimes(2)
  })

  it('reports idle malformed frames again after switching threads', async () => {
    const { source, emit } = fakeEvents()
    const session = useAgentSession({ rest: fakeRest(), events: source })
    session.start()

    emit({ type: 'agent_message_done', data: { thread_id: 'th-1' } })
    await session.loadThread('th-2')
    emit({ type: 'agent_message_done', data: { thread_id: 'th-2' } })

    expect(telemetry.trackAgentError).toHaveBeenCalledTimes(2)
  })

  it('groups malformed frames under one Sentry issue, detail in context', async () => {
    const { source, emit } = fakeEvents()
    const session = useAgentSession({ rest: fakeRest(), events: source })
    session.start()

    emit({ type: 'agent_message_done', data: { thread_id: 'th-1' } })

    const [error, options] = vi.mocked(reportError).mock.calls[0]
    expect((error as Error).message).toBe('Malformed agent stream event')
    expect(options.tags?.event_type).toBe('agent_message_done')
    expect(options.context?.issues).toEqual(expect.any(Array))
  })

  it('reports a rejected send to the unified error sinks', async () => {
    const rest = fakeRest({
      postMessage: vi.fn(async () => {
        throw new AgentApiError('boom', 500, null)
      })
    })
    const session = useAgentSession({ rest, events: fakeEvents().source })
    session.start()

    await session.sendMessage('make me a cat')

    expect(reportError).toHaveBeenCalledWith(expect.any(AgentApiError), {
      surface: 'agent',
      errorType: 'agent_send_message_failed',
      tags: { status: 500, operation: undefined, retryAfterSeconds: undefined }
    })
  })

  it('tags a send-ack timeout with whether the deadline fired and how long the send ran', async () => {
    const timedOut = rememberSendAckTiming(
      rememberAgentRequestFailure(
        new AgentResponseUnreadableError(
          new DOMException('The user aborted a request.', 'AbortError')
        ),
        '/agent/threads/new/messages'
      ),
      { timedOut: true, elapsedMs: 60_004 }
    )
    const rest = fakeRest({
      postMessage: vi.fn(async () => {
        throw timedOut
      })
    })
    const session = useAgentSession({ rest, events: fakeEvents().source })
    session.start()

    await session.sendMessage('make me a cat')

    expect(reportError).toHaveBeenCalledWith(timedOut, {
      surface: 'agent',
      errorType: 'agent_send_message_failed',
      tags: {
        request_path: '/agent/threads/{threadId}/messages',
        request_error: 'AgentResponseUnreadableError',
        request_timed_out: true,
        request_elapsed_s: 60
      }
    })
    expect(telemetry.trackAgentError).toHaveBeenCalledWith(
      expect.objectContaining({
        request_timed_out: true,
        request_elapsed_s: 60
      })
    )
  })

  it('treats an HTML page in place of the send ack as an uncertain send without Retry, reported as a warning', async () => {
    const htmlPage = new AgentResponseUnreadableError(
      new SyntaxError(
        'Unexpected token \'<\', "<html><hea"... is not valid JSON'
      ),
      { htmlBody: true }
    )
    const rest = fakeRest({
      postMessage: vi.fn(async () => {
        throw htmlPage
      })
    })
    const session = useAgentSession({ rest, events: fakeEvents().source })
    session.start()

    expect(await session.sendMessage('make me a cat')).toBe(false)

    expect(session.entries.value.at(-1)).toMatchObject({
      role: 'user',
      pending: {
        status: 'failed',
        failure: {
          kind: 'request',
          message: enMessages.agent.sendFailedUncertain,
          retryable: false,
          uncertain: true
        }
      }
    })
    expect(reportError).toHaveBeenCalledExactlyOnceWith(htmlPage, {
      surface: 'agent',
      errorType: 'agent_send_html_response',
      level: 'warning',
      fingerprint: ['agent_send_html_response']
    })
    expect(telemetry.trackAgentError).toHaveBeenCalledWith(
      expect.objectContaining({
        failure_stage: 'post_acceptance',
        retryable: false
      })
    )
  })

  it('keeps the expected 404 history and 409 cancel races out of the sinks', async () => {
    const session = useAgentSession({
      rest: fakeRest({
        getMessages: vi.fn(async () => {
          throw new AgentApiError('gone', 404, null)
        }),
        cancelMessage: vi.fn(async () => {
          throw new AgentApiError('already done', 409, null)
        })
      }),
      events: fakeEvents().source
    })
    session.start()
    await session.loadThread('th-gone')
    await session.sendMessage('go')
    await session.stopTurn()

    expect(reportError).not.toHaveBeenCalled()
  })

  it('tracks a pre-acceptance request failure from a rejected postMessage', async () => {
    const rest = fakeRest({
      postMessage: vi.fn(async () => {
        throw new AgentApiError('boom', 500, null)
      })
    })
    const session = useAgentSession({ rest, events: fakeEvents().source })
    session.start()

    const ok = await session.sendMessage('make me a cat')

    expect(ok).toBe(false)
    expect(telemetry.trackAgentError).toHaveBeenCalledWith({
      error_class: 'request_failed',
      failure_stage: 'pre_acceptance',
      retryable: true,
      turn_accepted: false,
      ui_treatment: 'inline_notice'
    })
  })

  it('records the route, status and error name of a rejected postMessage', async () => {
    const rest = fakeRest({
      postMessage: vi.fn(async () => {
        throw rememberAgentRequestFailure(
          new AgentApiError('boom', 502, null),
          '/agent/threads/th-1/messages'
        )
      })
    })
    const session = useAgentSession({ rest, events: fakeEvents().source })
    session.start()

    await session.sendMessage('make me a cat')

    expect(telemetry.trackAgentError).toHaveBeenCalledWith(
      expect.objectContaining({
        error_class: 'request_failed',
        failure_stage: 'pre_acceptance',
        request_path: '/agent/threads/{threadId}/messages',
        request_status: 502,
        request_error: 'AgentApiError'
      })
    )
  })

  it('marks a deterministic send rejection unretryable', async () => {
    const rest = fakeRest({
      postMessage: vi.fn(async () => {
        throw new AgentApiError('unprocessable', 422, null)
      })
    })
    const session = useAgentSession({ rest, events: fakeEvents().source })
    session.start()

    await session.sendMessage('make me a cat')

    expect(telemetry.trackAgentError).toHaveBeenCalledWith({
      error_class: 'request_failed',
      failure_stage: 'pre_acceptance',
      retryable: false,
      turn_accepted: false,
      ui_treatment: 'inline_notice'
    })
  })

  it('keeps an accepted turn live when thread persistence fails', async () => {
    const rest = fakeRest()
    const session = useAgentSession({ rest, events: fakeEvents().source })
    session.start()
    const setItem = vi
      .spyOn(globalThis.localStorage, 'setItem')
      .mockImplementation(() => {
        throw new DOMException('quota', 'QuotaExceededError')
      })

    try {
      const ok = await session.sendMessage('make me a cat')
      expect(ok).toBe(true)
    } finally {
      setItem.mockRestore()
    }

    expect(rest.postMessage).toHaveBeenCalledTimes(1)
    expect(session.threadId.value).toBe('th-1')
    expect(session.entries.value.map(({ role }) => role)).toEqual([
      'user',
      'assistant'
    ])
    expect(session.isStreaming.value).toBe(true)
    expect(reportError).toHaveBeenCalledWith(expect.any(DOMException), {
      surface: 'agent',
      errorType: 'agent_thread_persistence_failed'
    })
    expect(telemetry.trackAgentError).toHaveBeenCalledWith({
      error_class: 'request_failed',
      failure_stage: 'post_acceptance',
      retryable: false,
      turn_accepted: true,
      ui_treatment: 'none'
    })
  })

  it('keeps an accepted turn live when workflow adoption fails', async () => {
    const rest = fakeRest()
    const adoptionError = new Error('adoption failed')
    const session = useAgentSession({
      rest,
      events: fakeEvents().source,
      workflow: {
        current: () => undefined,
        adopted: () => {
          throw adoptionError
        }
      }
    })
    session.start()

    const ok = await session.sendMessage('make me a cat')

    expect(ok).toBe(true)
    expect(session.entries.value.map(({ role }) => role)).toEqual([
      'user',
      'assistant'
    ])
    expect(session.isStreaming.value).toBe(true)
    expect(reportError).toHaveBeenCalledWith(adoptionError, {
      surface: 'agent',
      errorType: 'agent_workflow_adoption_callback_failed'
    })
  })

  it('treats an unreadable ack body as an accepted turn', async () => {
    const rest = fakeRest({
      postMessage: vi.fn(async () => {
        // What a 2xx with an unexpected body raises past `response.ok`.
        return zAgentTurnAccepted.parse({ thread_id: 'th-1' })
      })
    })
    const session = useAgentSession({ rest, events: fakeEvents().source })
    session.start()

    await session.sendMessage('make me a cat')

    expect(telemetry.trackAgentError).toHaveBeenCalledWith({
      error_class: 'request_failed',
      failure_stage: 'post_acceptance',
      retryable: false,
      turn_accepted: true,
      ui_treatment: 'inline_notice'
    })
  })

  it('treats an ack body the client could not read as an accepted turn', async () => {
    const rest = fakeRest({
      postMessage: vi.fn(async () => {
        throw new AgentResponseUnreadableError(
          new SyntaxError('Unexpected end of JSON input')
        )
      })
    })
    const session = useAgentSession({ rest, events: fakeEvents().source })
    session.start()

    await session.sendMessage('make me a cat')

    expect(telemetry.trackAgentError).toHaveBeenCalledWith({
      error_class: 'request_failed',
      failure_stage: 'post_acceptance',
      retryable: false,
      turn_accepted: true,
      ui_treatment: 'inline_notice'
    })
  })

  it('reports a stashed live turn when the resume history load fails', async () => {
    const getMessages = vi
      .fn<AgentRestClient['getMessages']>()
      .mockRejectedValue(new Error('history boom'))
    const session = useAgentSession({
      rest: fakeRest({ getMessages }),
      events: fakeEvents().source
    })
    session.start()
    await session.sendMessage('go')
    expect(useAgentConversationStore().activeTurnId).not.toBeNull()

    await session.loadThread('th-other')

    expect(telemetry.trackAgentError).toHaveBeenCalledWith({
      error_class: 'history_load_failed',
      failure_stage: 'pre_acceptance',
      retryable: true,
      turn_accepted: true,
      ui_treatment: 'error_overlay'
    })
  })

  it('does not count a busy-state double-submit as an agent error', async () => {
    let resolvePost: (value: AgentTurnAccepted) => void = () => undefined
    const rest = fakeRest({
      postMessage: vi.fn(
        () =>
          new Promise<AgentTurnAccepted>((resolve) => {
            resolvePost = resolve
          })
      )
    })
    const session = useAgentSession({ rest, events: fakeEvents().source })
    session.start()

    const first = session.sendMessage('first')
    const ok = await session.sendMessage('second')

    expect(ok).toBe(false)
    expect(telemetry.trackAgentError).not.toHaveBeenCalled()
    resolvePost({ thread_id: 'th-1', message_id: 'msg-1' })
    await first
  })

  it('tracks a post-acceptance cancel failure', async () => {
    const rest = fakeRest({
      cancelMessage: vi.fn(async () => {
        throw new AgentApiError('cancel boom', 500, null)
      })
    })
    const session = useAgentSession({ rest, events: fakeEvents().source })
    session.start()
    await session.sendMessage('go')

    await session.stopTurn()

    expect(telemetry.trackAgentError).toHaveBeenCalledWith({
      error_class: 'cancel_failed',
      failure_stage: 'post_acceptance',
      retryable: true,
      turn_accepted: true,
      ui_treatment: 'error_overlay'
    })
  })

  it('does not track a 409 cancel race as an error', async () => {
    const rest = fakeRest({
      cancelMessage: vi.fn(async () => {
        throw new AgentApiError('already done', 409, null)
      })
    })
    const session = useAgentSession({ rest, events: fakeEvents().source })
    session.start()
    await session.sendMessage('go')

    await session.stopTurn()

    expect(telemetry.trackAgentError).not.toHaveBeenCalled()
  })

  it('tracks a post-acceptance malformed stream event for the active turn', async () => {
    const { source, emit } = fakeEvents()
    const session = useAgentSession({ rest: fakeRest(), events: source })
    session.start()
    await session.sendMessage('go')

    emit({ type: 'agent_message_done', data: { thread_id: 'th-1' } })

    expect(telemetry.trackAgentError).toHaveBeenCalledWith({
      error_class: 'malformed_stream_event',
      failure_stage: 'post_acceptance',
      retryable: false,
      turn_accepted: true,
      ui_treatment: 'error_overlay'
    })
  })

  it('does not claim an accepted turn for a malformed frame on an idle session', async () => {
    const { source, emit } = fakeEvents()
    const session = useAgentSession({ rest: fakeRest(), events: source })
    session.start()

    emit({ type: 'agent_message_done', data: { thread_id: 'th-1' } })

    expect(telemetry.trackAgentError).toHaveBeenCalledWith({
      error_class: 'malformed_stream_event',
      failure_stage: 'pre_acceptance',
      retryable: false,
      turn_accepted: false,
      ui_treatment: 'error_overlay'
    })
  })

  it('bounds a repeating malformed stream to one report per turn', async () => {
    const { source, emit } = fakeEvents()
    const session = useAgentSession({ rest: fakeRest(), events: source })
    session.start()
    await session.sendMessage('go')

    for (let i = 0; i < 20; i++)
      emit({ type: 'agent_message_done', data: { thread_id: 'th-1' } })

    // The aborted turn, then the idle session the other nineteen arrived into.
    expect(telemetry.trackAgentError).toHaveBeenCalledTimes(2)
  })

  it('tracks malformed frames of event types that never reach the user', async () => {
    const { source, emit } = fakeEvents()
    const session = useAgentSession({ rest: fakeRest(), events: source })
    session.start()
    await session.sendMessage('go')

    emit({ type: 'agent_message_delta', data: { thread_id: 'th-1' } })

    expect(telemetry.trackAgentError).toHaveBeenCalledWith({
      error_class: 'malformed_stream_event',
      failure_stage: 'post_acceptance',
      retryable: false,
      turn_accepted: true,
      ui_treatment: 'none'
    })
    expect(session.notices.value).toEqual([])
  })

  it('still reports the frame that escalates to the user after a silent one', async () => {
    const { source, emit } = fakeEvents()
    const session = useAgentSession({ rest: fakeRest(), events: source })
    session.start()
    await session.sendMessage('go')

    emit({ type: 'agent_message_delta', data: { thread_id: 'th-1' } })
    emit({ type: 'agent_message_done', data: { thread_id: 'th-1' } })

    expect(telemetry.trackAgentError).toHaveBeenCalledTimes(2)
    expect(telemetry.trackAgentError).toHaveBeenLastCalledWith({
      error_class: 'malformed_stream_event',
      failure_stage: 'post_acceptance',
      retryable: false,
      turn_accepted: true,
      ui_treatment: 'error_overlay'
    })
  })

  it('tracks a pre-acceptance thread-history load failure', async () => {
    const rest = fakeRest({
      getMessages: vi.fn(async () => {
        throw new Error('history boom')
      })
    })
    const session = useAgentSession({ rest, events: fakeEvents().source })
    session.start()

    await session.loadThread('th-9')

    expect(telemetry.trackAgentError).toHaveBeenCalledWith({
      error_class: 'history_load_failed',
      failure_stage: 'pre_acceptance',
      retryable: true,
      turn_accepted: false,
      ui_treatment: 'error_overlay'
    })
  })

  it('tracks a failed ask answer, which leaves the running turn blocked', async () => {
    const answerAsk = vi
      .fn<AgentRestClient['answerAsk']>()
      .mockRejectedValue(new AgentApiError('ask boom', 500, null))
    const { source, emit } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ answerAsk }),
      events: source
    })
    session.start()
    await session.sendMessage('build it')
    emit(runApproval('msg-1'))
    telemetry.trackAgentError.mockClear()

    await session.answerAsk('turn-1:call-1', { selected: ['run'] })

    expect(telemetry.trackAgentError).toHaveBeenCalledWith({
      error_class: 'ask_answer_failed',
      failure_stage: 'post_acceptance',
      retryable: true,
      turn_accepted: true,
      ui_treatment: 'error_overlay'
    })
  })

  it('does not track a 409 stale ask answer as an error', async () => {
    const answerAsk = vi
      .fn<AgentRestClient['answerAsk']>()
      .mockRejectedValue(new AgentApiError('already answered', 409, undefined))
    const { source, emit } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ answerAsk }),
      events: source
    })
    session.start()
    await session.sendMessage('build it')
    emit(runApproval('msg-1'))
    telemetry.trackAgentError.mockClear()

    await session.answerAsk('turn-1:call-1', { selected: ['cancel'] })

    expect(telemetry.trackAgentError).not.toHaveBeenCalled()
  })

  it('marks a 403 ask-answer failure as non-retryable', async () => {
    const answerAsk = vi
      .fn<AgentRestClient['answerAsk']>()
      .mockRejectedValue(new AgentApiError('forbidden', 403, undefined))
    const { source, emit } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ answerAsk }),
      events: source
    })
    session.start()
    await session.sendMessage('build it')
    emit(runApproval('msg-1'))
    telemetry.trackAgentError.mockClear()

    await session.answerAsk('turn-1:call-1', { selected: ['run'] })

    expect(telemetry.trackAgentError).toHaveBeenCalledWith({
      error_class: 'ask_answer_failed',
      failure_stage: 'post_acceptance',
      retryable: false,
      turn_accepted: true,
      ui_treatment: 'error_overlay'
    })
  })

  it('derives history-load retryability from the status, as request_failed does', async () => {
    const rest = fakeRest({
      getMessages: vi.fn(async () => {
        throw new AgentApiError('access denied', 403, null)
      })
    })
    const session = useAgentSession({ rest, events: fakeEvents().source })
    session.start()

    await session.loadThread('th-9')

    expect(telemetry.trackAgentError).toHaveBeenCalledWith({
      error_class: 'history_load_failed',
      failure_stage: 'pre_acceptance',
      retryable: false,
      turn_accepted: false,
      ui_treatment: 'error_overlay'
    })
  })

  it('preserves default grouping when a failure bypasses the REST boundary', async () => {
    const rest = fakeRest({
      getMessages: vi.fn(async () => {
        throw new AgentApiError('bad gateway', 502, null)
      })
    })
    const session = useAgentSession({ rest, events: fakeEvents().source })
    session.start()

    await session.loadThread('th-9')

    expect(reportError).toHaveBeenCalledWith(expect.any(AgentApiError), {
      surface: 'agent',
      errorType: 'agent_history_load_failed',
      tags: {},
      fingerprint: undefined
    })
    const reportedError = vi.mocked(reportError).mock.calls[0][0] as Error
    expect(reportedError.message).not.toContain('th-9')
    expect(reportedError.stack ?? '').not.toContain('th-9')
  })

  it('does not track a 404 thread-not-found history load as an error', async () => {
    const rest = fakeRest({
      getMessages: vi.fn(async () => {
        throw new AgentApiError('gone', 404, null)
      })
    })
    const session = useAgentSession({ rest, events: fakeEvents().source })
    session.start()

    await session.loadThread('th-gone')

    expect(telemetry.trackAgentError).not.toHaveBeenCalled()
    expect(localStorage.getItem('Comfy.Agent.ThreadId')).toBeNull()
  })
})

describe('useAgentSession credential refresh', () => {
  const REFRESH_INTERVAL_MS = 4 * 60 * 1000

  function startSession(
    refreshCredential: AgentRestClient['refreshCredential'],
    refreshCredentialDuringTurns = true
  ) {
    const { source, emit } = fakeEvents()
    const scope = effectScope()
    const session = scope.run(() =>
      useAgentSession({
        rest: fakeRest({ refreshCredential }),
        events: source,
        refreshCredentialDuringTurns
      })
    )
    assert.exists(session)
    session.start()
    return { scope, session, emit }
  }

  it('re-sends the credential every interval while a turn runs and stops when it ends', async () => {
    const refreshCredential = vi.fn(async () => {})
    const { scope, session, emit } = startSession(refreshCredential)

    await vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS)
    expect(refreshCredential).not.toHaveBeenCalled()

    await session.sendMessage('build it')
    await vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS * 2)
    expect(refreshCredential).toHaveBeenCalledTimes(2)

    emit(done('msg-1'))
    await vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS * 2)
    expect(refreshCredential).toHaveBeenCalledTimes(2)
    scope.stop()
  })

  it('keeps refreshing for a turn a thread switch moved to the background', async () => {
    const refreshCredential = vi.fn(async () => {})
    const { scope, session, emit } = startSession(refreshCredential)

    await session.sendMessage('build it')
    session.newChat()
    expect(useAgentConversationStore().isStreaming).toBe(false)
    await vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS * 2)
    expect(refreshCredential).toHaveBeenCalledTimes(2)

    emit(done('msg-1'))
    await vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS * 2)
    expect(refreshCredential).toHaveBeenCalledTimes(2)
    scope.stop()
  })

  it('does not refresh when the host does not ask for it, as in the cloud', async () => {
    const refreshCredential = vi.fn(async () => {})
    const { scope, session } = startSession(refreshCredential, false)

    await session.sendMessage('build it')
    await vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS * 2)

    expect(refreshCredential).not.toHaveBeenCalled()
    scope.stop()
  })

  it('reports a credential refresh that fails', async () => {
    const failure = new Error('refresh failed')
    const refreshCredential = vi.fn(async () => {
      throw failure
    })
    const { scope, session } = startSession(refreshCredential)

    await session.sendMessage('build it')
    await vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS)

    expect(reportError).toHaveBeenCalledWith(
      failure,
      expect.objectContaining({
        errorType: 'failure_refreshing_agent_credential'
      })
    )
    scope.stop()
  })

  it('stops refreshing when the panel scope is disposed mid-turn', async () => {
    const refreshCredential = vi.fn(async () => {})
    const { scope, session } = startSession(refreshCredential)
    await session.sendMessage('build it')

    scope.stop()
    await vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS * 2)

    expect(refreshCredential).not.toHaveBeenCalled()
  })
})

describe('useAgentSession optimistic and chat-owned sends (PR 0)', () => {
  it('shows a pending user entry with sending status at once and replaces it cleanly on accept (O0-01, O0-02)', async () => {
    let resolvePost: (value: AgentTurnAccepted) => void = () => {}
    const postMessage = vi.fn(
      () =>
        new Promise<AgentTurnAccepted>((resolve) => {
          resolvePost = resolve
        })
    )
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source
    })
    session.start()

    const sendPromise = session.sendMessage(
      'Optimistic prompt',
      undefined,
      undefined,
      undefined,
      undefined,
      'cm-opt-1'
    )
    expect(session.entries.value).toMatchObject([
      {
        id: 'cm-opt-1',
        role: 'user',
        text: 'Optimistic prompt',
        pending: { clientMessageId: 'cm-opt-1', status: 'sending' }
      }
    ])

    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledOnce())
    resolvePost({ thread_id: 'th-1', message_id: 'msg-1' })
    expect(await sendPromise).toBe(true)

    expect(
      session.entries.value.filter((entry) => entry.role === 'user')
    ).toHaveLength(1)
    expect(session.entries.value[0]).toMatchObject({
      id: 'msg-1',
      role: 'user',
      text: 'Optimistic prompt'
    })
    expect('pending' in session.entries.value[0]).toBe(false)
  })

  it('marks an off-screen 409 TURN_IN_PROGRESS pending send as failed without disturbing the foreground chat (O0-05)', async () => {
    let rejectPost: (error: unknown) => void = () => {}
    const postMessage = vi
      .fn<
        (threadId: string, req: PostMessageInput) => Promise<AgentTurnAccepted>
      >()
      .mockResolvedValueOnce({ thread_id: 'th-origin', message_id: 'msg-0' })
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectPost = reject
          })
      )
    const getMessages = vi.fn<AgentRestClient['getMessages']>(async () => [])
    const { source, emit } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ postMessage, getMessages }),
      events: source
    })
    session.start()
    await session.sendMessage('seed')
    emit(doneIn('th-origin', 'msg-0'))

    const second = session.sendMessage(
      'conflict send',
      undefined,
      undefined,
      undefined,
      undefined,
      'cm-conflict'
    )
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledTimes(2))
    session.newChat()

    rejectPost(
      new AgentApiError('turn in progress', 409, {
        error: 'turn in progress',
        type: 'TURN_IN_PROGRESS',
        active_message_id: 'msg-running'
      })
    )
    expect(await second).toBe(false)
    expect(getMessages).not.toHaveBeenCalled()
    expect(session.entries.value).toEqual([])
    expect(
      useAgentConversationStore().getPendingSend('cm-conflict')
    ).toMatchObject({
      status: 'failed',
      failure: { kind: 'turn_in_progress' }
    })
  })

  it('drops late acceptance and late failure when the origin thread was deleted from History (O0-08)', async () => {
    let resolveFirst: (value: AgentTurnAccepted) => void = () => {}
    let rejectSecond: (error: unknown) => void = () => {}
    const postMessage = vi
      .fn<
        (threadId: string, req: PostMessageInput) => Promise<AgentTurnAccepted>
      >()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectSecond = reject
          })
      )
    const deleted = new Set<string>()
    const onBackgroundTurnAccepted = vi.fn()
    const conversation = useAgentConversationStore()
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source,
      isDeletedThread: (id) => deleted.has(id),
      onBackgroundTurnAccepted
    })
    session.start()

    conversation.setThreadId('th-del-ok')
    const first = session.sendMessage(
      'survives',
      undefined,
      undefined,
      undefined,
      undefined,
      'cm-del-1'
    )
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledTimes(1))
    deleted.add('th-del-ok')
    session.newChat()

    resolveFirst({ thread_id: 'th-del-ok', message_id: 'msg-del-1' })
    expect(await first).toBe(true)
    expect(onBackgroundTurnAccepted).not.toHaveBeenCalled()
    expect(conversation.liveTurns()).toEqual([])

    conversation.setThreadId('th-del-err')
    const second = session.sendMessage(
      'fails',
      undefined,
      undefined,
      undefined,
      undefined,
      'cm-del-2'
    )
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledTimes(2))
    deleted.add('th-del-err')
    session.newChat()

    rejectSecond(new AgentApiError('gone', 500, undefined))
    expect(await second).toBe(false)
    expect(conversation.getPendingSend('cm-del-2')).toBeUndefined()
  })

  it('allows concurrent pending sends across two different chats while keeping busy refusal per chat (O0-09)', async () => {
    const resolvers = new Map<string, (ack: AgentTurnAccepted) => void>()
    const postMessage = vi.fn<AgentRestClient['postMessage']>(
      (threadId, input) =>
        new Promise<AgentTurnAccepted>((resolve) => {
          resolvers.set(input.clientMessageId ?? threadId, resolve)
        })
    )
    const onBackgroundTurnAccepted = vi.fn()
    const conversation = useAgentConversationStore()
    const session = useAgentSession({
      rest: fakeRest({
        postMessage,
        getMessages: vi.fn(async () => [])
      }),
      events: fakeEvents().source,
      onBackgroundTurnAccepted
    })
    session.start()

    conversation.setThreadId('th-a')
    const sendA = session.sendMessage(
      'In chat A',
      undefined,
      undefined,
      undefined,
      undefined,
      'cm-a'
    )
    await vi.waitFor(() => expect(resolvers.has('cm-a')).toBe(true))

    const busyInA = await session.sendMessage(
      'Second in A',
      undefined,
      undefined,
      undefined,
      undefined,
      'cm-a-2'
    )
    expect(busyInA).toBe(false)
    expect(postMessage).toHaveBeenCalledTimes(1)

    await session.loadThread('th-b')
    expect(session.isSending.value).toBe(false)
    const sendB = session.sendMessage(
      'In chat B',
      undefined,
      undefined,
      undefined,
      undefined,
      'cm-b'
    )
    await vi.waitFor(() => expect(resolvers.has('cm-b')).toBe(true))
    expect(session.isSending.value).toBe(true)

    resolvers.get('cm-a')?.({ thread_id: 'th-a', message_id: 'msg-a' })
    resolvers.get('cm-b')?.({ thread_id: 'th-b', message_id: 'msg-b' })
    await expect(Promise.all([sendA, sendB])).resolves.toEqual([true, true])
    expect(onBackgroundTurnAccepted).toHaveBeenCalledOnce()
    expect(conversation.liveTurns()).toEqual(
      expect.arrayContaining([
        { threadId: 'th-a', messageId: toTurnId('msg-a') },
        { threadId: 'th-b', messageId: toTurnId('msg-b') }
      ])
    )
  })

  it('O0-04 unreadable ack: classifies AgentResponseUnreadableError as non-retryable request failure', async () => {
    const postMessage = vi
      .fn<AgentRestClient['postMessage']>()
      .mockRejectedValue(
        new AgentResponseUnreadableError(new SyntaxError('bad json'))
      )
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source
    })
    session.start()

    expect(
      await session.sendMessage(
        'Unreadable ack',
        undefined,
        undefined,
        undefined,
        undefined,
        'cm-unreadable'
      )
    ).toBe(false)

    expect(session.entries.value[0]).toMatchObject({
      role: 'user',
      text: 'Unreadable ack',
      pending: {
        status: 'failed',
        failure: {
          kind: 'request',
          message: enMessages.agent.sendFailedUncertain,
          retryable: false
        }
      }
    })
  })

  it('clears the pending send record and notifies History when an accepted POST resolves after session.stop()', async () => {
    let resolvePost: (ack: AgentTurnAccepted) => void = () => {}
    const postMessage = vi.fn<AgentRestClient['postMessage']>(
      () =>
        new Promise<AgentTurnAccepted>((resolve) => {
          resolvePost = resolve
        })
    )
    const onBackgroundTurnAccepted = vi.fn()
    const conversation = useAgentConversationStore()
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source,
      onBackgroundTurnAccepted
    })
    session.start()

    const sendPromise = session.sendMessage(
      'Late unmount reply',
      undefined,
      undefined,
      undefined,
      undefined,
      'cm-stopped'
    )
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledOnce())
    session.stop()
    resolvePost({ thread_id: 'th-stopped', message_id: 'msg-stopped' })

    expect(await sendPromise).toBe(false)
    expect(conversation.getPendingSend('cm-stopped')).toBeUndefined()
    expect(conversation.hasSendingPendingSend).toBe(false)
    expect(onBackgroundTurnAccepted).toHaveBeenCalledWith(
      { thread_id: 'th-stopped', message_id: 'msg-stopped' },
      'Late unmount reply',
      undefined,
      'cm-stopped'
    )
  })

  it('preserves a second new_chat_button thread source when an earlier send accepts after New chat', async () => {
    const resolvers: Array<(ack: AgentTurnAccepted) => void> = []
    const postMessage = vi.fn<AgentRestClient['postMessage']>(
      () =>
        new Promise<AgentTurnAccepted>((resolve) => {
          resolvers.push(resolve)
        })
    )
    const onThreadStarted = vi.fn()
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source,
      onThreadStarted
    })
    session.start()

    session.newChat('new_chat_button')
    const first = session.sendMessage('First new chat')
    await vi.waitFor(() => expect(resolvers).toHaveLength(1))

    session.newChat('new_chat_button')
    resolvers[0]({ thread_id: 'th-1', message_id: 'msg-1' })
    expect(await first).toBe(true)

    const second = session.sendMessage('Second new chat')
    await vi.waitFor(() => expect(resolvers).toHaveLength(2))
    resolvers[1]({ thread_id: 'th-2', message_id: 'msg-2' })
    expect(await second).toBe(true)

    expect(onThreadStarted.mock.calls).toEqual([
      ['new_chat_button'],
      ['new_chat_button']
    ])
  })

  it('guard (7c): posts once and notifies onBackgroundTurnAccepted once when newChat() interrupts workflow.prepare', async () => {
    let releasePrepare = () => {}
    const prepare = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          releasePrepare = resolve
        })
    )
    const rest = fakeRest()
    const onBackgroundTurnAccepted = vi.fn()
    const session = useAgentSession({
      rest,
      events: fakeEvents().source,
      onBackgroundTurnAccepted,
      workflow: {
        current: () => ({ id: 'wf-a', tabPath: 'workflows/a.json' }),
        adopted: vi.fn(),
        prepare
      }
    })
    session.start()

    const sending = session.sendMessage('Guard prepare')
    await vi.waitFor(() => expect(prepare).toHaveBeenCalledOnce())
    session.newChat('new_chat_button')
    releasePrepare()

    expect(await sending).toBe(true)
    expect(rest.postMessage).toHaveBeenCalledOnce()
    expect(onBackgroundTurnAccepted).toHaveBeenCalledOnce()
  })

  it('applies socket events including agent_message_done that arrive before postMessage resolves', async () => {
    let resolvePost: (ack: AgentTurnAccepted) => void = () => {}
    const postMessage = vi.fn<AgentRestClient['postMessage']>(
      () =>
        new Promise<AgentTurnAccepted>((resolve) => {
          resolvePost = resolve
        })
    )
    const { source, emit } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: source
    })
    session.start()

    const sending = session.sendMessage(
      'Early events',
      undefined,
      undefined,
      undefined,
      undefined,
      'cm-early-1'
    )
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledOnce())

    emit({
      type: 'agent_thinking',
      data: {
        thread_id: 'th-early-1',
        message_id: 'msg-early-1',
        delta: 'Checking the workflow.'
      }
    })
    emit({
      type: 'agent_tool_call',
      data: {
        thread_id: 'th-early-1',
        message_id: 'msg-early-1',
        tool_call_id: 'call-1',
        tool_name: 'add_node',
        status: 'success',
        duration_ms: 42
      }
    })
    emit({
      type: 'agent_message_delta',
      data: {
        thread_id: 'th-early-1',
        message_id: 'msg-early-1',
        delta: 'Done.'
      }
    })
    emit({
      type: 'agent_message_done',
      data: {
        thread_id: 'th-early-1',
        message_id: 'msg-early-1',
        usage: null
      }
    })

    resolvePost({ thread_id: 'th-early-1', message_id: 'msg-early-1' })
    expect(await sending).toBe(true)

    expect(session.isStreaming.value).toBe(false)
    expect(session.status.value).toBe('idle')
    expect(session.entries.value).toHaveLength(2)
    expect(session.entries.value[1]).toMatchObject({
      role: 'assistant',
      streaming: false,
      parts: [
        { type: 'thinking', text: 'Checking the workflow.', state: 'done' },
        {
          type: 'tool',
          callId: 'call-1',
          name: 'add_node',
          ok: true
        },
        { type: 'text', text: 'Done.' }
      ]
    })
  })

  it('delivers an agent_ask that arrives before postMessage resolves', async () => {
    let resolvePost: (ack: AgentTurnAccepted) => void = () => {}
    const postMessage = vi.fn<AgentRestClient['postMessage']>(
      () =>
        new Promise<AgentTurnAccepted>((resolve) => {
          resolvePost = resolve
        })
    )
    const { source, emit } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: source
    })
    session.start()

    const sending = session.sendMessage('Run it')
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledOnce())

    emit({
      type: 'agent_ask',
      data: {
        thread_id: 'th-ask-early',
        message_id: 'msg-ask-early',
        ask_id: 'ask-early-1',
        kind: 'run_approval',
        prompt: 'Run workflow?',
        options: [
          { id: 'run', label: 'Run' },
          { id: 'cancel', label: 'Cancel' }
        ],
        min_selections: 1,
        max_selections: 1,
        allow_other: false
      }
    })

    resolvePost({ thread_id: 'th-ask-early', message_id: 'msg-ask-early' })
    expect(await sending).toBe(true)

    expect(session.isStreaming.value).toBe(true)
    expect(session.entries.value[1]).toMatchObject({
      role: 'assistant',
      parts: [
        {
          type: 'runApproval',
          askId: 'ask-early-1'
        }
      ]
    })
  })

  it('applies early completion to a background turn accepted after newChat()', async () => {
    let resolvePost: (ack: AgentTurnAccepted) => void = () => {}
    const postMessage = vi.fn<AgentRestClient['postMessage']>(
      () =>
        new Promise<AgentTurnAccepted>((resolve) => {
          resolvePost = resolve
        })
    )
    const getMessages = vi.fn<AgentRestClient['getMessages']>(async () => [])
    const { source, emit } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ postMessage, getMessages }),
      events: source
    })
    session.start()

    const sending = session.sendMessage('Background early done')
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledOnce())

    session.newChat('new_chat_button')
    emit({
      type: 'agent_message_delta',
      data: {
        thread_id: 'th-bg-early',
        message_id: 'msg-bg-early',
        delta: 'Background reply.'
      }
    })
    emit({
      type: 'agent_message_done',
      data: {
        thread_id: 'th-bg-early',
        message_id: 'msg-bg-early',
        usage: null
      }
    })

    resolvePost({ thread_id: 'th-bg-early', message_id: 'msg-bg-early' })
    expect(await sending).toBe(true)

    await session.loadThread('th-bg-early')
    expect(session.isStreaming.value).toBe(false)
    expect(session.entries.value[1]).toMatchObject({
      role: 'assistant',
      streaming: false,
      parts: [{ type: 'text', text: 'Background reply.' }]
    })
  })

  it('applies early agent_message_done on a second turn in the same thread', async () => {
    const resolvers: Array<(ack: AgentTurnAccepted) => void> = []
    const postMessage = vi.fn<AgentRestClient['postMessage']>(
      () =>
        new Promise<AgentTurnAccepted>((resolve) => {
          resolvers.push(resolve)
        })
    )
    const { source, emit } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: source
    })
    session.start()

    const first = session.sendMessage('Turn 1')
    await vi.waitFor(() => expect(resolvers).toHaveLength(1))
    resolvers[0]({ thread_id: 'th-reuse', message_id: 'msg-1' })
    expect(await first).toBe(true)
    emit({
      type: 'agent_message_done',
      data: { thread_id: 'th-reuse', message_id: 'msg-1', usage: null }
    })
    expect(session.isStreaming.value).toBe(false)

    const second = session.sendMessage('Turn 2')
    await vi.waitFor(() => expect(resolvers).toHaveLength(2))
    emit({
      type: 'agent_message_done',
      data: { thread_id: 'th-reuse', message_id: 'msg-2', usage: null }
    })
    resolvers[1]({ thread_id: 'th-reuse', message_id: 'msg-2' })
    expect(await second).toBe(true)

    expect(session.isStreaming.value).toBe(false)
    expect(session.status.value).toBe('idle')
    expect(session.entries.value).toMatchObject([
      { id: 'msg-1', role: 'user', text: 'Turn 1' },
      { id: 'msg-1', role: 'assistant', streaming: false },
      { id: 'msg-2', role: 'user', text: 'Turn 2' },
      { id: 'msg-2', role: 'assistant', streaming: false }
    ])
  })

  it('confirms a canvas-mutating tool call when canvas catch-up arrived before postMessage resolved', async () => {
    let resolvePost: (ack: AgentTurnAccepted) => void = () => {}
    const postMessage = vi.fn<AgentRestClient['postMessage']>(
      () =>
        new Promise<AgentTurnAccepted>((resolve) => {
          resolvePost = resolve
        })
    )
    const conversation = useAgentConversationStore()
    let outcomeCount = 0
    conversation.setCanvasSyncGate(
      () => 'awaiting',
      () => outcomeCount
    )
    const { source, emit } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: source
    })
    session.start()

    const sending = session.sendMessage('Add note early')
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledOnce())

    outcomeCount += 1
    conversation.notifyCanvasCaughtUp({
      workflowId: 'wf-early',
      opIds: ['op-early-1'],
      isLive: true
    })
    emit({
      type: 'agent_tool_call',
      data: {
        thread_id: 'th-canvas-early',
        message_id: 'msg-canvas-early',
        tool_call_id: 'call-canvas-1',
        tool_name: 'add_node',
        status: 'success',
        duration_ms: 25,
        workflow_id: 'wf-early',
        op_ids: ['op-early-1']
      }
    })
    emit({
      type: 'agent_message_done',
      data: {
        thread_id: 'th-canvas-early',
        message_id: 'msg-canvas-early',
        usage: null
      }
    })

    resolvePost({
      thread_id: 'th-canvas-early',
      message_id: 'msg-canvas-early'
    })
    expect(await sending).toBe(true)

    expect(session.isStreaming.value).toBe(false)
    expect(session.entries.value[1]).toMatchObject({
      role: 'assistant',
      parts: [
        {
          type: 'tool',
          callId: 'call-canvas-1',
          state: 'done',
          canvasConfirmed: true
        }
      ]
    })
  })

  it('dispatches leftover held events when the last in-flight send fails', async () => {
    let rejectSecond: (error: unknown) => void = () => {}
    const postMessage = vi
      .fn<AgentRestClient['postMessage']>()
      .mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-1' })
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectSecond = reject
          })
      )
    const activeTab = vi.fn()
    const { source, emit } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: source,
      workflow: { current: () => undefined, adopted: vi.fn(), activeTab }
    })
    session.start()

    await session.sendMessage('first')
    emit(done('msg-1'))

    const second = session.sendMessage('second')
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledTimes(2))

    emit(
      wire({
        type: 'agent_active_tab',
        data: { workflow_id: 'wf-9', name: 'Video test', thread_id: 'th-1' }
      })
    )
    expect(activeTab).not.toHaveBeenCalled()

    rejectSecond(new Error('network'))
    expect(await second).toBe(false)
    expect(activeTab).toHaveBeenCalledWith(
      expect.objectContaining({ workflow_id: 'wf-9', name: 'Video test' })
    )
  })

  it('notifies once per failed off-screen blank send and reopens that blank chat cleanly (O0-13, O0-14, O0-16, O0-17, O0-18)', async () => {
    const deferredPosts: Array<{
      resolve: (ack: AgentTurnAccepted) => void
      reject: (error: unknown) => void
    }> = []
    const postMessage = vi.fn<AgentRestClient['postMessage']>(
      () =>
        new Promise<AgentTurnAccepted>((resolve, reject) => {
          deferredPosts.push({ resolve, reject })
        })
    )
    const onOffscreenBlankSendFailed = vi.fn()
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source,
      onOffscreenBlankSendFailed
    })
    session.start()

    const blankOne = session.sendMessage(
      'Blank one',
      undefined,
      undefined,
      undefined,
      undefined,
      'cm-b1'
    )
    await vi.waitFor(() => expect(deferredPosts).toHaveLength(1))

    session.newChat('new_chat_button')
    const blankTwo = session.sendMessage(
      'Blank two',
      undefined,
      undefined,
      undefined,
      undefined,
      'cm-b2'
    )
    await vi.waitFor(() => expect(deferredPosts).toHaveLength(2))

    session.newChat('new_chat_button')
    const onScreen = session.sendMessage(
      'Blank three',
      undefined,
      undefined,
      undefined,
      undefined,
      'cm-b3'
    )
    await vi.waitFor(() => expect(deferredPosts).toHaveLength(3))

    deferredPosts[2].reject(new TypeError('Failed to fetch'))
    expect(await onScreen).toBe(false)
    expect(onOffscreenBlankSendFailed).not.toHaveBeenCalled()

    deferredPosts[0].reject(new TypeError('Failed to fetch'))
    expect(await blankOne).toBe(false)
    deferredPosts[1].reject(new TypeError('Failed to fetch'))
    expect(await blankTwo).toBe(false)

    expect(onOffscreenBlankSendFailed).toHaveBeenCalledTimes(2)
    const first = onOffscreenBlankSendFailed.mock.calls[0][0]
    const second = onOffscreenBlankSendFailed.mock.calls[1][0]
    expect(first.clientMessageId).toBe('cm-b1')
    expect(second.clientMessageId).toBe('cm-b2')
    expect(first.blankChatId).not.toBe(second.blankChatId)

    expect(session.openBlankChat(first.blankChatId)).toBe(true)
    expect(session.entries.value).toMatchObject([
      {
        id: 'cm-b1',
        role: 'user',
        text: 'Blank one',
        pending: { status: 'failed' }
      }
    ])

    expect(session.openBlankChat(second.blankChatId)).toBe(true)
    expect(session.entries.value).toMatchObject([
      {
        id: 'cm-b2',
        role: 'user',
        text: 'Blank two',
        pending: { status: 'failed' }
      }
    ])

    useAgentConversationStore().takePendingSend('cm-b1')
    expect(session.openBlankChat(first.blankChatId)).toBe(false)

    session.newChat('new_chat_button')
    const threadSend = session.sendMessage(
      'Thread starter',
      undefined,
      undefined,
      undefined,
      undefined,
      'cm-th-1'
    )
    await vi.waitFor(() => expect(deferredPosts).toHaveLength(4))
    deferredPosts[3].resolve({
      thread_id: 'th-existing',
      message_id: 'msg-th-1'
    })
    expect(await threadSend).toBe(true)

    const threadFollowUp = session.sendMessage(
      'Thread follow-up',
      undefined,
      undefined,
      undefined,
      undefined,
      'cm-th-2'
    )
    await vi.waitFor(() => expect(deferredPosts).toHaveLength(5))
    session.newChat('new_chat_button')
    deferredPosts[4].reject(new TypeError('Failed to fetch'))
    expect(await threadFollowUp).toBe(false)
    expect(onOffscreenBlankSendFailed).toHaveBeenCalledTimes(2)
  })

  it('clears deletedThreads when a subsequent history load succeeds', async () => {
    const getMessages = vi
      .fn<AgentRestClient['getMessages']>()
      .mockRejectedValueOnce(new AgentApiError('missing', 404, undefined))
      .mockResolvedValueOnce([historyRow(1, 'user', 't-1', 'Loaded')])
    const session = useAgentSession({
      rest: fakeRest({
        getMessages,
        postMessage: vi.fn(async () => ({
          thread_id: 'th-reused',
          message_id: 'msg-reused'
        }))
      }),
      events: fakeEvents().source
    })
    session.start()

    expect(await session.loadThread('th-reused')).toBe(false)
    expect(await session.loadThread('th-reused')).toBe(true)

    expect(await session.sendMessage('After reload')).toBe(true)
    expect(useAgentConversationStore().activeTurnId).toBe('msg-reused')
  })

  it('refuses as target_unavailable when a previously resolved unbound tab disappears during prepare', async () => {
    let tabPresent = true
    let resolvePrepare = () => {}
    const postMessage = vi.fn<AgentRestClient['postMessage']>()
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source,
      workflow: {
        current: (origin) => {
          if (!tabPresent) return undefined
          return {
            tabPath: origin?.tabPath ?? 'workflows/unsaved.json'
          }
        },
        adopted: vi.fn(),
        prepare: () =>
          new Promise<void>((resolve) => {
            resolvePrepare = resolve
          })
      }
    })
    session.start()

    const sending = session.sendMessage(
      'Disappearing tab',
      undefined,
      undefined,
      undefined,
      undefined,
      'cm-disappear'
    )
    await vi.waitFor(() =>
      expect(
        useAgentConversationStore().getPendingSend('cm-disappear')?.status
      ).toBe('sending')
    )
    tabPresent = false
    resolvePrepare()

    expect(await sending).toBe(false)
    expect(postMessage).not.toHaveBeenCalled()
    expect(
      useAgentConversationStore().getPendingSend('cm-disappear')
    ).toMatchObject({
      status: 'failed',
      failure: { kind: 'target_unavailable' }
    })
  })

  it('skips workflow adoption when a background acceptance arrives for a deleted thread', async () => {
    let resolvePost!: (ack: AgentTurnAccepted) => void
    const adopted = vi.fn()
    const deleted = new Set<string>()
    const session = useAgentSession({
      rest: fakeRest({
        postMessage: vi.fn(
          () =>
            new Promise<AgentTurnAccepted>((resolve) => {
              resolvePost = resolve
            })
        )
      }),
      events: fakeEvents().source,
      isDeletedThread: (id) => deleted.has(id),
      workflow: {
        current: () => ({ id: 'wf-1', tabPath: 'workflows/a.json' }),
        adopted
      }
    })
    session.start()

    const sending = session.sendMessage('Mint after delete')
    await vi.waitFor(() => expect(resolvePost).toBeDefined())
    deleted.add('th-del-bg')
    session.newChat('new_chat_button')

    resolvePost({
      thread_id: 'th-del-bg',
      message_id: 'msg-del-bg',
      workflow_id: 'wf-minted'
    })
    expect(await sending).toBe(true)
    expect(adopted).not.toHaveBeenCalled()
  })

  it('retains the blank-chat thread source across a failed send so Retry reports it', async () => {
    const onThreadStarted = vi.fn()
    const postMessage = vi
      .fn<AgentRestClient['postMessage']>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce({ thread_id: 'th-retry-src', message_id: 'm-1' })
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: sourceOrDefault(),
      onThreadStarted
    })
    function sourceOrDefault() {
      return fakeEvents().source
    }
    session.start()
    session.newChat('new_chat_button')

    expect(
      await session.sendMessage(
        'Fail once',
        undefined,
        undefined,
        undefined,
        undefined,
        'cm-src-1'
      )
    ).toBe(false)
    expect(onThreadStarted).not.toHaveBeenCalled()

    const retried = useAgentConversationStore().retryPendingSend(
      'cm-src-1',
      'cm-src-2'
    )
    expect(retried).toBeDefined()
    expect(
      await session.sendMessage(
        'Fail once',
        undefined,
        undefined,
        undefined,
        undefined,
        'cm-src-2'
      )
    ).toBe(true)
    expect(onThreadStarted).toHaveBeenCalledExactlyOnceWith('new_chat_button')
  })

  it('classifies a TimeoutError send failure as non-retryable uncertain without claiming non-delivery', async () => {
    const session = useAgentSession({
      rest: fakeRest({
        postMessage: vi
          .fn()
          .mockRejectedValueOnce(
            new DOMException('Agent post message timeout', 'TimeoutError')
          )
      }),
      events: fakeEvents().source
    })
    session.start()

    expect(
      await session.sendMessage(
        'Timed out',
        undefined,
        undefined,
        undefined,
        undefined,
        'cm-timeout'
      )
    ).toBe(false)

    expect(
      useAgentConversationStore().getPendingSend('cm-timeout')
    ).toMatchObject({
      status: 'failed',
      failure: {
        kind: 'request',
        message: enMessages.agent.sendFailedUncertain,
        retryable: false
      }
    })
  })

  it('preserves an early agent_ask when 256 text deltas arrive before acceptance', async () => {
    let resolvePost!: (ack: AgentTurnAccepted) => void
    const postMessage = vi.fn(
      () =>
        new Promise<AgentTurnAccepted>((resolve) => {
          resolvePost = resolve
        })
    )
    const { source, emit } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: source
    })
    session.start()

    const sending = session.sendMessage('Ask under delta burst')
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledOnce())

    emit({
      type: 'agent_ask',
      data: {
        thread_id: 'th-burst',
        message_id: 'msg-burst',
        ask_id: 'ask-burst',
        kind: 'run_approval',
        prompt: 'Approve?',
        options: [
          { id: 'run', label: 'Run' },
          { id: 'cancel', label: 'Cancel' }
        ],
        min_selections: 1,
        max_selections: 1,
        allow_other: false
      }
    })
    for (let index = 0; index < 260; index++) {
      emit({
        type: 'agent_message_delta',
        data: {
          thread_id: 'th-burst',
          message_id: 'msg-burst',
          delta: `d${index}`
        }
      })
    }

    resolvePost({ thread_id: 'th-burst', message_id: 'msg-burst' })
    expect(await sending).toBe(true)
    expect(session.entries.value[1]).toMatchObject({
      role: 'assistant',
      parts: expect.arrayContaining([
        expect.objectContaining({ type: 'runApproval', askId: 'ask-burst' })
      ])
    })
  })

  it('continues replaying later buffered events when an earlier frame throws synchronously', async () => {
    let resolvePost!: (ack: AgentTurnAccepted) => void
    const postMessage = vi.fn(
      () =>
        new Promise<AgentTurnAccepted>((resolve) => {
          resolvePost = resolve
        })
    )
    const { source, emit } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: source,
      workflow: {
        current: () => ({ id: 'wf-1', tabPath: 'workflows/a.json' }),
        adopted: vi.fn(),
        activeTab: () => {
          throw new Error('tab switch exploded')
        }
      }
    })
    session.start()

    const sending = session.sendMessage('Error isolation')
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledOnce())

    emit({
      type: 'agent_active_tab',
      data: {
        thread_id: 'th-iso',
        message_id: 'msg-iso',
        workflow_id: 'wf-1',
        tab_name: 'Broken'
      }
    })
    emit({
      type: 'agent_message_done',
      data: { thread_id: 'th-iso', message_id: 'msg-iso', usage: null }
    })

    resolvePost({ thread_id: 'th-iso', message_id: 'msg-iso' })
    expect(await sending).toBe(true)
    expect(session.isStreaming.value).toBe(false)
    expect(reportError).toHaveBeenCalled()
  })

  it('replays hydration-buffered frames before newer direct frames on late acceptance during loadThread', async () => {
    let resolvePost!: (ack: AgentTurnAccepted) => void
    const getResolvers: Array<(history: AgentMessages) => void> = []
    const postMessage = vi
      .fn<AgentRestClient['postMessage']>()
      .mockResolvedValueOnce({ thread_id: 'th-reopen', message_id: 'msg-0' })
      .mockImplementationOnce(
        () =>
          new Promise<AgentTurnAccepted>((resolve) => {
            resolvePost = resolve
          })
      )
    const getMessages = vi.fn<AgentRestClient['getMessages']>(
      () =>
        new Promise<AgentMessages>((resolve) => {
          getResolvers.push(resolve)
        })
    )
    const { source, emit } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ postMessage, getMessages }),
      events: source
    })
    session.start()
    await session.sendMessage('seed')
    emit(doneIn('th-reopen', 'msg-0'))

    const pending = session.sendMessage('Pending before leave')
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledTimes(2))
    session.newChat('new_chat_button')

    const loading = session.loadThread('th-reopen')
    await vi.waitFor(() => expect(getResolvers).toHaveLength(1))
    emit({
      type: 'agent_message_delta',
      data: { thread_id: 'th-reopen', message_id: 'msg-late', delta: 'First ' }
    })

    session.newChat('new_chat_button')
    resolvePost({ thread_id: 'th-reopen', message_id: 'msg-late' })
    expect(await pending).toBe(true)

    emit({
      type: 'agent_message_delta',
      data: { thread_id: 'th-reopen', message_id: 'msg-late', delta: 'Second' }
    })
    emit({
      type: 'agent_message_done',
      data: { thread_id: 'th-reopen', message_id: 'msg-late', usage: null }
    })

    getResolvers[0]([
      historyRow(1, 'user', 'msg-0', 'seed', 'r-0', 'th-reopen')
    ])
    await loading

    const reopen = session.loadThread('th-reopen')
    await vi.waitFor(() => expect(getResolvers).toHaveLength(2))
    getResolvers[1]([
      historyRow(1, 'user', 'msg-0', 'seed', 'r-0', 'th-reopen'),
      historyRow(
        2,
        'user',
        'msg-late',
        'Pending before leave',
        'r-1',
        'th-reopen'
      ),
      {
        ...historyRow(3, 'assistant', 'msg-late', '', 'msg-late', 'th-reopen'),
        content: {},
        status: 'streaming'
      }
    ])
    await reopen
    expect(session.entries.value.at(-1)).toMatchObject({
      role: 'assistant',
      parts: [{ type: 'text', text: 'First Second', state: 'done' }]
    })
  })

  it('routes frames for an unrelated hydrating thread to hydration instead of pendingSendEvents during an in-flight blank send', async () => {
    let resolvePost!: (ack: AgentTurnAccepted) => void
    let resolveHistory!: (history: AgentMessages) => void
    const postMessage = vi.fn<AgentRestClient['postMessage']>(
      () =>
        new Promise<AgentTurnAccepted>((resolve) => {
          resolvePost = resolve
        })
    )
    const getMessages = vi.fn<AgentRestClient['getMessages']>(
      () =>
        new Promise<AgentMessages>((resolve) => {
          resolveHistory = resolve
        })
    )
    const { source, emit } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ postMessage, getMessages }),
      events: source
    })
    session.start()

    const sending = session.sendMessage('Blank prompt')
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledOnce())

    const loading = session.loadThread('th-y')
    await vi.waitFor(() => expect(getMessages).toHaveBeenCalledWith('th-y'))

    emit({
      type: 'agent_message_delta',
      data: { thread_id: 'th-y', message_id: 'msg-y', delta: 'A' }
    })

    resolveHistory([
      historyRow(1, 'user', 'msg-y', 'Prior prompt', 'r-y-1', 'th-y'),
      {
        ...historyRow(2, 'assistant', 'msg-y', '', 'msg-y', 'th-y'),
        content: {},
        status: 'streaming'
      }
    ])
    await loading

    emit({
      type: 'agent_message_delta',
      data: { thread_id: 'th-y', message_id: 'msg-y', delta: 'B' }
    })
    emit({
      type: 'agent_message_done',
      data: { thread_id: 'th-y', message_id: 'msg-y', usage: null }
    })

    resolvePost({ thread_id: 'th-blank', message_id: 'msg-blank' })
    expect(await sending).toBe(true)

    expect(session.entries.value.at(-1)).toMatchObject({
      role: 'assistant',
      parts: [{ type: 'text', text: 'AB', state: 'done' }]
    })
  })

  it('marks postMessage TimeoutError as non-retryable in both UI failure and telemetry', async () => {
    const unreadableTimeout = new AgentResponseUnreadableError(
      new DOMException('Agent post message timeout', 'TimeoutError')
    )
    const session = useAgentSession({
      rest: fakeRest({
        postMessage: vi.fn(async () => {
          throw unreadableTimeout
        })
      }),
      events: fakeEvents().source
    })
    session.start()

    expect(await session.sendMessage('Timed out ack')).toBe(false)

    expect(session.entries.value[0]).toMatchObject({
      role: 'user',
      pending: {
        status: 'failed',
        failure: {
          kind: 'request',
          retryable: false
        }
      }
    })
    expect(telemetry.trackAgentError).toHaveBeenCalledWith(
      expect.objectContaining({
        retryable: false
      })
    )
  })

  it.for([
    { status: 409, reportsFailure: false },
    { status: 404, reportsFailure: true },
    { status: 500, reportsFailure: true }
  ])(
    'cancelBackgroundTurn handles HTTP $status ($reportsFailure)',
    async ({ status, reportsFailure }) => {
      let resolvePost!: (ack: AgentTurnAccepted) => void
      const postMessage = vi.fn(
        () =>
          new Promise<AgentTurnAccepted>((resolve) => {
            resolvePost = resolve
          })
      )
      const cancelMessage = vi.fn(async () => {
        throw new AgentApiError(`status ${status}`, status, null)
      })
      const session = useAgentSession({
        rest: fakeRest({ postMessage, cancelMessage }),
        events: fakeEvents().source
      })
      session.start()

      const sending = session.sendMessage('Cancel me before ack')
      await vi.waitFor(() => expect(postMessage).toHaveBeenCalledOnce())
      await session.stopTurn()
      resolvePost({ thread_id: 'th-bg-cancel', message_id: 'msg-bg-cancel' })
      await sending
      await vi.waitFor(() =>
        expect(cancelMessage).toHaveBeenCalledExactlyOnceWith(
          'th-bg-cancel',
          'msg-bg-cancel'
        )
      )
      await Promise.resolve()

      if (reportsFailure) {
        expect(reportError).toHaveBeenCalledWith(
          expect.objectContaining({ status }),
          expect.objectContaining({ errorType: 'agent_cancel_turn_failed' })
        )
      } else {
        expect(reportError).not.toHaveBeenCalled()
      }
    }
  )

  it('captures canvasOutcomeAtStart after workflow preparation and preserves evidence across stop()', async () => {
    let outcomeCount = 1
    let resolvePrepare!: () => void
    let resolvePost!: (ack: AgentTurnAccepted) => void
    const conversation = useAgentConversationStore()
    conversation.setCanvasSyncGate(
      () => 'awaiting',
      () => outcomeCount
    )
    const postMessage = vi.fn(
      () =>
        new Promise<AgentTurnAccepted>((resolve) => {
          resolvePost = resolve
        })
    )
    const { source, emit } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: source,
      workflow: {
        current: () => ({ id: 'wf-prep', tabPath: 'workflows/prep.json' }),
        adopted: vi.fn(),
        prepare: () =>
          new Promise<void>((resolve) => {
            resolvePrepare = resolve
          })
      }
    })
    session.start()

    const sending = session.sendMessage(
      'Wait for prepare',
      [],
      [],
      [],
      () => undefined
    )
    await vi.waitFor(() => expect(resolvePrepare).toBeTypeOf('function'))

    outcomeCount = 5
    resolvePrepare()
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledOnce())

    const entry = conversation.entries[0]
    assert(entry.role === 'user')
    assert(entry.pending)
    const { clientMessageId } = entry.pending
    expect(
      conversation.getPendingSend(clientMessageId)?.canvasOutcomeAtStart
    ).toBe(5)

    outcomeCount = 6
    conversation.notifyCanvasCaughtUp({
      workflowId: 'wf-prep',
      opIds: ['op-during-prep'],
      isLive: true
    })

    emit({
      type: 'agent_tool_call',
      data: {
        thread_id: 'th-prep-canvas',
        message_id: 'msg-prep-canvas',
        tool_call_id: 'call-prep-1',
        tool_name: 'add_node',
        status: 'success',
        duration_ms: 15,
        workflow_id: 'wf-prep',
        op_ids: ['op-during-prep']
      }
    })
    emit({
      type: 'agent_message_done',
      data: {
        thread_id: 'th-prep-canvas',
        message_id: 'msg-prep-canvas',
        usage: null
      }
    })
    resolvePost({ thread_id: 'th-prep-canvas', message_id: 'msg-prep-canvas' })
    expect(await sending).toBe(true)
    expect(session.entries.value[1]).toMatchObject({
      role: 'assistant',
      parts: [
        {
          type: 'tool',
          callId: 'call-prep-1',
          canvasConfirmed: true
        }
      ]
    })

    conversation.startPendingSend({
      clientMessageId: 'cm-surviving-stop',
      text: 'Still sending across stop',
      attachments: [],
      tags: [],
      workflowReferences: []
    })
    conversation.capturePendingSendCanvasBaseline('cm-surviving-stop')
    conversation.notifyCanvasCaughtUp({
      workflowId: 'wf-prep',
      opIds: ['op-during-stop'],
      isLive: true
    })
    session.stop()
    expect(
      conversation.getPendingSend('cm-surviving-stop')?.canvasOutcomeAtStart
    ).toBe(6)
    expect(
      conversation.getPendingSend('cm-surviving-stop')?.canvasEvidence
    ).toEqual([
      { workflowId: 'wf-prep', opIds: ['op-during-stop'], isLive: true }
    ])
  })

  it.for([
    {
      label: 'timeout',
      makeError: () => new DOMException('request timed out', 'TimeoutError'),
      expectedMessage: enMessages.agent.sendFailedUncertain
    },
    {
      label: 'unreadable ack',
      makeError: () =>
        new AgentResponseUnreadableError(new SyntaxError('truncated json')),
      expectedMessage: enMessages.agent.sendFailedUncertain
    },
    {
      label: 'accepted ack body times out',
      makeError: () =>
        new AgentResponseUnreadableError(
          new DOMException('Agent post message timeout', 'TimeoutError')
        ),
      expectedMessage: enMessages.agent.sendFailedUncertain
    }
  ])(
    'drops events for an unknown turn when ack is lost ($label) and deduplicates the failed row once history loads',
    async ({ makeError, expectedMessage }) => {
      const conversation = useAgentConversationStore()
      const events = fakeEvents()
      let rejectPost!: (error: unknown) => void
      const postMessage = vi.fn(
        () =>
          new Promise<AgentTurnAccepted>((_resolve, reject) => {
            rejectPost = reject
          })
      )
      const serverHistory: AgentMessages = [
        historyRow(1, 'user', 'turn-prev', 'Earlier prompt', 'u-1', 'th-lost'),
        historyRow(
          2,
          'assistant',
          'turn-prev',
          'Earlier reply',
          'a-1',
          'th-lost'
        )
      ]
      const getMessages = vi.fn(async () => [...serverHistory])
      const session = useAgentSession({
        rest: fakeRest({ postMessage, getMessages }),
        events: events.source
      })
      session.start()
      events.status(true)
      await session.loadThread('th-lost')

      const sending = session.sendMessage(
        'Ack lost prompt',
        [],
        [],
        [],
        () => undefined,
        'cm-ack-lost'
      )
      await vi.waitFor(() => expect(postMessage).toHaveBeenCalledOnce())

      events.emit(
        wire({
          type: 'agent_message_delta',
          data: {
            delta: 'Hidden reply from unacked turn',
            message_id: 'msg-server-2',
            thread_id: 'th-lost'
          }
        })
      )
      events.emit(
        wire({
          type: 'agent_message_done',
          data: {
            message_id: 'msg-server-2',
            thread_id: 'th-lost',
            usage: null
          }
        })
      )

      rejectPost(makeError())
      expect(await sending).toBe(false)

      expect(session.entries.value).toHaveLength(3)
      expect(session.entries.value[2]).toMatchObject({
        role: 'user',
        text: 'Ack lost prompt',
        pending: {
          status: 'failed',
          failure: {
            kind: 'request',
            message: expectedMessage,
            retryable: false
          }
        }
      })
      expect(
        session.entries.value.some(
          (entry) =>
            entry.role === 'assistant' &&
            entry.parts.some(
              (part) =>
                part.type === 'text' &&
                part.text.includes('Hidden reply from unacked turn')
            )
        )
      ).toBe(false)

      serverHistory.push(
        historyRow(
          3,
          'user',
          'msg-server-2',
          'Ack lost prompt',
          'u-2',
          'th-lost'
        ),
        historyRow(
          4,
          'assistant',
          'msg-server-2',
          'Hidden reply from unacked turn',
          'msg-server-2',
          'th-lost'
        )
      )
      await session.loadThread('th-lost')

      const userEntries = session.entries.value.filter(
        (entry) => entry.role === 'user'
      )
      expect(userEntries.map((entry) => entry.text)).toEqual([
        'Earlier prompt',
        'Ack lost prompt'
      ])
      expect(userEntries.every((entry) => entry.pending === undefined)).toBe(
        true
      )
      expect(conversation.getPendingSend('cm-ack-lost')).toBeUndefined()
      expect(session.entries.value.at(-1)).toMatchObject({
        role: 'assistant',
        streaming: false,
        parts: [{ type: 'text', text: 'Hidden reply from unacked turn' }]
      })
    }
  )

  it('recovers and finishes a turn when the socket disconnects and reconnects while POST is in flight and frames are lost', async () => {
    const events = fakeEvents()
    let resolvePost!: (ack: AgentTurnAccepted) => void
    const postMessage = vi.fn(
      () =>
        new Promise<AgentTurnAccepted>((resolve) => {
          resolvePost = resolve
        })
    )
    const getMessages = vi.fn(async () => [
      historyRow(
        1,
        'user',
        'msg-gap',
        'Dropped socket prompt',
        'u-gap',
        'th-gap'
      ),
      historyRow(
        2,
        'assistant',
        'msg-gap',
        'Recovered reply after gap',
        'msg-gap',
        'th-gap'
      )
    ])
    const session = useAgentSession({
      rest: fakeRest({ postMessage, getMessages }),
      events: events.source
    })
    session.start()
    events.status(true)

    const sending = session.sendMessage(
      'Dropped socket prompt',
      [],
      [],
      [],
      () => undefined,
      'cm-gap'
    )
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledOnce())

    events.status(false)
    events.status(true)

    resolvePost({ thread_id: 'th-gap', message_id: 'msg-gap' })
    expect(await sending).toBe(true)

    await vi.waitFor(() => {
      expect(session.isSending.value).toBe(false)
      expect(session.isStreaming.value).toBe(false)
    })
    expect(getMessages).toHaveBeenCalledWith('th-gap', {
      signal: expect.any(AbortSignal)
    })
    expect(session.entries.value).toMatchObject([
      { role: 'user', text: 'Dropped socket prompt' },
      {
        role: 'assistant',
        streaming: false,
        parts: [{ type: 'text', text: 'Recovered reply after gap' }]
      }
    ])
  })

  it('recovers a turn when the socket disconnects during POST, ack arrives offline, and socket reconnects later', async () => {
    const events = fakeEvents()
    let resolvePost!: (ack: AgentTurnAccepted) => void
    const postMessage = vi.fn(
      () =>
        new Promise<AgentTurnAccepted>((resolve) => {
          resolvePost = resolve
        })
    )
    const getMessages = vi.fn(async () => [
      historyRow(1, 'user', 'msg-off', 'Offline ack prompt', 'u-off', 'th-off'),
      historyRow(
        2,
        'assistant',
        'msg-off',
        'Recovered on reconnect',
        'msg-off',
        'th-off'
      )
    ])
    const session = useAgentSession({
      rest: fakeRest({ postMessage, getMessages }),
      events: events.source
    })
    session.start()
    events.status(true)

    const sending = session.sendMessage(
      'Offline ack prompt',
      [],
      [],
      [],
      () => undefined,
      'cm-off'
    )
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledOnce())

    events.status(false)
    resolvePost({ thread_id: 'th-off', message_id: 'msg-off' })
    expect(await sending).toBe(true)
    expect(getMessages).not.toHaveBeenCalled()
    expect(session.isStreaming.value).toBe(true)

    events.status(true)
    await vi.waitFor(() => expect(session.isStreaming.value).toBe(false))
    expect(session.entries.value).toMatchObject([
      { role: 'user', text: 'Offline ack prompt' },
      {
        role: 'assistant',
        streaming: false,
        parts: [{ type: 'text', text: 'Recovered on reconnect' }]
      }
    ])
  })

  it('reconciles missed deltas when the socket drops and reconnects during POST and done arrives before ack', async () => {
    const events = fakeEvents()
    let resolvePost!: (ack: AgentTurnAccepted) => void
    const postMessage = vi.fn(
      () =>
        new Promise<AgentTurnAccepted>((resolve) => {
          resolvePost = resolve
        })
    )
    const getMessages = vi.fn(async () => [
      historyRow(1, 'user', 'msg-part', 'Partial gap', 'u-part', 'th-part'),
      historyRow(
        2,
        'assistant',
        'msg-part',
        'First part. Second part.',
        'msg-part',
        'th-part'
      )
    ])
    const session = useAgentSession({
      rest: fakeRest({ postMessage, getMessages }),
      events: events.source
    })
    session.start()
    events.status(true)

    const sending = session.sendMessage(
      'Partial gap',
      [],
      [],
      [],
      () => undefined,
      'cm-part'
    )
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledOnce())

    events.status(false)
    events.status(true)
    events.emit(
      wire({
        type: 'agent_message_delta',
        data: {
          delta: 'Second part.',
          message_id: 'msg-part',
          thread_id: 'th-part'
        }
      })
    )
    events.emit(
      wire({
        type: 'agent_message_done',
        data: { message_id: 'msg-part', thread_id: 'th-part', usage: null }
      })
    )

    resolvePost({ thread_id: 'th-part', message_id: 'msg-part' })
    expect(await sending).toBe(true)

    await vi.waitFor(() =>
      expect(session.entries.value[1]).toMatchObject({
        role: 'assistant',
        streaming: false,
        parts: [{ type: 'text', text: 'First part. Second part.' }]
      })
    )
  })

  it('recovers a background turn when user switches away and the socket drops and reconnects while POST is in flight', async () => {
    const conversation = useAgentConversationStore()
    const events = fakeEvents()
    let resolvePost!: (ack: AgentTurnAccepted) => void
    const postMessage = vi.fn(
      () =>
        new Promise<AgentTurnAccepted>((resolve) => {
          resolvePost = resolve
        })
    )
    const getMessages = vi.fn(async () => [
      historyRow(
        1,
        'user',
        'msg-bg-gap',
        'Background gap prompt',
        'u-bg-gap',
        'th-bg-gap'
      ),
      historyRow(
        2,
        'assistant',
        'msg-bg-gap',
        'Recovered background reply',
        'msg-bg-gap',
        'th-bg-gap'
      )
    ])
    const session = useAgentSession({
      rest: fakeRest({ postMessage, getMessages }),
      events: events.source
    })
    session.start()
    events.status(true)

    const sending = session.sendMessage(
      'Background gap prompt',
      [],
      [],
      [],
      () => undefined,
      'cm-bg-gap'
    )
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledOnce())

    session.newChat()
    events.status(false)
    events.status(true)

    resolvePost({ thread_id: 'th-bg-gap', message_id: 'msg-bg-gap' })
    expect(await sending).toBe(true)

    await vi.waitFor(() => expect(conversation.liveTurns()).toEqual([]))
    expect(getMessages).toHaveBeenCalledWith('th-bg-gap', {
      signal: expect.any(AbortSignal)
    })
  })

  it.for([502, 503, 504])(
    'treats HTTP %i without Retry-After as uncertain with retryable: false so Retry cannot duplicate an accepted turn',
    async (status) => {
      const postMessage = vi
        .fn()
        .mockRejectedValue(
          new AgentApiError(`HTTP ${status}`, status, undefined)
        )
      const session = useAgentSession({
        rest: fakeRest({ postMessage }),
        events: fakeEvents().source
      })
      session.start()

      expect(
        await session.sendMessage(
          'Gateway failure prompt',
          [],
          [],
          [],
          () => undefined,
          `cm-${status}`
        )
      ).toBe(false)

      expect(session.entries.value).toMatchObject([
        {
          role: 'user',
          text: 'Gateway failure prompt',
          pending: {
            status: 'failed',
            failure: {
              kind: 'request',
              message: enMessages.agent.sendFailedUncertain,
              retryable: false
            }
          }
        }
      ])
    }
  )

  it('keeps HTTP 503 with Retry-After retryable after the announced delay', async () => {
    const postMessage = vi
      .fn()
      .mockRejectedValue(new AgentApiError('overloaded', 503, undefined, 15))
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source
    })
    session.start()

    expect(
      await session.sendMessage(
        'Retry-after prompt',
        [],
        [],
        [],
        () => undefined,
        'cm-503-ra'
      )
    ).toBe(false)

    expect(session.entries.value).toMatchObject([
      {
        role: 'user',
        text: 'Retry-after prompt',
        pending: {
          status: 'failed',
          failure: {
            kind: 'retry_after',
            retryAfterSeconds: 15
          }
        }
      }
    ])
  })

  it.for([
    { status: 502, retryAfterSeconds: 10 },
    { status: 503, retryAfterSeconds: undefined },
    { status: 504, retryAfterSeconds: 10 }
  ])(
    'keeps HTTP $status uncertain and non-retryable in both UI failure and send telemetry',
    async ({ status, retryAfterSeconds }) => {
      telemetry.trackAgentError.mockClear()
      const error = new AgentApiError(
        `HTTP ${status}`,
        status,
        undefined,
        retryAfterSeconds
      )
      const postMessage = vi.fn().mockRejectedValue(error)
      const session = useAgentSession({
        rest: fakeRest({ postMessage }),
        events: fakeEvents().source
      })
      session.start()

      expect(
        await session.sendMessage(
          'Gateway retry-after prompt',
          [],
          [],
          [],
          () => undefined,
          `cm-${status}-ra`
        )
      ).toBe(false)

      expect(session.entries.value).toMatchObject([
        {
          role: 'user',
          text: 'Gateway retry-after prompt',
          pending: {
            status: 'failed',
            failure: {
              kind: 'request',
              message: enMessages.agent.sendFailedUncertain,
              retryable: false,
              uncertain: true
            }
          }
        }
      ])
      expect(telemetry.trackAgentError).toHaveBeenCalledWith({
        error_class: 'request_failed',
        failure_stage: 'pre_acceptance',
        retryable: false,
        turn_accepted: false,
        ui_treatment: 'inline_notice'
      })
    }
  )

  it('reconciles missed deltas when a send begins before the initial WS connects and finishes via a buffered done event', async () => {
    const events = fakeEvents()
    const conversation = useAgentConversationStore()
    let resolvePost!: (ack: { thread_id: string; message_id: string }) => void
    const postMessage = vi.fn(
      () =>
        new Promise<{ thread_id: string; message_id: string }>((resolve) => {
          resolvePost = resolve
        })
    )
    const getMessages = vi.fn().mockResolvedValue([
      {
        id: 'u-init',
        thread_id: 'th-init',
        turn_id: 'msg-init',
        seq: 1,
        role: 'user',
        status: 'complete',
        content: { text: 'Initial socket send' }
      },
      {
        id: 'msg-init',
        thread_id: 'th-init',
        turn_id: 'msg-init',
        seq: 2,
        role: 'assistant',
        status: 'complete',
        content: { text: 'Full reply recovered after initial connect' }
      }
    ])
    const session = useAgentSession({
      rest: fakeRest({ postMessage, getMessages }),
      events: events.source
    })
    session.start()

    const sending = session.sendMessage(
      'Initial socket send',
      [],
      [],
      [],
      () => undefined,
      'cm-init-gap'
    )
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledOnce())

    events.status(true)
    events.emit({
      type: 'agent_message_done',
      data: { thread_id: 'th-init', message_id: 'msg-init' }
    })
    resolvePost({ thread_id: 'th-init', message_id: 'msg-init' })
    expect(await sending).toBe(true)

    await vi.waitFor(() =>
      expect(
        conversation.entries.some(
          (entry) =>
            entry.role === 'assistant' &&
            entry.parts.some(
              (part) =>
                part.type === 'text' &&
                part.text === 'Full reply recovered after initial connect'
            )
        )
      ).toBe(true)
    )
  })

  it('still installs the accepted turn when onBlankSendAccepted throws', async () => {
    const conversation = useAgentConversationStore()
    const events = fakeEvents()
    const postMessage = vi.fn().mockResolvedValue({
      thread_id: 'th-blank-cb',
      message_id: 'msg-blank-cb'
    })
    const onBlankSendAccepted = vi.fn(() => {
      throw new Error('blank callback failed')
    })
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: events.source,
      onBlankSendAccepted
    })
    session.start()

    const sent = await session.sendMessage(
      'First blank message',
      [],
      [],
      [],
      () => undefined,
      'cm-blank-cb'
    )

    expect(sent).toBe(true)
    expect(onBlankSendAccepted).toHaveBeenCalledOnce()
    expect(conversation.threadId).toBe('th-blank-cb')
    expect(conversation.messages.map((message) => message.id)).toContain(
      'msg-blank-cb'
    )
  })

  it('clears isHydrating once a newer load makes the thread ready even while an older load is still pending', async () => {
    const events = fakeEvents()
    let resolveStale!: (rows: []) => void
    const getMessages = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<[]>((resolve) => {
            resolveStale = resolve
          })
      )
      .mockResolvedValueOnce([])
    const session = useAgentSession({
      rest: fakeRest({ getMessages }),
      events: events.source
    })
    session.start({ restore: false })

    const staleLoad = session.loadThread('th-race')
    expect(session.isHydrating.value).toBe(true)

    expect(await session.loadThread('th-race')).toBe(true)
    expect(session.isTranscriptReady.value).toBe(true)
    expect(session.isHydrating.value).toBe(false)

    resolveStale([])
    await staleLoad
    expect(session.isHydrating.value).toBe(false)
  })

  it('clears isHydrating immediately when a 409 reattachment hydration times out', async () => {
    vi.useFakeTimers()
    try {
      const conversation = useAgentConversationStore()
      const events = fakeEvents()
      let resolveReattach!: (rows: []) => void
      const getMessages = vi.fn(
        () =>
          new Promise<[]>((resolve) => {
            resolveReattach = resolve
          })
      )
      const postMessage = vi.fn().mockRejectedValueOnce(
        new AgentApiError(
          'a turn is already in progress for this thread',
          409,
          {
            error: 'a turn is already in progress for this thread',
            type: 'TURN_IN_PROGRESS',
            active_message_id: 'turn-active',
            turn_id: 'turn-active'
          }
        )
      )
      const session = useAgentSession({
        rest: fakeRest({ postMessage, getMessages }),
        events: events.source
      })
      session.start({ restore: false })
      conversation.setThreadId('th-reattach')

      const sending = session.sendMessage(
        'second prompt',
        [],
        [],
        [],
        () => undefined,
        'cm-409-timeout'
      )
      await vi.waitFor(() => expect(getMessages).toHaveBeenCalledOnce())
      expect(session.isHydrating.value).toBe(true)

      await vi.advanceTimersByTimeAsync(15_000)
      expect(await sending).toBe(false)
      expect(session.isHydrating.value).toBe(false)

      resolveReattach([])
      await Promise.resolve()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('useAgentSession transcript cache (TC-01..TC-14)', () => {
  type Rows = AgentMessages
  type Answer = () => Promise<Rows>

  beforeEach(() => {
    localStorage.clear()
  })

  const rowsOf = (
    threadId: string,
    answer = `Answer in ${threadId}`,
    status: 'complete' | 'streaming' = 'complete',
    turnId = `${threadId}-turn`,
    prompt = `Prompt in ${threadId}`
  ): Rows => [
    {
      ...historyRow(1, 'user', turnId, prompt, `${threadId}-user`),
      thread_id: threadId
    },
    {
      ...historyRow(
        2,
        'assistant',
        turnId,
        answer,
        turnId === `${threadId}-turn` ? `${threadId}-assistant` : turnId
      ),
      thread_id: threadId,
      status
    }
  ]

  const ok =
    (rows: Rows): Answer =>
    () =>
      Promise.resolve(rows)
  const failing = (): Answer => () => Promise.reject(new Error('offline'))

  function held() {
    let release!: (rows: Rows) => void
    let fail!: (error: unknown) => void
    const rows = new Promise<Rows>((resolve, reject) => {
      release = resolve
      fail = reject
    })
    return { answer: (): Promise<Rows> => rows, release, fail }
  }

  function heldPost() {
    let resolve!: (ack: AgentTurnAccepted) => void
    let reject!: (error: unknown) => void
    const response = new Promise<AgentTurnAccepted>((res, rej) => {
      resolve = res
      reject = rej
    })
    return { response, resolve, reject }
  }

  function serve(queues: Record<string, Answer[]> = {}) {
    return vi.fn(
      async (
        threadId: string,
        options: { signal?: AbortSignal } = {}
      ): Promise<Rows> =>
        options.signal
          ? hangingGetMessages(threadId, options)
          : (queues[threadId]?.shift() ?? ok(rowsOf(threadId)))()
    )
  }

  function openSession(
    getMessages: ReturnType<typeof serve>,
    rest: Partial<AgentRestClient> = {},
    extraDeps: Partial<AgentSessionDeps> = {}
  ) {
    const events = fakeEvents()
    const restored = vi.fn<() => Promise<boolean> | boolean>(() => true)
    let backgroundReadCount = 0
    const backgroundReadWaiters: Array<() => void> = []
    const session = useAgentSession({
      rest: fakeRest({ getMessages, ...rest }),
      events: events.source,
      workflow: { current: () => undefined, adopted: vi.fn(), restored },
      onBackgroundTranscriptSettled: () => {
        backgroundReadCount += 1
        while (backgroundReadWaiters.length > 0)
          backgroundReadWaiters.shift()?.()
      },
      ...extraDeps
    })
    session.start({ restore: false })
    async function afterBackgroundRead(
      action?: () => void | Promise<unknown>,
      expected = 1
    ): Promise<void> {
      const target = backgroundReadCount + expected
      await action?.()
      while (backgroundReadCount < target) {
        await new Promise<void>((resolve) => {
          backgroundReadWaiters.push(resolve)
        })
      }
    }
    return { session, events, restored, getMessages, afterBackgroundRead }
  }

  type Session = ReturnType<typeof openSession>['session']

  const prompts = (session: Session): string[] =>
    session.entries.value.flatMap((entry) =>
      entry.role === 'user' ? [entry.text] : []
    )

  const answerShown = (session: Session): string =>
    session.entries.value
      .flatMap((entry) => (entry.role === 'assistant' ? entry.parts : []))
      .flatMap((part) => (part.type === 'text' ? [part.text] : []))
      .join('')

  const fetchesExcludingPolls = (
    getMessages: ReturnType<typeof serve>,
    threadId: string
  ): number =>
    getMessages.mock.calls.filter(
      ([id, options]) => id === threadId && options === undefined
    ).length

  async function sessionThatLeftAForB(
    queues: Record<string, Answer[]> = {},
    rest: Partial<AgentRestClient> = {},
    extraDeps: Partial<AgentSessionDeps> = {}
  ) {
    const opened = openSession(serve(queues), rest, extraDeps)
    await opened.session.loadThread('th-a')
    await opened.session.loadThread('th-b')
    return opened
  }

  it.for([
    { via: 'a History row', options: undefined },
    {
      via: 'a tab returning to its chat',
      options: { keepOpenChatUntilLoaded: true }
    }
  ])(
    'TC-01 shows a chat it fetched before in the same step as $via, without waiting for the server',
    async ({ options }) => {
      const recheck = held()
      const { session } = await sessionThatLeftAForB({
        'th-a': [ok(rowsOf('th-a')), recheck.answer]
      })

      const returning = session.loadThread('th-a', () => true, options)

      expect(session.threadId.value).toBe('th-a')
      expect(session.isTranscriptReady.value).toBe(true)
      expect(prompts(session)).toEqual(['Prompt in th-a'])
      expect(await returning).toBe(true)
      session.stop()
    }
  )

  it('TC-02 leaves the rows alone when the re-check finds the same transcript', async () => {
    const recheck = held()
    const { session, getMessages, afterBackgroundRead } =
      await sessionThatLeftAForB({
        'th-a': [ok(rowsOf('th-a')), recheck.answer]
      })
    const returning = session.loadThread('th-a')
    expect(prompts(session)).toEqual(['Prompt in th-a'])
    await returning
    const shown = session.entries.value
    await vi.waitFor(() =>
      expect(fetchesExcludingPolls(getMessages, 'th-a')).toBe(2)
    )

    await afterBackgroundRead(() => recheck.release(rowsOf('th-a')))

    expect(session.entries.value).toBe(shown)
    session.stop()
  })

  it('TC-03 replaces the rows in place when the re-check finds the chat moved on, without restoring its workflow again', async () => {
    const recheck = held()
    const { session, restored } = await sessionThatLeftAForB({
      'th-a': [ok(rowsOf('th-a')), recheck.answer]
    })
    const returning = session.loadThread('th-a')
    expect(answerShown(session)).toBe('Answer in th-a')
    await returning
    expect(restored).toHaveBeenCalledTimes(3)

    recheck.release(rowsOf('th-a', 'An answer written elsewhere'))

    await vi.waitFor(() =>
      expect(answerShown(session)).toBe('An answer written elsewhere')
    )
    expect(session.threadId.value).toBe('th-a')
    expect(restored).toHaveBeenCalledTimes(3)
    session.stop()
  })

  it('TC-04 drops the re-check when a follow-up send is still optimistic in flight before POST acceptance', async () => {
    const recheck = held()
    const post = heldPost()
    const { session, afterBackgroundRead } = await sessionThatLeftAForB(
      { 'th-a': [ok(rowsOf('th-a')), recheck.answer] },
      { postMessage: vi.fn(() => post.response) }
    )
    const returning = session.loadThread('th-a')
    await returning

    const sending = session.sendMessage('Optimistic follow-up')
    expect(prompts(session)).toEqual(['Prompt in th-a', 'Optimistic follow-up'])

    await afterBackgroundRead(() =>
      recheck.release(rowsOf('th-a', 'An answer written elsewhere'))
    )

    expect(prompts(session)).toEqual(['Prompt in th-a', 'Optimistic follow-up'])
    expect(answerShown(session)).toBe('Answer in th-a')

    post.resolve({ thread_id: 'th-a', message_id: 'msg-a' })
    await sending
    session.stop()
  })

  it('TC-04 drops the re-check when an optimistic follow-up send failed on screen', async () => {
    const recheck = held()
    const post = heldPost()
    const { session, afterBackgroundRead } = await sessionThatLeftAForB(
      { 'th-a': [ok(rowsOf('th-a')), recheck.answer] },
      { postMessage: vi.fn(() => post.response) }
    )
    await session.loadThread('th-a')

    const sending = session.sendMessage('Failed follow-up')
    post.reject(new TypeError('Failed to fetch'))
    expect(await sending).toBe(false)

    await afterBackgroundRead(() =>
      recheck.release(rowsOf('th-a', 'An answer written elsewhere'))
    )

    expect(prompts(session)).toEqual(['Prompt in th-a', 'Failed follow-up'])
    expect(answerShown(session)).toBe('Answer in th-a')
    session.stop()
  })

  it('TC-04 drops the answer of the re-check when the user sent a message meanwhile and it accepted', async () => {
    const recheck = held()
    const { session, afterBackgroundRead } = await sessionThatLeftAForB(
      { 'th-a': [ok(rowsOf('th-a')), recheck.answer] },
      {
        postMessage: vi.fn(async (threadId: string) => ({
          thread_id: threadId,
          message_id: 'msg-a'
        }))
      }
    )
    const returning = session.loadThread('th-a')
    expect(prompts(session)).toEqual(['Prompt in th-a'])
    await returning

    await session.sendMessage('A follow-up')
    await afterBackgroundRead(() =>
      recheck.release(rowsOf('th-a', 'An answer written elsewhere'))
    )

    expect(prompts(session)).toContain('A follow-up')
    expect(answerShown(session)).not.toContain('An answer written elsewhere')
    session.stop()
  })

  it('TC-04 also drops the answer of the re-check when the turn the user started has finished by then', async () => {
    const recheck = held()
    const { session, events, afterBackgroundRead } = await sessionThatLeftAForB(
      { 'th-a': [ok(rowsOf('th-a')), recheck.answer] },
      {
        postMessage: vi.fn(async (threadId: string) => ({
          thread_id: threadId,
          message_id: 'msg-a'
        }))
      }
    )
    await session.loadThread('th-a')

    await session.sendMessage('A follow-up')
    events.emit(doneIn('th-a', 'msg-a'))
    await afterBackgroundRead(() =>
      recheck.release(rowsOf('th-a', 'An answer written elsewhere'))
    )

    expect(prompts(session)).toContain('A follow-up')
    expect(answerShown(session)).not.toContain('An answer written elsewhere')
    session.stop()
  })

  it('TC-05 keeps the screen on what the user opened meanwhile, and keeps the fresh transcript for the next switch', async () => {
    const recheck = held()
    const { session, afterBackgroundRead } = await sessionThatLeftAForB({
      'th-a': [
        ok(rowsOf('th-a')),
        recheck.answer,
        ok(rowsOf('th-a', 'An answer written elsewhere'))
      ]
    })
    const returning = session.loadThread('th-a')
    expect(prompts(session)).toEqual(['Prompt in th-a'])
    await returning
    await session.loadThread('th-b')

    await afterBackgroundRead(() =>
      recheck.release(rowsOf('th-a', 'An answer written elsewhere'))
    )
    expect(prompts(session)).toEqual(['Prompt in th-b'])

    const back = session.loadThread('th-a')
    expect(answerShown(session)).toBe('An answer written elsewhere')
    await back
    session.stop()
  })

  it('TC-06 loads a chat as before once something happened in it after it was fetched', async () => {
    const warm = held()
    const reload = held()
    const { session, events } = openSession(
      serve({ 'th-a': [ok(rowsOf('th-a')), warm.answer, reload.answer] })
    )
    await session.loadThread('th-a')
    events.emit(deltaIn('th-a', 'th-a-turn', 'Typing'))
    await session.loadThread('th-b')

    const returning = session.loadThread('th-a')

    expect(session.isTranscriptReady.value).toBe(false)
    reload.release(rowsOf('th-a', 'The answer after it moved on'))
    expect(await returning).toBe(true)
    expect(answerShown(session)).toBe('The answer after it moved on')
    session.stop()
  })

  it('TC-17 keeps a kept transcript plus in-page follow-up ready at once on return', async () => {
    const recheck = held()
    const { session } = openSession(
      serve({ 'th-a': [ok(rowsOf('th-a')), recheck.answer] }),
      {
        postMessage: vi.fn(async (threadId: string) => ({
          thread_id: threadId,
          message_id: 'msg-a'
        }))
      }
    )
    await session.loadThread('th-a')
    await session.sendMessage('A follow-up')
    await session.loadThread('th-b')

    const returning = session.loadThread('th-a')

    expect(session.isTranscriptReady.value).toBe(true)
    expect(prompts(session)).toEqual(['Prompt in th-a', 'A follow-up'])
    recheck.release(rowsOf('th-a', 'The answer after it moved on'))
    expect(await returning).toBe(true)
    session.stop()
  })

  it('TC-06 + T1-13 touches cache on send start, skips warming a left chat while its send is in flight, and warms once accepted and done', async () => {
    const post = heldPost()
    const recheck1 = held()
    const warm = held()
    const recheck2 = held()
    const { session, events, getMessages, afterBackgroundRead } = openSession(
      serve({
        'th-a': [
          ok(rowsOf('th-a')),
          recheck1.answer,
          warm.answer,
          recheck2.answer
        ]
      }),
      { postMessage: vi.fn(() => post.response) }
    )
    await session.loadThread('th-a')

    const sending = session.sendMessage('In-flight follow-up')
    await session.loadThread('th-b')

    expect(fetchesExcludingPolls(getMessages, 'th-a')).toBe(1)

    const backWhileInFlight = session.loadThread('th-a')
    expect(session.isTranscriptReady.value).toBe(true)
    expect(prompts(session)).toEqual(['Prompt in th-a', 'In-flight follow-up'])
    await afterBackgroundRead(() => recheck1.release(rowsOf('th-a')))
    await backWhileInFlight

    await session.loadThread('th-b')
    post.resolve({ thread_id: 'th-a', message_id: 'msg-a-bg' })
    await sending
    expect(fetchesExcludingPolls(getMessages, 'th-a')).toBe(2)

    events.emit(deltaIn('th-a', 'msg-a-bg', 'Background reply'))
    events.emit(doneIn('th-a', 'msg-a-bg'))
    expect(fetchesExcludingPolls(getMessages, 'th-a')).toBe(3)
    await afterBackgroundRead(() =>
      warm.release([
        ...rowsOf('th-a'),
        {
          ...historyRow(3, 'user', 'msg-a-bg', 'In-flight follow-up', 'u-bg'),
          thread_id: 'th-a'
        },
        {
          ...historyRow(
            4,
            'assistant',
            'msg-a-bg',
            'Background reply',
            'msg-a-bg'
          ),
          thread_id: 'th-a'
        }
      ])
    )

    const returning = session.loadThread('th-a')
    expect(session.isTranscriptReady.value).toBe(true)
    expect(answerShown(session)).toBe('Answer in th-aBackground reply')
    recheck2.release(rowsOf('th-a'))
    await returning
    session.stop()
  })

  it('TC-06 invalidates kept transcripts for frames held behind an unrelated in-flight send', async () => {
    const postB = heldPost()
    const reload = held()
    const { session, events } = openSession(
      serve({ 'th-a': [ok(rowsOf('th-a')), reload.answer] }),
      { postMessage: vi.fn(() => postB.response) }
    )
    await session.loadThread('th-a')
    await session.loadThread('th-b')

    const sendingB = session.sendMessage('Pending in b')
    events.emit(deltaIn('th-a', 'msg-other-turn', 'Moved on'))

    const returning = session.loadThread('th-a')
    expect(session.isTranscriptReady.value).toBe(false)
    reload.release(rowsOf('th-a', 'Moved on'))
    await returning

    postB.resolve({ thread_id: 'th-b', message_id: 'msg-b' })
    await sendingB
    session.stop()
  })

  it('TC-06 does not count a tab notice as something that happened in the chat', async () => {
    const recheck = held()
    const { session, events } = await sessionThatLeftAForB({
      'th-a': [ok(rowsOf('th-a')), recheck.answer]
    })
    events.emit(
      wire({
        type: 'agent_active_tab',
        data: { thread_id: 'th-a', message_id: 'msg-a', workflow_id: 'wf-1' }
      })
    )

    const returning = session.loadThread('th-a')

    expect(session.isTranscriptReady.value).toBe(true)
    await returning
    session.stop()
  })

  it('TC-06 counts an extension change in the chat as something that happened in it', async () => {
    const reload = held()
    const { session, events } = await sessionThatLeftAForB({
      'th-a': [ok(rowsOf('th-a')), reload.answer]
    })
    events.emit(
      wire({
        type: 'agent_extension_changed',
        data: {
          thread_id: 'th-a',
          message_id: 'msg-a',
          action: 'enabled',
          pack: 'pack-a',
          agent_created: false,
          restart_required: false
        }
      })
    )

    const returning = session.loadThread('th-a')

    expect(session.isTranscriptReady.value).toBe(false)
    reload.release(rowsOf('th-a'))
    await returning
    session.stop()
  })

  it('TC-08 fetches a chat the user leaves in the background, so that coming back is quick', async () => {
    const recheck = held()
    const { session, events, getMessages, afterBackgroundRead } = openSession(
      serve({
        'th-1': [
          ok(
            rowsOf('th-1', 'Server warmed reply', 'complete', 'msg-1', 'hello')
          ),
          recheck.answer
        ]
      })
    )
    await session.sendMessage('hello')
    events.emit(delta('msg-1', 'Hello there'))
    events.emit(done('msg-1'))
    await afterBackgroundRead(() => session.loadThread('th-2'))
    expect(fetchesExcludingPolls(getMessages, 'th-1')).toBe(1)

    const returning = session.loadThread('th-1')

    expect(session.isTranscriptReady.value).toBe(true)
    expect(answerShown(session)).toBe('Server warmed reply')
    await returning
    session.stop()
  })

  it('TC-16 shows a chat created here at once even when the user is back before the background warm arrives', async () => {
    const warm = held()
    const reload = held()
    const { session, events } = openSession(
      serve({ 'th-1': [warm.answer, reload.answer] })
    )
    await session.sendMessage('hello')
    events.emit(delta('msg-1', 'Hello there'))
    events.emit(done('msg-1'))
    await session.loadThread('th-2')

    const returning = session.loadThread('th-1')

    expect(session.isTranscriptReady.value).toBe(true)
    expect(answerShown(session)).toBe('Hello there')
    reload.release([
      {
        ...historyRow(1, 'user', 'msg-1', 'hello', 'u-msg-1'),
        thread_id: 'th-1'
      },
      {
        ...historyRow(2, 'assistant', 'msg-1', 'Hello there', 'msg-1'),
        thread_id: 'th-1'
      }
    ])
    expect(await returning).toBe(true)
    warm.release(rowsOf('th-1', 'Hello there'))
    session.stop()
  })

  it('TC-08 also fetches a chat the user leaves for a blank chat', async () => {
    const recheck = held()
    const { session, events, getMessages, afterBackgroundRead } = openSession(
      serve({
        'th-1': [
          ok(
            rowsOf('th-1', 'Server warmed reply', 'complete', 'msg-1', 'hello')
          ),
          recheck.answer
        ]
      })
    )
    await session.sendMessage('hello')
    events.emit(delta('msg-1', 'Hello there'))
    events.emit(done('msg-1'))
    await afterBackgroundRead(() =>
      session.newChat('new_chat_button', 'blank:tab-b')
    )
    expect(fetchesExcludingPolls(getMessages, 'th-1')).toBe(1)

    const returning = session.loadThread('th-1')

    expect(session.isTranscriptReady.value).toBe(true)
    expect(answerShown(session)).toBe('Server warmed reply')
    await returning
    session.stop()
  })

  it('TC-09 fetches the transcript of a chat whose turn finishes while the user is elsewhere, and not before', async () => {
    const recheck = held()
    const { session, events, getMessages, afterBackgroundRead } = openSession(
      serve({
        'th-1': [
          ok(rowsOf('th-1', 'Hello there', 'complete', 'msg-1', 'hello')),
          recheck.answer
        ]
      })
    )
    await session.sendMessage('hello')
    await session.loadThread('th-2')
    expect(fetchesExcludingPolls(getMessages, 'th-1')).toBe(0)
    events.emit(delta('msg-1', 'Hello there'))
    await afterBackgroundRead(() => events.emit(done('msg-1')))
    expect(fetchesExcludingPolls(getMessages, 'th-1')).toBe(1)

    const returning = session.loadThread('th-1')

    expect(session.isTranscriptReady.value).toBe(true)
    expect(answerShown(session)).toBe('Hello there')
    await returning
    session.stop()
  })

  it('TC-10 keeps nothing once the session stops', async () => {
    const reload = held()
    const { session } = openSession(
      serve({ 'th-a': [ok(rowsOf('th-a')), reload.answer] })
    )
    await session.loadThread('th-a')
    session.stop()
    session.start({ restore: false })

    const reopening = session.loadThread('th-a')

    expect(session.isTranscriptReady.value).toBe(false)
    reload.release(rowsOf('th-a'))
    expect(await reopening).toBe(true)
    session.stop()
  })

  it('TC-11 shows no error for a failed re-check and fetches the chat again next time', async () => {
    const warm = held()
    const reload = held()
    const { session, getMessages, afterBackgroundRead } =
      await sessionThatLeftAForB({
        'th-a': [ok(rowsOf('th-a')), failing(), warm.answer, reload.answer]
      })
    await afterBackgroundRead(async () => {
      const returning = session.loadThread('th-a')
      expect(prompts(session)).toEqual(['Prompt in th-a'])
      await returning
    })
    expect(fetchesExcludingPolls(getMessages, 'th-a')).toBe(2)

    expect(prompts(session)).toEqual(['Prompt in th-a'])
    expect(session.notices.value).toEqual([])
    await session.loadThread('th-b')
    const again = session.loadThread('th-a')
    expect(session.isTranscriptReady.value).toBe(false)
    reload.release(rowsOf('th-a'))
    await again
    session.stop()
  })

  it('TC-14 restores the workflow of a chat shown from memory, as for a fetched one', async () => {
    const { session, restored } = await sessionThatLeftAForB()
    expect(restored).toHaveBeenCalledTimes(2)

    await session.loadThread('th-a')

    expect(restored).toHaveBeenCalledTimes(3)
    session.stop()
  })

  it('TC-15: Ryan sequence — two created chats show at once while replies stream, then reconcile once settled', async () => {
    const warmA = held()
    const recheckB = held()
    let threadCount = 0
    const getMessages = serve({
      'th-a': [warmA.answer],
      'th-b': [recheckB.answer]
    })
    const { session, events } = openSession(getMessages, {
      postMessage: vi.fn(async () => {
        threadCount += 1
        return threadCount === 1
          ? { thread_id: 'th-a', message_id: 'msg-a', workflow_id: 'wf-a' }
          : { thread_id: 'th-b', message_id: 'msg-b', workflow_id: 'wf-b' }
      })
    })
    const conversation = useAgentConversationStore()

    await session.sendMessage('hi')
    events.emit(deltaIn('th-a', 'msg-a', 'working in a '))

    session.newChat('new_chat_button', 'blank:tab-b')
    await session.sendMessage('hi')
    events.emit(deltaIn('th-b', 'msg-b', 'working in b '))

    const returnA = session.loadThread('th-a', () => true, {
      keepOpenChatUntilLoaded: true
    })
    expect(session.threadId.value).toBe('th-a')
    expect(session.isTranscriptReady.value).toBe(true)
    expect(prompts(session)).toEqual(['hi'])
    expect(answerShown(session)).toBe('working in a ')
    expect(session.isStreaming.value).toBe(true)
    await returnA

    events.emit(deltaIn('th-a', 'msg-a', 'more in a'))
    expect(answerShown(session)).toBe('working in a more in a')

    const returnB = session.loadThread('th-b', () => true, {
      keepOpenChatUntilLoaded: true
    })
    expect(session.threadId.value).toBe('th-b')
    expect(session.isTranscriptReady.value).toBe(true)
    expect(prompts(session)).toEqual(['hi'])
    expect(answerShown(session)).toBe('working in b ')
    expect(session.isStreaming.value).toBe(true)
    await returnB
    expect(getMessages).not.toHaveBeenCalled()

    events.emit(doneIn('th-a', 'msg-a'))
    events.emit(doneIn('th-b', 'msg-b'))
    warmA.release([
      { ...historyRow(1, 'user', 'msg-a', 'hi', 'u-a'), thread_id: 'th-a' },
      {
        ...historyRow(2, 'assistant', 'msg-a', 'Server final A', 'msg-a'),
        thread_id: 'th-a',
        status: 'complete'
      }
    ])
    recheckB.release([
      { ...historyRow(1, 'user', 'msg-b', 'hi', 'u-b'), thread_id: 'th-b' },
      {
        ...historyRow(2, 'assistant', 'msg-b', 'Server final B', 'msg-b'),
        thread_id: 'th-b',
        status: 'complete'
      }
    ])
    await vi.waitFor(() => expect(answerShown(session)).toBe('Server final B'))
    expect(prompts(session)).toEqual(['hi'])
    expect(session.isStreaming.value).toBe(false)
    expect(conversation.isKnownChat('th-a')).toBe(true)
    expect(conversation.isKnownChat('th-b')).toBe(true)

    const backToA = session.loadThread('th-a', () => true, {
      keepOpenChatUntilLoaded: true
    })
    expect(session.isTranscriptReady.value).toBe(true)
    expect(prompts(session)).toEqual(['hi'])
    expect(answerShown(session)).toBe('Server final A')
    expect(session.isStreaming.value).toBe(false)
    await backToA
    session.stop()
  })

  it('TC-16: shows a chat created here at once when its background reply already finished before warm fetch arrives', async () => {
    const warm = held()
    const recheck = held()
    const { session, events, afterBackgroundRead } = openSession(
      serve({ 'th-a': [warm.answer, recheck.answer] }),
      {
        postMessage: vi.fn(async () => ({
          thread_id: 'th-a',
          message_id: 'msg-a'
        }))
      }
    )

    await session.sendMessage('hi')
    session.newChat('new_chat_button', 'blank:tab-b')
    events.emit(deltaIn('th-a', 'msg-a', 'Finished off screen'))
    events.emit(doneIn('th-a', 'msg-a'))

    const returning = session.loadThread('th-a', () => true, {
      keepOpenChatUntilLoaded: true
    })

    expect(session.threadId.value).toBe('th-a')
    expect(session.isTranscriptReady.value).toBe(true)
    expect(prompts(session)).toEqual(['hi'])
    expect(answerShown(session)).toBe('Finished off screen')
    expect(session.isStreaming.value).toBe(false)
    await returning

    const finishedRows: Rows = [
      {
        ...historyRow(1, 'user', 'msg-a', 'hi', 'u-msg-a'),
        thread_id: 'th-a'
      },
      {
        ...historyRow(2, 'assistant', 'msg-a', 'Finished off screen', 'msg-a'),
        thread_id: 'th-a'
      }
    ]
    await afterBackgroundRead(() => {
      warm.release(finishedRows)
      recheck.release(finishedRows)
    }, 2)
    expect(prompts(session)).toEqual(['hi'])
    expect(answerShown(session)).toBe('Finished off screen')
    session.stop()
  })

  it('TC-17: shows a kept transcript plus newer page turns at once without duplicates, whether running or finished', async () => {
    const recheckOnDone = held()
    const recheckDone = held()
    const { session, events, getMessages } = openSession(
      serve({
        'th-a': [
          ok(rowsOf('th-a', 'First answer')),
          recheckOnDone.answer,
          recheckDone.answer
        ]
      }),
      {
        postMessage: vi.fn(async () => ({
          thread_id: 'th-a',
          message_id: 'msg-2'
        }))
      }
    )

    await session.loadThread('th-a')
    await session.sendMessage('Second prompt')
    events.emit(deltaIn('th-a', 'msg-2', 'Second partial'))

    await session.loadThread('th-b')

    const returnRunning = session.loadThread('th-a', () => true, {
      keepOpenChatUntilLoaded: true
    })
    expect(session.isTranscriptReady.value).toBe(true)
    expect(prompts(session)).toEqual(['Prompt in th-a', 'Second prompt'])
    expect(answerShown(session)).toBe('First answerSecond partial')
    expect(session.isStreaming.value).toBe(true)
    await returnRunning
    expect(fetchesExcludingPolls(getMessages, 'th-a')).toBe(1)

    events.emit(deltaIn('th-a', 'msg-2', ' + live'))
    expect(prompts(session)).toEqual(['Prompt in th-a', 'Second prompt'])
    expect(answerShown(session)).toBe('First answerSecond partial + live')
    expect(session.isStreaming.value).toBe(true)

    events.emit(doneIn('th-a', 'msg-2'))
    expect(fetchesExcludingPolls(getMessages, 'th-a')).toBe(2)
    recheckOnDone.release([
      ...rowsOf('th-a', 'First answer'),
      {
        ...historyRow(3, 'user', 'msg-2', 'Second prompt', 'u-srv-2'),
        thread_id: 'th-a'
      },
      {
        ...historyRow(4, 'assistant', 'msg-2', 'Second settled', 'msg-2'),
        thread_id: 'th-a',
        status: 'complete'
      }
    ])
    await vi.waitFor(() =>
      expect(answerShown(session)).toBe('First answerSecond settled')
    )

    await session.loadThread('th-b')
    const returnDone = session.loadThread('th-a', () => true, {
      keepOpenChatUntilLoaded: true
    })
    expect(session.isTranscriptReady.value).toBe(true)
    expect(prompts(session)).toEqual(['Prompt in th-a', 'Second prompt'])
    expect(answerShown(session)).toBe('First answerSecond settled')
    expect(session.isStreaming.value).toBe(false)
    await returnDone

    recheckDone.release([
      ...rowsOf('th-a', 'First answer'),
      {
        ...historyRow(3, 'user', 'msg-2', 'Second prompt', 'u-srv-2'),
        thread_id: 'th-a'
      },
      {
        ...historyRow(4, 'assistant', 'msg-2', 'Second settled again', 'msg-2'),
        thread_id: 'th-a',
        status: 'complete'
      }
    ])
    await vi.waitFor(() =>
      expect(answerShown(session)).toBe('First answerSecond settled again')
    )
    expect(prompts(session)).toEqual(['Prompt in th-a', 'Second prompt'])
    session.stop()
  })

  it('TC-18: reconciles finished replies by client_message_id / turn_id without duplicating, keeps server-only rows, and guards against newer sends', async () => {
    const warm = held()
    const recheck = held()
    const recheckWithNewer = held()
    let seq = 0
    const { session, events, afterBackgroundRead } = openSession(
      serve({
        'th-a': [warm.answer, recheck.answer, recheckWithNewer.answer]
      }),
      {
        postMessage: vi.fn(async () => {
          seq += 1
          return { thread_id: 'th-a', message_id: `msg-${seq}` }
        })
      }
    )

    await session.sendMessage(
      'Created here',
      undefined,
      undefined,
      undefined,
      undefined,
      'cm-created'
    )
    events.emit(deltaIn('th-a', 'msg-1', 'Local reply'))
    events.emit(doneIn('th-a', 'msg-1'))
    session.newChat('new_chat_button', 'blank:tab-b')
    warm.release([
      {
        id: 'u-srv-1',
        thread_id: 'th-a',
        seq: 1,
        role: 'user',
        status: 'complete',
        turn_id: 'msg-1',
        content: { text: 'Created here', client_message_id: 'cm-created' }
      },
      {
        id: 'msg-1',
        thread_id: 'th-a',
        seq: 2,
        role: 'assistant',
        status: 'complete',
        turn_id: 'msg-1',
        content: { text: 'Local reply' }
      }
    ])

    await session.loadThread('th-a', () => true, {
      keepOpenChatUntilLoaded: true
    })
    expect(prompts(session)).toEqual(['Created here'])

    recheck.release([
      {
        id: 'u-srv-1',
        thread_id: 'th-a',
        seq: 1,
        role: 'user',
        status: 'complete',
        turn_id: 'msg-1',
        content: { text: 'Created here', client_message_id: 'cm-created' }
      },
      {
        id: 'msg-1',
        thread_id: 'th-a',
        seq: 2,
        role: 'assistant',
        status: 'complete',
        turn_id: 'msg-1',
        content: { text: 'Persisted reply' }
      },
      {
        id: 'u-srv-other',
        thread_id: 'th-a',
        seq: 3,
        role: 'user',
        status: 'complete',
        turn_id: 'msg-other',
        content: { text: 'From other device' }
      },
      {
        id: 'msg-other',
        thread_id: 'th-a',
        seq: 4,
        role: 'assistant',
        status: 'complete',
        turn_id: 'msg-other',
        content: { text: 'Other device reply' }
      }
    ])
    await vi.waitFor(() =>
      expect(prompts(session)).toEqual(['Created here', 'From other device'])
    )
    expect(answerShown(session)).toBe('Persisted replyOther device reply')

    session.newChat('new_chat_button', 'blank:tab-b')
    await session.loadThread('th-a')
    await session.sendMessage('Newer local send')

    await afterBackgroundRead(() =>
      recheckWithNewer.release(rowsOf('th-a', 'Stale overwrite'))
    )

    expect(prompts(session)).toContain('Newer local send')
    expect(answerShown(session)).not.toContain('Stale overwrite')
    session.stop()
  })

  it('TC-18: keeps unpersisted local user send and settled reply if server reconcile lags behind', async () => {
    const warm = held()
    const recheck = held()
    const { session, events, afterBackgroundRead } = openSession(
      serve({ 'th-a': [warm.answer, recheck.answer] }),
      {
        postMessage: vi.fn(async () => ({
          thread_id: 'th-a',
          message_id: 'msg-1'
        }))
      }
    )

    await session.sendMessage('Local only so far')
    events.emit(deltaIn('th-a', 'msg-1', 'Already done locally'))
    events.emit(doneIn('th-a', 'msg-1'))
    session.newChat('new_chat_button', 'blank:tab-b')
    await afterBackgroundRead(() => warm.release([]))

    await session.loadThread('th-a')
    await afterBackgroundRead(() => recheck.release([]))

    expect(prompts(session)).toEqual(['Local only so far'])
    expect(answerShown(session)).toBe('Already done locally')
    expect(session.isStreaming.value).toBe(false)
    session.stop()
  })

  it('TC-18: keeps a multi-row turn streaming when an earlier assistant row is complete and a newer row is streaming', async () => {
    const { session, events } = openSession(serve())
    const conversation = useAgentConversationStore()
    await session.sendMessage('Run multi-step')
    events.emit(delta('msg-1', 'Step 1'))
    await session.loadThread('th-2')

    const returning = session.loadThread('th-1', () => true, {
      keepOpenChatUntilLoaded: true
    })
    await returning

    expect(
      conversation.reconcileKnownChat(
        'th-1',
        [
          {
            ...historyRow(1, 'user', 'srv-turn-1', 'Run multi-step', 'u-1'),
            thread_id: 'th-1'
          },
          {
            ...historyRow(2, 'assistant', 'srv-turn-1', 'Step 1', 'msg-1'),
            thread_id: 'th-1',
            status: 'complete'
          },
          {
            ...historyRow(3, 'assistant', 'srv-turn-1', '', 'row-stream-3'),
            thread_id: 'th-1',
            status: 'streaming'
          }
        ],
        true
      )
    ).toEqual({ status: 'applied', settledLiveTurns: [] })

    expect(session.isStreaming.value).toBe(true)
    events.emit(delta('msg-1', ' + Step 2'))
    expect(answerShown(session)).toBe('Step 1 + Step 2')
    session.stop()
  })

  it('TC-19: loads as today after a reconnect gap on a live turn or when workflow restore failed', async () => {
    const reloadAfterReconnect = held()
    const reloadAfterRestoreFail = held()
    const restored = vi
      .fn<() => Promise<boolean>>()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true)
    const events = fakeEvents()
    const getMessages = serve({
      'th-a': [reloadAfterReconnect.answer],
      'th-c': [ok(rowsOf('th-c')), reloadAfterRestoreFail.answer]
    })
    const session = useAgentSession({
      rest: fakeRest({
        getMessages,
        postMessage: vi.fn(async () => ({
          thread_id: 'th-a',
          message_id: 'msg-a',
          workflow_id: 'wf-a'
        }))
      }),
      events: events.source,
      workflow: { current: () => undefined, adopted: vi.fn(), restored }
    })
    session.start({ restore: false })
    events.status(true)

    await session.sendMessage('hi')
    session.newChat('new_chat_button', 'blank:tab-b')
    events.status(false)
    events.status(true)

    const backAfterReconnect = session.loadThread('th-a', () => true, {
      keepOpenChatUntilLoaded: true
    })
    expect(session.isTranscriptReady.value).toBe(false)
    reloadAfterReconnect.release(rowsOf('th-a', 'Recovered from server'))
    expect(await backAfterReconnect).toBe(true)
    expect(answerShown(session)).toBe('Recovered from server')

    expect(await session.loadThread('th-c')).toBe(false)
    const retryC = session.loadThread('th-c')
    expect(session.isTranscriptReady.value).toBe(false)
    reloadAfterRestoreFail.release(rowsOf('th-c', 'Restored on retry'))
    expect(await retryC).toBe(true)
    expect(answerShown(session)).toBe('Restored on retry')
    session.stop()
  })

  it('TC-20: keeps what is drawn on a failed reconcile without error and retries reconcile on next return', async () => {
    const recheckOk = held()
    const { session, events, getMessages, afterBackgroundRead } = openSession(
      serve({ 'th-a': [failing(), failing(), failing(), recheckOk.answer] }),
      {
        postMessage: vi.fn(async () => ({
          thread_id: 'th-a',
          message_id: 'msg-a'
        }))
      }
    )

    await session.sendMessage('Created here')
    events.emit(deltaIn('th-a', 'msg-a', 'Kept answer'))
    events.emit(doneIn('th-a', 'msg-a'))
    await afterBackgroundRead(() =>
      session.newChat('new_chat_button', 'blank:tab-b')
    )

    await afterBackgroundRead(() => session.loadThread('th-a'))

    expect(prompts(session)).toEqual(['Created here'])
    expect(answerShown(session)).toBe('Kept answer')
    expect(session.notices.value).toEqual([])
    expect(fetchesExcludingPolls(getMessages, 'th-a')).toBe(2)

    session.newChat('new_chat_button', 'blank:tab-b')
    const secondReturn = session.loadThread('th-a')
    expect(session.isTranscriptReady.value).toBe(true)
    expect(prompts(session)).toEqual(['Created here'])
    await secondReturn
    recheckOk.release([
      {
        ...historyRow(1, 'user', 'msg-a', 'Created here', 'u-msg-a'),
        thread_id: 'th-a'
      },
      {
        ...historyRow(
          2,
          'assistant',
          'msg-a',
          'Fresh on second return',
          'msg-a'
        ),
        thread_id: 'th-a'
      }
    ])
    await vi.waitFor(() =>
      expect(answerShown(session)).toBe('Fresh on second return')
    )
    session.stop()
  })

  it('TC-21: keeps an unaccepted pending first message on its blank new-chat screen without marking a thread known', async () => {
    const post = heldPost()
    const { session } = openSession(serve(), {
      postMessage: vi.fn(() => post.response)
    })
    const conversation = useAgentConversationStore()
    const blankA = conversation.activeBlankChatId

    const sending = session.sendMessage('Still pending first')
    expect(session.threadId.value).toBeNull()
    expect(
      conversation.hasPendingSendForOrigin({
        kind: 'blank',
        blankChatId: blankA
      })
    ).toBe(true)

    session.newChat('new_chat_button', 'blank:tab-b')
    expect(session.openBlankChat(blankA)).toBe(true)
    expect(prompts(session)).toEqual(['Still pending first'])

    post.reject(new TypeError('Failed to fetch'))
    expect(await sending).toBe(false)
    expect(session.threadId.value).toBeNull()
    expect(conversation.isKnownChat('th-1')).toBe(false)
    session.stop()
  })

  it('keeps a locally settled turn settled when a lagging recheck returns it as streaming (no zombie snapshot)', async () => {
    const warm = held()
    const recheck = held()
    const { session, events, afterBackgroundRead } = openSession(
      serve({ 'th-1': [warm.answer, recheck.answer] })
    )
    const conversation = useAgentConversationStore()

    await session.sendMessage('hi')
    events.emit(delta('msg-1', 'Finished locally'))
    events.emit(done('msg-1'))
    expect(session.isStreaming.value).toBe(false)

    await session.loadThread('th-2')
    const returning = session.loadThread('th-1')
    expect(session.isStreaming.value).toBe(false)
    expect(answerShown(session)).toBe('Finished locally')
    await returning

    await afterBackgroundRead(() => {
      recheck.release([
        { ...historyRow(1, 'user', 'msg-1', 'hi', 'u-1'), thread_id: 'th-1' },
        {
          ...historyRow(2, 'assistant', 'msg-1', '', 'msg-1'),
          thread_id: 'th-1',
          status: 'streaming'
        }
      ])
      warm.release([])
    }, 2)

    expect(session.isStreaming.value).toBe(false)
    expect(conversation.activeTurnId).toBeNull()
    expect(answerShown(session)).toBe('Finished locally')
    session.stop()
  })

  it('preserves kept blob attachment preview URLs across navigation and revokes them on stop', async () => {
    const revokeSpy = vi
      .spyOn(URL, 'revokeObjectURL')
      .mockImplementation(() => {})
    const warm = held()
    const recheck = held()
    const { session, events, afterBackgroundRead } = openSession(
      serve({ 'th-1': [warm.answer, recheck.answer] })
    )

    await session.sendMessage('see image', [
      {
        name: 'photo.png',
        ref: 'photo-ref.png',
        previewUrl: 'blob:http://localhost/preview-1'
      }
    ])
    events.emit(delta('msg-1', 'Got it'))
    events.emit(done('msg-1'))

    await session.loadThread('th-2')
    expect(revokeSpy).not.toHaveBeenCalledWith(
      'blob:http://localhost/preview-1'
    )

    await session.loadThread('th-1')
    await afterBackgroundRead(() => {
      warm.release([])
      recheck.release([])
    }, 2)

    expect(revokeSpy).not.toHaveBeenCalledWith(
      'blob:http://localhost/preview-1'
    )
    const user = session.entries.value.find((e) => e.role === 'user')
    expect(user?.role === 'user' ? user.attachments?.[0]?.previewUrl : '').toBe(
      'blob:http://localhost/preview-1'
    )

    await session.loadThread('th-2')
    session.stop()
    expect(revokeSpy).toHaveBeenCalledWith('blob:http://localhost/preview-1')
    revokeSpy.mockRestore()
  })

  it('never merges two identical prompts, attachment-only prompts, or skill-prefixed prompts when ambiguous', async () => {
    const warm = held()
    const recheck = held()
    let seq = 0
    const { session, events, afterBackgroundRead } = openSession(
      serve({ 'th-1': [warm.answer, recheck.answer] }),
      {
        postMessage: vi.fn(async () => {
          seq += 1
          return { thread_id: 'th-1', message_id: `msg-${seq}` }
        })
      }
    )

    await session.sendMessage(
      'hi',
      undefined,
      undefined,
      undefined,
      undefined,
      'cm-1'
    )
    events.emit(delta('msg-1', 'Reply 1'))
    events.emit(done('msg-1'))

    await session.sendMessage(
      'hi',
      undefined,
      undefined,
      undefined,
      undefined,
      'cm-2'
    )
    events.emit(delta('msg-2', 'Reply 2'))
    events.emit(done('msg-2'))

    await session.loadThread('th-2')
    await afterBackgroundRead(() => warm.release([]))
    await session.loadThread('th-1')
    expect(prompts(session)).toEqual(['hi', 'hi'])

    recheck.release([
      {
        ...historyRow(1, 'user', 'srv-1', 'hi', 'u-1'),
        thread_id: 'th-1',
        content: { text: 'hi', client_message_id: 'cm-1' }
      },
      {
        ...historyRow(2, 'assistant', 'srv-1', 'Server 1', 'msg-1'),
        thread_id: 'th-1'
      }
    ])
    await vi.waitFor(() => expect(answerShown(session)).toBe('Server 1Reply 2'))
    expect(prompts(session)).toEqual(['hi', 'hi'])
    session.stop()
    useAgentConversationStore().reset()

    const ambigWarm = held()
    const ambigRecheck = held()
    const ambig = openSession(
      serve({ 'th-1': [ambigWarm.answer, ambigRecheck.answer] })
    )
    await ambig.session.sendMessage('', [{ name: 'img.png', ref: 'ref.png' }])
    ambig.events.emit(delta('msg-1', 'Attachment reply'))
    ambig.events.emit(done('msg-1'))
    await ambig.session.loadThread('th-2')
    await ambig.afterBackgroundRead(() => ambigWarm.release([]))
    await ambig.session.loadThread('th-1')
    await ambig.afterBackgroundRead(() =>
      ambigRecheck.release([
        {
          ...historyRow(1, 'user', 'srv-other', '', 'u-unkeyed'),
          thread_id: 'th-1',
          content: { text: '', attachments: ['ref.png'] }
        },
        {
          ...historyRow(2, 'assistant', 'srv-other', '', 'msg-other'),
          thread_id: 'th-1',
          status: 'streaming'
        }
      ])
    )
    expect(useAgentConversationStore().isKnownChat('th-1')).toBe(false)
    expect(answerShown(ambig.session)).toBe('Attachment reply')
    ambig.session.stop()
    useAgentConversationStore().reset()

    const skillWarm = held()
    const skillRecheck = held()
    const skillSession = openSession(
      serve({ 'th-1': [skillWarm.answer, skillRecheck.answer] })
    )
    const serializedSkillPrompt = `${serializeSkillReference({ name: 'my-skill', description: 'Run skill' })} run`
    await skillSession.session.sendMessage(serializedSkillPrompt)
    skillSession.events.emit(delta('msg-1', 'Skill reply'))
    skillSession.events.emit(done('msg-1'))
    await skillSession.session.loadThread('th-2')
    await skillSession.afterBackgroundRead(() => skillWarm.release([]))
    await skillSession.session.loadThread('th-1')
    await skillSession.afterBackgroundRead(() =>
      skillRecheck.release([
        {
          ...historyRow(
            1,
            'user',
            'srv-skill',
            serializedSkillPrompt,
            'u-skill'
          ),
          thread_id: 'th-1'
        }
      ])
    )
    expect(useAgentConversationStore().isKnownChat('th-1')).toBe(false)
    expect(prompts(skillSession.session)).toEqual([' run'])
    expect(answerShown(skillSession.session)).toBe('Skill reply')
    skillSession.session.stop()
  })

  it('TC-14: never shows a known chat when async workflow restore fails and falls back to server if cache drops during restore', async () => {
    let resolveFailRestore!: (ready: boolean) => void
    let resolveReconnectRestore!: (ready: boolean) => void
    const restored = vi
      .fn<() => Promise<boolean> | boolean>()
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(true)
      .mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            resolveFailRestore = resolve
          })
      )
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(true)
      .mockResolvedValueOnce(false)
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(true)
      .mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            resolveReconnectRestore = resolve
          })
      )
    const fallbackFetch = held()
    const getMessages = serve({
      'th-a': [
        ok(rowsOf('th-a')),
        ok(rowsOf('th-a')),
        ok(rowsOf('th-a')),
        fallbackFetch.answer
      ],
      'th-b': [ok(rowsOf('th-b')), ok(rowsOf('th-b')), ok(rowsOf('th-b'))]
    })
    const events = fakeEvents()
    const onThreadActivated = vi.fn()
    const session = useAgentSession({
      rest: fakeRest({ getMessages }),
      events: events.source,
      onThreadActivated,
      workflow: { current: () => undefined, adopted: vi.fn(), restored }
    })
    session.start({ restore: false })
    events.status(true)

    await session.loadThread('th-a')
    await session.loadThread('th-b')
    onThreadActivated.mockClear()

    const keepOpenReturn = session.loadThread('th-a', () => true, {
      keepOpenChatUntilLoaded: true
    })
    expect(session.isTranscriptReady.value).toBe(false)
    expect(prompts(session)).toEqual(['Prompt in th-b'])

    resolveFailRestore(false)
    expect(await keepOpenReturn).toBe(false)
    expect(session.isTranscriptReady.value).toBe(false)
    expect(session.threadId.value).toBeNull()
    expect(prompts(session)).toEqual([])
    expect(onThreadActivated).not.toHaveBeenCalledWith('th-a')
    expect(useAgentConversationStore().isKnownChat('th-a')).toBe(false)

    await session.loadThread('th-a')
    await session.loadThread('th-b')
    const historyReturn = session.loadThread('th-a')
    expect(session.isTranscriptReady.value).toBe(false)
    expect(await historyReturn).toBe(false)
    expect(session.isTranscriptReady.value).toBe(false)
    expect(session.threadId.value).toBeNull()
    expect(prompts(session)).toEqual([])
    expect(useAgentConversationStore().isKnownChat('th-a')).toBe(false)

    await session.loadThread('th-a')
    await session.loadThread('th-b')
    const restoredCountBefore = restored.mock.calls.length
    const historyDuringReconnect = session.loadThread('th-a')
    events.status(false)
    events.status(true)
    expect(useAgentConversationStore().isKnownChat('th-a')).toBe(false)

    resolveReconnectRestore(true)
    await vi.waitFor(() =>
      expect(fetchesExcludingPolls(getMessages, 'th-a')).toBe(4)
    )
    fallbackFetch.release(rowsOf('th-a', 'Fetched after reconnect'))
    expect(await historyDuringReconnect).toBe(true)
    expect(session.isTranscriptReady.value).toBe(true)
    expect(answerShown(session)).toBe('Fetched after reconnect')
    expect(restored).toHaveBeenCalledTimes(restoredCountBefore + 1)
    session.stop()
  })

  it('TC-14: clears the open thread when known-chat workflow restore throws or rejects so a follow-up send never targets the failed thread, without clobbering a newer switch', async () => {
    let rejectStaleRestore!: (error: Error) => void
    const restored = vi
      .fn<() => Promise<boolean> | boolean>()
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(true)
      .mockImplementationOnce(() => {
        throw new Error('sync restore boom')
      })
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(true)
      .mockRejectedValueOnce(new Error('async restore boom'))
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(true)
      .mockImplementationOnce(
        () =>
          new Promise<boolean>((_resolve, reject) => {
            rejectStaleRestore = reject
          })
      )
      .mockReturnValueOnce(true)
    const postMessage = vi.fn(async () => ({
      thread_id: 'th-fresh',
      message_id: 'msg-fresh'
    }))
    const getMessages = serve({
      'th-a': [ok(rowsOf('th-a')), ok(rowsOf('th-a')), ok(rowsOf('th-a'))],
      'th-b': [ok(rowsOf('th-b')), ok(rowsOf('th-b')), ok(rowsOf('th-b'))],
      'th-c': [ok(rowsOf('th-c'))]
    })
    const events = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ getMessages, postMessage }),
      events: events.source,
      workflow: { current: () => undefined, adopted: vi.fn(), restored }
    })
    session.start({ restore: false })
    events.status(true)

    await session.loadThread('th-a')
    await session.loadThread('th-b')
    expect(await session.loadThread('th-a')).toBe(false)
    expect(session.threadId.value).toBeNull()
    expect(prompts(session)).toEqual([])
    expect(session.isTranscriptReady.value).toBe(false)
    expect(useAgentConversationStore().isKnownChat('th-a')).toBe(false)

    await session.sendMessage('After failed restore')
    expect(postMessage).toHaveBeenCalledWith('new', expect.any(Object))

    await session.loadThread('th-a')
    await session.loadThread('th-b')
    expect(
      await session.loadThread('th-a', () => true, {
        keepOpenChatUntilLoaded: true
      })
    ).toBe(false)
    expect(session.threadId.value).toBeNull()
    expect(prompts(session)).toEqual([])
    expect(useAgentConversationStore().isKnownChat('th-a')).toBe(false)

    await session.loadThread('th-a')
    await session.loadThread('th-b')
    const superseded = session.loadThread('th-a')
    await session.loadThread('th-c')
    rejectStaleRestore(new Error('late failure'))
    expect(await superseded).toBe(false)
    expect(session.threadId.value).toBe('th-c')
    expect(prompts(session)).toEqual(['Prompt in th-c'])
    expect(session.isTranscriptReady.value).toBe(true)
    session.stop()
  })

  it('keeps answered asks retired across leave/return and refuses unowned streaming even on a known chat', async () => {
    const recheck = held()
    const { session, events, afterBackgroundRead } = openSession(
      serve({
        'th-1': [ok(rowsOf('th-1')), ok(rowsOf('th-1')), recheck.answer]
      }),
      {
        postMessage: vi.fn(async () => ({
          thread_id: 'th-1',
          message_id: 'msg-2'
        }))
      }
    )
    const conversation = useAgentConversationStore()

    await session.loadThread('th-1')
    await session.sendMessage('ask me')
    events.emit(
      wire({
        type: 'agent_ask',
        data: {
          thread_id: 'th-1',
          message_id: 'msg-2',
          ask_id: 'ask-1',
          kind: 'ask_user',
          prompt: 'Pick one',
          options: [{ id: 'a', label: 'A' }],
          min_selections: 1,
          max_selections: 1,
          allow_other: false
        }
      })
    )
    conversation.retireAsk(
      'ask-1',
      { status: 'answered', selected: ['a'] },
      'th-1'
    )
    events.emit(done('msg-2'))

    await session.loadThread('th-2')
    await session.loadThread('th-1')
    const assistant = session.entries.value.find(
      (e) => e.role === 'assistant' && e.id === 'msg-2'
    )
    expect(
      assistant?.role === 'assistant'
        ? assistant.parts.some(
            (p) => p.type === 'askUser' && p.resolution?.status === 'answered'
          )
        : false
    ).toBe(true)

    await afterBackgroundRead(() =>
      recheck.release([
        ...rowsOf('th-1'),
        {
          ...historyRow(3, 'user', 'msg-other', 'Other device', 'u-other'),
          thread_id: 'th-1'
        },
        {
          ...historyRow(4, 'assistant', 'msg-other', '', 'msg-other'),
          thread_id: 'th-1',
          status: 'streaming'
        }
      ])
    )
    expect(conversation.isKnownChat('th-1')).toBe(false)
    session.stop()
  })

  it('gates recheck on read.isOutdated and keeps the cache intact when a live turn settles after revisiting', async () => {
    const recheck = held()
    const retryAfterRemote = held()
    const { session, events, getMessages, afterBackgroundRead } = openSession(
      serve({
        'th-1': [ok(rowsOf('th-1')), recheck.answer, retryAfterRemote.answer]
      })
    )

    await session.loadThread('th-1')
    await session.loadThread('th-2')

    const returning = session.loadThread('th-1')
    await returning
    events.emit(deltaIn('th-1', 'msg-outdated', 'ws frame marks read outdated'))
    await afterBackgroundRead(() =>
      recheck.release(rowsOf('th-1', 'Stale recheck'))
    )
    expect(answerShown(session)).toBe('Answer in th-1')
    expect(fetchesExcludingPolls(getMessages, 'th-1')).toBe(3)
    await afterBackgroundRead(() =>
      retryAfterRemote.release(rowsOf('th-1', 'Fresh after remote frame'))
    )
    expect(answerShown(session)).toBe('Fresh after remote frame')
    session.stop()
    useAgentConversationStore().reset()

    const deferredRecheck = held()
    const live = openSession(serve({ 'th-1': [deferredRecheck.answer] }), {
      postMessage: vi.fn(async () => ({
        thread_id: 'th-1',
        message_id: 'msg-1',
        workflow_id: 'wf-1'
      }))
    })
    const conversation = useAgentConversationStore()
    await live.session.sendMessage('run')
    live.events.emit(deltaIn('th-1', 'msg-1', 'partial'))
    await live.session.loadThread('th-2')
    const returningLive = live.session.loadThread('th-1', () => true, {
      keepOpenChatUntilLoaded: true
    })
    await returningLive
    expect(fetchesExcludingPolls(live.getMessages, 'th-1')).toBe(0)

    live.events.emit(deltaIn('th-1', 'msg-1', ' done'))
    live.events.emit(doneIn('th-1', 'msg-1'))
    expect(live.session.isStreaming.value).toBe(false)
    expect(fetchesExcludingPolls(live.getMessages, 'th-1')).toBe(1)
    expect(conversation.isKnownChat('th-1')).toBe(true)

    deferredRecheck.release([
      { ...historyRow(1, 'user', 'msg-1', 'run', 'u-1'), thread_id: 'th-1' },
      {
        ...historyRow(2, 'assistant', 'msg-1', 'Settled from server', 'msg-1'),
        thread_id: 'th-1',
        status: 'complete'
      }
    ])
    await vi.waitFor(() =>
      expect(answerShown(live.session)).toBe('Settled from server')
    )
    expect(conversation.isKnownChat('th-1')).toBe(true)

    await live.session.loadThread('th-2')
    const secondReturn = live.session.loadThread('th-1', () => true, {
      keepOpenChatUntilLoaded: true
    })
    expect(live.session.isTranscriptReady.value).toBe(true)
    expect(answerShown(live.session)).toBe('Settled from server')
    await secondReturn
    live.session.stop()
  })

  it('falls back cleanly on multi-row turn exposing only newer streaming row without duplicate rows', async () => {
    const { session, events } = openSession(serve())
    const conversation = useAgentConversationStore()
    await session.sendMessage('Run multi')
    events.emit(delta('msg-1', 'Working'))
    await session.loadThread('th-2')

    await session.loadThread('th-1', () => true, {
      keepOpenChatUntilLoaded: true
    })
    expect(
      conversation.reconcileKnownChat(
        'th-1',
        [
          {
            ...historyRow(1, 'user', 'srv-turn', 'Run multi', 'u-srv'),
            thread_id: 'th-1'
          },
          {
            ...historyRow(2, 'assistant', 'srv-turn', '', 'row-stream-only'),
            thread_id: 'th-1',
            status: 'streaming'
          }
        ],
        true
      )
    ).toEqual({ status: 'ambiguous' })

    expect(prompts(session)).toEqual(['Run multi'])
    expect(session.isStreaming.value).toBe(true)
    expect(answerShown(session)).toBe('Working')
    session.stop()
  })

  it('TC-12: enforces the 12-chat capacity across both hydrated and locally created chats', async () => {
    let created = 0
    const { session, events, getMessages } = openSession(serve(), {
      postMessage: vi.fn(async () => {
        created += 1
        return { thread_id: `th-c-${created}`, message_id: `msg-c-${created}` }
      })
    })
    const conversation = useAgentConversationStore()

    for (let i = 1; i <= 10; i += 1) await session.loadThread(`th-h-${i}`)
    for (let i = 1; i <= 3; i += 1) {
      session.newChat('new_chat_button', `blank:t-${i}`)
      await session.sendMessage(`Prompt ${i}`)
      events.emit(doneIn(`th-c-${i}`, `msg-c-${i}`))
    }

    expect(conversation.isKnownChat('th-h-1')).toBe(false)
    expect(conversation.isKnownChat('th-h-2')).toBe(true)
    expect(conversation.isKnownChat('th-c-3')).toBe(true)
    expect(fetchesExcludingPolls(getMessages, 'th-h-1')).toBe(1)

    await session.loadThread('th-h-1')
    expect(fetchesExcludingPolls(getMessages, 'th-h-1')).toBe(2)

    session.stop()
  })

  it('does not clear a newer load readiness or cache when a superseded workflow restore fails or rejects for the same thread', async () => {
    let resolveStaleServerRestore!: (ready: boolean) => void
    let resolveStaleKnownRestore!: (ready: boolean) => void
    let rejectStaleKnownRestore!: (error: Error) => void
    const restored = vi
      .fn<() => Promise<boolean> | boolean>()
      .mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            resolveStaleServerRestore = resolve
          })
      )
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(true)
      .mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            resolveStaleKnownRestore = resolve
          })
      )
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(true)
      .mockImplementationOnce(
        () =>
          new Promise<boolean>((_resolve, reject) => {
            rejectStaleKnownRestore = reject
          })
      )
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(true)
    const { session } = openSession(
      serve(),
      {},
      {
        workflow: { current: () => undefined, adopted: vi.fn(), restored }
      }
    )
    const conversation = useAgentConversationStore()

    const staleServer = session.loadThread('th-a')
    await vi.waitFor(() =>
      expect(resolveStaleServerRestore).toBeTypeOf('function')
    )
    await session.loadThread('th-b')
    expect(await session.loadThread('th-a')).toBe(true)

    resolveStaleServerRestore(false)
    expect(await staleServer).toBe(false)
    expect(session.threadId.value).toBe('th-a')
    expect(session.isTranscriptReady.value).toBe(true)
    expect(conversation.isKnownChat('th-a')).toBe(true)
    expect(prompts(session)).toEqual(['Prompt in th-a'])

    await session.loadThread('th-b')
    const staleKnown = session.loadThread('th-a')
    await session.loadThread('th-b')
    expect(await session.loadThread('th-a')).toBe(true)

    resolveStaleKnownRestore(false)
    expect(await staleKnown).toBe(false)
    expect(session.threadId.value).toBe('th-a')
    expect(session.isTranscriptReady.value).toBe(true)
    expect(conversation.isKnownChat('th-a')).toBe(true)

    await session.loadThread('th-b')
    const staleReject = session.loadThread('th-a')
    await session.loadThread('th-b')
    expect(await session.loadThread('th-a')).toBe(true)

    rejectStaleKnownRestore(new Error('stale boom'))
    expect(await staleReject).toBe(false)
    expect(session.threadId.value).toBe('th-a')
    expect(session.isTranscriptReady.value).toBe(true)
    expect(conversation.isKnownChat('th-a')).toBe(true)

    session.stop()
  })

  it('rechecks the displayed chat after discarding an outdated read for remote completion without overwriting a local prompt', async () => {
    const firstRecheck = held()
    const freshRecheck = held()
    const { session, events, getMessages, afterBackgroundRead } =
      await sessionThatLeftAForB({
        'th-a': [ok(rowsOf('th-a')), firstRecheck.answer, freshRecheck.answer]
      })

    await session.loadThread('th-a')
    events.emit(doneIn('th-a', 'msg-remote'))

    await afterBackgroundRead(() =>
      firstRecheck.release(rowsOf('th-a', 'Discarded response'))
    )
    expect(answerShown(session)).toBe('Answer in th-a')
    expect(fetchesExcludingPolls(getMessages, 'th-a')).toBe(3)

    await afterBackgroundRead(() =>
      freshRecheck.release(rowsOf('th-a', 'Completed on another device'))
    )
    expect(answerShown(session)).toBe('Completed on another device')
    session.stop()
    useAgentConversationStore().reset()

    const guardedRecheck = held()
    const post = heldPost()
    const guarded = await sessionThatLeftAForB(
      { 'th-a': [ok(rowsOf('th-a')), guardedRecheck.answer] },
      { postMessage: vi.fn(() => post.response) }
    )
    await guarded.session.loadThread('th-a')
    const sending = guarded.session.sendMessage('Local failed prompt')
    post.reject(new TypeError('Failed to fetch'))
    expect(await sending).toBe(false)
    guarded.events.emit(doneIn('th-a', 'msg-remote'))

    await guarded.afterBackgroundRead(() =>
      guardedRecheck.release(rowsOf('th-a', 'Remote overwrite'))
    )
    expect(fetchesExcludingPolls(guarded.getMessages, 'th-a')).toBe(2)
    expect(prompts(guarded.session)).toEqual([
      'Prompt in th-a',
      'Local failed prompt'
    ])
    expect(answerShown(guarded.session)).toBe('Answer in th-a')
    guarded.session.stop()
  })

  it('rejects superseded rechecks before writing or evicting newer cached history while keeping the newest read eligible off screen', async () => {
    const firstRecheck = held()
    const secondRecheck = held()
    const thirdRecheck = held()
    const { session, afterBackgroundRead } = await sessionThatLeftAForB({
      'th-a': [
        ok(rowsOf('th-a', 'Initial')),
        firstRecheck.answer,
        secondRecheck.answer,
        thirdRecheck.answer
      ]
    })
    const conversation = useAgentConversationStore()

    await session.loadThread('th-a')
    await session.loadThread('th-b')
    await session.loadThread('th-a')

    await afterBackgroundRead(() =>
      secondRecheck.release(rowsOf('th-a', 'Newer answer'))
    )
    expect(answerShown(session)).toBe('Newer answer')

    await afterBackgroundRead(() =>
      firstRecheck.release(rowsOf('th-a', 'Stale older answer'))
    )
    await session.loadThread('th-b')
    const back = session.loadThread('th-a')
    expect(answerShown(session)).toBe('Newer answer')
    await back
    expect(conversation.isKnownChat('th-a')).toBe(true)

    const lateFailFirst = held()
    const lateFailSecond = held()
    const rejectionCase = await sessionThatLeftAForB({
      'th-a': [
        ok(rowsOf('th-a', 'Initial')),
        lateFailFirst.answer,
        lateFailSecond.answer
      ]
    })
    await rejectionCase.session.loadThread('th-a')
    await rejectionCase.session.loadThread('th-b')
    await rejectionCase.session.loadThread('th-a')
    await rejectionCase.afterBackgroundRead(() =>
      lateFailSecond.release(rowsOf('th-a', 'Fresh answer'))
    )
    await rejectionCase.afterBackgroundRead(() =>
      lateFailFirst.fail(new Error('network'))
    )
    expect(useAgentConversationStore().isKnownChat('th-a')).toBe(true)

    session.stop()
    rejectionCase.session.stop()
  })

  it('treats a current recheck 404 as a missing chat even for a locally created entry while keeping transient errors quiet', async () => {
    const warm = held()
    const recheck404 = held()
    const onThreadActivated = vi.fn()
    const postMessage = vi
      .fn<AgentRestClient['postMessage']>()
      .mockResolvedValueOnce({ thread_id: 'th-gone', message_id: 'msg-1' })
      .mockResolvedValueOnce({ thread_id: 'th-fresh', message_id: 'msg-2' })
    const { session, events, afterBackgroundRead } = openSession(
      serve({ 'th-gone': [warm.answer, recheck404.answer] }),
      { postMessage },
      { onThreadActivated }
    )
    const conversation = useAgentConversationStore()

    await session.sendMessage('Created before remote delete')
    events.emit(deltaIn('th-gone', 'msg-1', 'Local answer'))
    events.emit(doneIn('th-gone', 'msg-1'))
    session.newChat('new_chat_button', 'blank:tab-b')

    await session.loadThread('th-gone')
    expect(session.threadId.value).toBe('th-gone')
    expect(localStorage.getItem(StorageKeys.agentThread('personal'))).toBe(
      'th-gone'
    )

    await afterBackgroundRead(() =>
      recheck404.fail(new AgentApiError('not found', 404, null))
    )

    expect(conversation.isKnownChat('th-gone')).toBe(false)
    expect(session.threadId.value).toBeNull()
    expect(session.isTranscriptReady.value).toBe(false)
    expect(prompts(session)).toEqual([])
    expect(localStorage.getItem(StorageKeys.agentThread('personal'))).toBeNull()
    expect(onThreadActivated).toHaveBeenLastCalledWith(null)
    expect(session.notices.value).toEqual([])

    await session.sendMessage('After 404')
    expect(postMessage).toHaveBeenLastCalledWith('new', expect.any(Object))
    warm.release([])
    session.stop()
  })

  it('restores the workflow from the installed transcript when a cache miss or cache update changes workflow_id during restore', async () => {
    let resolveFirstRestore!: (ready: boolean) => void
    const restored = vi
      .fn<(workflowId: string | undefined) => Promise<boolean> | boolean>()
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(true)
      .mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            resolveFirstRestore = resolve
          })
      )
      .mockReturnValueOnce(true)
    const rowsWithWorkflow = (
      threadId: string,
      workflowId: string,
      answer: string
    ): Rows => [
      {
        ...historyRow(1, 'user', `${threadId}-turn`, `Prompt in ${threadId}`),
        thread_id: threadId,
        workflow_id: workflowId
      },
      {
        ...historyRow(2, 'assistant', `${threadId}-turn`, answer),
        thread_id: threadId,
        workflow_id: workflowId
      }
    ]
    const fallbackReload = held()
    const { session, events } = openSession(
      serve({
        'th-a': [
          ok(rowsWithWorkflow('th-a', 'wf-old', 'Old reply')),
          fallbackReload.answer
        ],
        'th-b': [ok(rowsWithWorkflow('th-b', 'wf-b', 'B reply'))]
      }),
      {},
      { workflow: { current: () => undefined, adopted: vi.fn(), restored } }
    )

    await session.loadThread('th-a')
    await session.loadThread('th-b')

    const reopening = session.loadThread('th-a')
    events.emit(deltaIn('th-a', 'msg-other', 'invalidates cache'))
    resolveFirstRestore(true)
    fallbackReload.release(rowsWithWorkflow('th-a', 'wf-new', 'New reply'))
    expect(await reopening).toBe(true)

    expect(restored).toHaveBeenLastCalledWith('wf-new', expect.any(Function))
    expect(restored).toHaveBeenCalledTimes(4)
    expect(answerShown(session)).toBe('New reply')
    session.stop()
    useAgentConversationStore().reset()

    let resolveCachedUpdateRestore!: (ready: boolean) => void
    const restoredOnUpdate = vi
      .fn<(workflowId: string | undefined) => Promise<boolean> | boolean>()
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(true)
      .mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            resolveCachedUpdateRestore = resolve
          })
      )
      .mockReturnValueOnce(true)
    const offscreenRecheck = held()
    const updated = openSession(
      serve({
        'th-a': [
          ok(rowsWithWorkflow('th-a', 'wf-old', 'Old reply')),
          offscreenRecheck.answer,
          ok(rowsWithWorkflow('th-a', 'wf-new', 'Updated reply'))
        ],
        'th-b': [ok(rowsWithWorkflow('th-b', 'wf-b', 'B reply'))]
      }),
      {},
      {
        workflow: {
          current: () => undefined,
          adopted: vi.fn(),
          restored: restoredOnUpdate
        }
      }
    )

    await updated.session.loadThread('th-a')
    await updated.session.loadThread('th-b')
    await updated.session.loadThread('th-a')
    await updated.session.loadThread('th-b')

    const reopeningAfterUpdate = updated.session.loadThread('th-a')
    await updated.afterBackgroundRead(() =>
      offscreenRecheck.release(
        rowsWithWorkflow('th-a', 'wf-new', 'Updated reply')
      )
    )
    resolveCachedUpdateRestore(true)
    expect(await reopeningAfterUpdate).toBe(true)

    expect(restoredOnUpdate).toHaveBeenLastCalledWith(
      'wf-new',
      expect.any(Function)
    )
    expect(answerShown(updated.session)).toBe('Updated reply')
    updated.session.stop()
  })

  it('warms an off-screen chat from recovery transcript without an extra GET when recovery settles its turn', async () => {
    const recoveredRows: Rows = [
      { ...historyRow(1, 'user', 'msg-1', 'hello', 'u-1'), thread_id: 'th-1' },
      {
        ...historyRow(2, 'assistant', 'msg-1', 'Recovered reply', 'msg-1'),
        thread_id: 'th-1',
        status: 'complete'
      }
    ]
    const recheck = held()
    let pollCount = 0
    const getMessages = vi.fn(
      async (
        threadId: string,
        options?: { signal?: AbortSignal }
      ): Promise<Rows> => {
        if (options?.signal) {
          pollCount += 1
          return recoveredRows
        }
        if (threadId === 'th-1') return recheck.answer()
        return rowsOf(threadId)
      }
    )
    const { session, events } = openSession(getMessages)

    await session.sendMessage('hello')
    await session.loadThread('th-2')
    expect(fetchesExcludingPolls(getMessages, 'th-1')).toBe(0)

    events.status(true)
    await vi.waitFor(() => expect(pollCount).toBe(1))
    await vi.waitFor(() =>
      expect(
        useAgentConversationStore().isKnownChatSettledFromServer('th-1')
      ).toBe(true)
    )
    expect(fetchesExcludingPolls(getMessages, 'th-1')).toBe(0)

    const returning = session.loadThread('th-1')
    expect(session.isTranscriptReady.value).toBe(true)
    expect(answerShown(session)).toBe('Recovered reply')
    await returning
    session.stop()
  })

  it('clears isHydrating when a superseded known-chat workflow restore is still pending and keeps isHydrating false on a synchronous known-chat hit', async () => {
    let resolveStaleRestore!: (ready: boolean) => void
    const restored = vi
      .fn<() => Promise<boolean> | boolean>()
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(true)
      .mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            resolveStaleRestore = resolve
          })
      )
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(true)
    const { session } = openSession(
      serve({
        'th-a': [
          ok(rowsOf('th-a', 'A answer')),
          ok(rowsOf('th-a', 'A answer')),
          ok(rowsOf('th-a', 'A answer'))
        ],
        'th-b': [
          ok(rowsOf('th-b', 'B answer')),
          ok(rowsOf('th-b', 'B answer')),
          ok(rowsOf('th-b', 'B answer'))
        ]
      }),
      {},
      {
        workflow: { current: () => undefined, adopted: vi.fn(), restored }
      }
    )

    await session.loadThread('th-a')
    await session.loadThread('th-b')

    const syncReturn = session.loadThread('th-a')
    expect(session.isTranscriptReady.value).toBe(true)
    expect(session.isHydrating.value).toBe(false)
    expect(await syncReturn).toBe(true)

    await session.loadThread('th-b')
    const staleKnown = session.loadThread('th-a')
    expect(session.isHydrating.value).toBe(true)

    await session.loadThread('th-b')
    const freshKnown = session.loadThread('th-a')
    expect(session.isTranscriptReady.value).toBe(true)
    expect(session.isHydrating.value).toBe(false)
    expect(await freshKnown).toBe(true)
    expect(session.isHydrating.value).toBe(false)

    resolveStaleRestore(true)
    expect(await staleKnown).toBe(false)
    expect(session.isHydrating.value).toBe(false)
    session.stop()
  })

  it('clears the selected thread back to the prior blank chat when a cold tab-follow workflow restore fails or throws without clobbering a newer load', async () => {
    let resolveSupersededRestore!: (ready: boolean) => void
    const restored = vi
      .fn<() => Promise<boolean> | boolean>()
      .mockResolvedValueOnce(false)
      .mockRejectedValueOnce(new Error('cold restore boom'))
      .mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            resolveSupersededRestore = resolve
          })
      )
      .mockReturnValueOnce(true)
    const { session } = openSession(
      serve({
        'th-fail': [ok(rowsOf('th-fail', 'Fail reply'))],
        'th-throw': [ok(rowsOf('th-throw', 'Throw reply'))],
        'th-stale': [ok(rowsOf('th-stale', 'Stale reply'))],
        'th-other': [ok(rowsOf('th-other', 'Other reply'))]
      }),
      {},
      {
        workflow: { current: () => undefined, adopted: vi.fn(), restored }
      }
    )
    const conversation = useAgentConversationStore()

    session.newChat('new_chat_button', 'blank:tab-fail')
    expect(
      await session.loadThread('th-fail', () => true, {
        keepOpenChatUntilLoaded: true
      })
    ).toBe(false)
    expect(session.threadId.value).toBeNull()
    expect(conversation.activeBlankChatId).toBe('blank:tab-fail')
    expect(prompts(session)).toEqual([])
    expect(session.isTranscriptReady.value).toBe(false)
    expect(conversation.isKnownChat('th-fail')).toBe(false)

    session.newChat('new_chat_button', 'blank:tab-throw')
    expect(
      await session.loadThread('th-throw', () => true, {
        keepOpenChatUntilLoaded: true
      })
    ).toBe(false)
    expect(session.threadId.value).toBeNull()
    expect(conversation.activeBlankChatId).toBe('blank:tab-throw')
    expect(prompts(session)).toEqual([])
    expect(session.isTranscriptReady.value).toBe(false)
    expect(conversation.isKnownChat('th-throw')).toBe(false)

    session.newChat('new_chat_button', 'blank:tab-stale')
    const superseded = session.loadThread('th-stale', () => true, {
      keepOpenChatUntilLoaded: true
    })
    await vi.waitFor(() => expect(restored).toHaveBeenCalledTimes(3))
    expect(await session.loadThread('th-other')).toBe(true)

    resolveSupersededRestore(false)
    expect(await superseded).toBe(false)
    expect(session.threadId.value).toBe('th-other')
    expect(session.isTranscriptReady.value).toBe(true)
    expect(prompts(session)).toEqual(['Prompt in th-other'])
    session.stop()
  })

  it('TC-18: reconciles independently when only client_message_id matches and when only turn_id matches', async () => {
    const cmWarm = held()
    const cmRecheck = held()
    const turnWarm = held()
    const turnRecheck = held()
    let seq = 0
    const { session, events, afterBackgroundRead } = openSession(
      serve({
        'th-cm': [cmWarm.answer, cmRecheck.answer],
        'th-turn': [turnWarm.answer, turnRecheck.answer]
      }),
      {
        postMessage: vi.fn(async () => {
          seq += 1
          return seq === 1
            ? { thread_id: 'th-cm', message_id: 'local-msg-1' }
            : { thread_id: 'th-turn', message_id: 'msg-turn-only' }
        })
      }
    )

    await session.sendMessage(
      'Via client id',
      undefined,
      undefined,
      undefined,
      undefined,
      'cm-only'
    )
    events.emit(deltaIn('th-cm', 'local-msg-1', 'Local client reply'))
    events.emit(doneIn('th-cm', 'local-msg-1'))
    session.newChat('new_chat_button', 'blank:between')
    cmWarm.release([])

    await session.loadThread('th-cm', () => true, {
      keepOpenChatUntilLoaded: true
    })
    await afterBackgroundRead(() =>
      cmRecheck.release([
        {
          id: 'u-srv-cm',
          thread_id: 'th-cm',
          seq: 1,
          role: 'user',
          status: 'complete',
          turn_id: 'srv-turn-99',
          content: { text: 'Via client id', client_message_id: 'cm-only' }
        },
        {
          id: 'srv-asst-99',
          thread_id: 'th-cm',
          seq: 2,
          role: 'assistant',
          status: 'complete',
          turn_id: 'srv-turn-99',
          content: { text: 'Matched by client id' }
        }
      ])
    )
    expect(prompts(session)).toEqual(['Via client id'])
    expect(answerShown(session)).toBe('Matched by client id')

    session.newChat('new_chat_button', 'blank:second')
    await session.sendMessage('Via turn id')
    events.emit(deltaIn('th-turn', 'msg-turn-only', 'Local turn reply'))
    events.emit(doneIn('th-turn', 'msg-turn-only'))
    session.newChat('new_chat_button', 'blank:after')
    turnWarm.release([])

    await session.loadThread('th-turn', () => true, {
      keepOpenChatUntilLoaded: true
    })
    await afterBackgroundRead(() =>
      turnRecheck.release([
        {
          id: 'u-srv-turn',
          thread_id: 'th-turn',
          seq: 1,
          role: 'user',
          status: 'complete',
          turn_id: 'msg-turn-only',
          content: { text: 'Via turn id' }
        },
        {
          id: 'msg-turn-only',
          thread_id: 'th-turn',
          seq: 2,
          role: 'assistant',
          status: 'complete',
          turn_id: 'msg-turn-only',
          content: { text: 'Matched by turn id' }
        }
      ])
    )
    expect(prompts(session)).toEqual(['Via turn id'])
    expect(answerShown(session)).toBe('Matched by turn id')
    session.stop()
  })

  it('retries a rejected recheck once after draining buffered remote completion without retrying ordinary failures', async () => {
    const failedWithRemote = held()
    const retryAnswer = held()
    const plainFail = held()
    const { session, events, getMessages, afterBackgroundRead } = openSession(
      serve({
        'th-a': [
          ok(rowsOf('th-a', 'Initial A')),
          failedWithRemote.answer,
          retryAnswer.answer,
          plainFail.answer
        ],
        'th-b': [ok(rowsOf('th-b', 'B'))]
      })
    )

    await session.loadThread('th-a')
    await session.loadThread('th-b')
    await session.loadThread('th-a')

    events.emit(doneIn('th-a', 'remote-msg-1'))
    failedWithRemote.fail(new AgentApiError('temporary failure', 503, null))
    await vi.waitFor(() =>
      expect(fetchesExcludingPolls(getMessages, 'th-a')).toBe(3)
    )
    await afterBackgroundRead(() =>
      retryAnswer.release([
        ...rowsOf('th-a', 'Initial A'),
        {
          ...historyRow(3, 'user', 'remote-msg-1', 'Remote prompt', 'u-rem-1'),
          thread_id: 'th-a'
        },
        {
          ...historyRow(
            4,
            'assistant',
            'remote-msg-1',
            'Remote reply',
            'remote-msg-1'
          ),
          thread_id: 'th-a'
        }
      ])
    )
    expect(prompts(session)).toEqual(['Prompt in th-a', 'Remote prompt'])
    expect(answerShown(session)).toBe('Initial ARemote reply')

    await session.loadThread('th-b')
    await session.loadThread('th-a')
    await afterBackgroundRead(() =>
      plainFail.fail(new AgentApiError('quiet error', 503, null))
    )
    expect(fetchesExcludingPolls(getMessages, 'th-a')).toBe(4)
    expect(session.notices.value).toEqual([])
    session.stop()
  })

  it('rolls back an already-opened cached tab-follow fallback when its fallback GET fails', async () => {
    let resolveRestore!: (ready: boolean) => void
    const restored = vi
      .fn<() => Promise<boolean> | boolean>()
      .mockReturnValueOnce(true)
      .mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            resolveRestore = resolve
          })
      )
    const fallbackGet = held()
    const { session, events } = openSession(
      serve({
        'th-a': [ok(rowsOf('th-a', 'Cached A')), fallbackGet.answer]
      }),
      {},
      {
        workflow: { current: () => undefined, adopted: vi.fn(), restored }
      }
    )
    events.status(true)
    const conversation = useAgentConversationStore()

    await session.loadThread('th-a')
    session.newChat('new_chat_button', 'blank:tab-a')

    const reopening = session.loadThread('th-a', () => true, {
      keepOpenChatUntilLoaded: true
    })
    events.status(false)
    events.status(true)
    resolveRestore(true)

    await vi.waitFor(() => expect(conversation.isKnownChat('th-a')).toBe(false))
    fallbackGet.fail(new AgentApiError('server error', 500, null))
    expect(await reopening).toBe(false)
    expect(session.threadId.value).toBeNull()
    expect(conversation.activeBlankChatId).toBe('blank:tab-a')
    expect(prompts(session)).toEqual([])
    session.stop()
  })

  it('clears the attempted thread and its rows when a cold History workflow restore fails or rejects without clearing the prior active thread', async () => {
    const restored = vi
      .fn<() => Promise<boolean> | boolean>()
      .mockReturnValueOnce(true)
      .mockResolvedValueOnce(false)
      .mockRejectedValueOnce(new Error('history restore boom'))
    let activeThreadId: string | null = null
    const { session } = openSession(
      serve({
        'th-prev': [ok(rowsOf('th-prev', 'Previous reply'))],
        'th-fail': [ok(rowsOf('th-fail', 'Failed reply'))],
        'th-reject': [ok(rowsOf('th-reject', 'Rejected reply'))]
      }),
      {},
      {
        onThreadActivated: (id) => {
          activeThreadId = id
        },
        workflow: { current: () => undefined, adopted: vi.fn(), restored }
      }
    )
    const conversation = useAgentConversationStore()

    await session.loadThread('th-prev')
    expect(activeThreadId).toBe('th-prev')

    expect(await session.loadThread('th-fail')).toBe(false)
    expect(session.threadId.value).toBeNull()
    expect(prompts(session)).toEqual([])
    expect(conversation.isKnownChat('th-fail')).toBe(false)
    expect(activeThreadId).toBe('th-prev')
    expect(localStorage.getItem(StorageKeys.agentThread('personal'))).toBe(
      'th-prev'
    )

    expect(await session.loadThread('th-reject')).toBe(false)
    expect(session.threadId.value).toBeNull()
    expect(prompts(session)).toEqual([])
    expect(conversation.isKnownChat('th-reject')).toBe(false)
    expect(activeThreadId).toBe('th-prev')
    expect(localStorage.getItem(StorageKeys.agentThread('personal'))).toBe(
      'th-prev'
    )
    session.stop()
  })

  it('keeps a deferred recheck queued until the last live turn in the chat settles', async () => {
    const finalRecheck = held()
    const { session, events, getMessages, afterBackgroundRead } = openSession(
      serve({
        'th-multi': [finalRecheck.answer],
        'th-other': [ok(rowsOf('th-other', 'Other'))]
      })
    )
    const conversation = useAgentConversationStore()
    const turn1 = toTurnId('msg-m1')
    const turn2 = toTurnId('msg-m2')

    conversation.setThreadId('th-multi')
    conversation.recordUser(turn1, 'First')
    conversation.startTurn(turn1)
    conversation.recordAcceptedTurn({
      threadId: 'th-multi',
      turnId: turn1,
      createdHere: true,
      text: 'First'
    })
    conversation.stashActiveTurn()

    conversation.recordUser(turn2, 'Second')
    conversation.startTurn(turn2)
    conversation.recordAcceptedTurn({
      threadId: 'th-multi',
      turnId: turn2,
      createdHere: false,
      text: 'Second'
    })
    conversation.stashActiveTurn()

    await session.loadThread('th-other')
    await session.loadThread('th-multi', () => true, {
      keepOpenChatUntilLoaded: true
    })
    expect(fetchesExcludingPolls(getMessages, 'th-multi')).toBe(0)

    events.emit(doneIn('th-multi', 'msg-m1'))
    expect(fetchesExcludingPolls(getMessages, 'th-multi')).toBe(0)

    events.emit(doneIn('th-multi', 'msg-m2'))
    expect(fetchesExcludingPolls(getMessages, 'th-multi')).toBe(1)

    await afterBackgroundRead(() =>
      finalRecheck.release([
        {
          ...historyRow(1, 'user', 'msg-m1', 'First', 'u-m1'),
          thread_id: 'th-multi'
        },
        {
          ...historyRow(2, 'assistant', 'msg-m1', 'Settled 1', 'msg-m1'),
          thread_id: 'th-multi'
        },
        {
          ...historyRow(3, 'user', 'msg-m2', 'Second', 'u-m2'),
          thread_id: 'th-multi'
        },
        {
          ...historyRow(4, 'assistant', 'msg-m2', 'Settled 2', 'msg-m2'),
          thread_id: 'th-multi'
        }
      ])
    )
    expect(answerShown(session)).toBe('Settled 1Settled 2')
    session.stop()
  })

  it('retains a cached local reply when a late agent_ask_resolved frame arrives after turn completion', async () => {
    const warm = held()
    const recheck = held()
    const { session, events, afterBackgroundRead } = openSession(
      serve({
        'th-1': [warm.answer, recheck.answer],
        'th-2': [ok(rowsOf('th-2', 'Other'))]
      })
    )
    const conversation = useAgentConversationStore()

    await session.sendMessage('Ask then finish')
    events.emit(runApproval('msg-1', 'msg-1:call-1'))
    events.emit(delta('msg-1', 'Local ask reply'))
    events.emit(done('msg-1'))

    events.emit(askResolved('msg-1', 'msg-1:call-1'))
    expect(conversation.isKnownChat('th-1')).toBe(true)

    await session.loadThread('th-2')
    const returning = session.loadThread('th-1')
    expect(session.isTranscriptReady.value).toBe(true)
    expect(answerShown(session)).toBe('Local ask reply')
    await returning
    await afterBackgroundRead(() => {
      warm.release([])
      recheck.release([])
    }, 2)
    session.stop()
  })

  it('retains a stashed live turn in the recreated cache entry after a reconnect cold load and omits it once settled on server', async () => {
    const recheckAfterReturn = held()
    const { session, events, getMessages, afterBackgroundRead } = openSession(
      serve({
        'th-1': [
          ok(rowsOf('th-1', 'Older reply')),
          ok(rowsOf('th-1', 'Older reply')),
          recheckAfterReturn.answer
        ],
        'th-2': [ok(rowsOf('th-2', 'B reply')), ok(rowsOf('th-2', 'B reply'))]
      }),
      {
        postMessage: vi.fn(async () => ({
          thread_id: 'th-1',
          message_id: 'msg-live'
        }))
      }
    )
    events.status(true)

    await session.loadThread('th-1')
    await session.sendMessage('Live prompt')
    events.emit(delta('msg-live', 'Live partial'))

    await session.loadThread('th-2')
    events.status(false)
    events.status(true)
    expect(useAgentConversationStore().isKnownChat('th-1')).toBe(false)

    await session.loadThread('th-1')
    expect(session.isStreaming.value).toBe(true)
    expect(
      useAgentConversationStore().isKnownChatSettledFromServer('th-1')
    ).toBe(false)
    events.emit(delta('msg-live', ' finished'))
    events.emit(done('msg-live'))
    expect(
      useAgentConversationStore().isKnownChatSettledFromServer('th-1')
    ).toBe(false)

    await session.loadThread('th-2')

    const back = session.loadThread('th-1')
    expect(session.isTranscriptReady.value).toBe(true)
    expect(prompts(session)).toEqual(['Prompt in th-1', 'Live prompt'])
    expect(answerShown(session)).toBe('Older replyLive partial finished')
    await back
    expect(fetchesExcludingPolls(getMessages, 'th-1')).toBe(3)
    await afterBackgroundRead(() =>
      recheckAfterReturn.release(rowsOf('th-1', 'Older reply'))
    )
    session.stop()

    useAgentConversationStore().reset()
    const settled = openSession(
      serve({
        'th-3': [
          ok(rowsOf('th-3', 'Initial')),
          ok([
            ...rowsOf('th-3', 'Initial'),
            {
              ...historyRow(3, 'user', 'msg-done', 'Done prompt', 'u-done'),
              thread_id: 'th-3'
            },
            {
              ...historyRow(
                4,
                'assistant',
                'msg-done',
                'Server done',
                'msg-done'
              ),
              thread_id: 'th-3',
              status: 'complete'
            }
          ])
        ],
        'th-4': [ok(rowsOf('th-4', 'Other'))]
      }),
      {
        postMessage: vi.fn(async () => ({
          thread_id: 'th-3',
          message_id: 'msg-done'
        }))
      }
    )
    settled.events.status(true)
    await settled.session.loadThread('th-3')
    await settled.session.sendMessage('Done prompt')
    await settled.session.loadThread('th-4')
    settled.events.status(false)
    settled.events.status(true)
    await settled.session.loadThread('th-3')
    expect(
      useAgentConversationStore().isKnownChatSettledFromServer('th-3')
    ).toBe(true)
    settled.session.stop()
  })

  it('forgets a deleted chat when an outdated recheck returns 404 unless a newer send superseded it', async () => {
    const outdated404 = held()
    const { session, events, afterBackgroundRead } = openSession(
      serve({
        'th-a': [ok(rowsOf('th-a', 'Cached A')), outdated404.answer],
        'th-b': [ok(rowsOf('th-b', 'Cached B'))]
      })
    )
    const conversation = useAgentConversationStore()

    await session.loadThread('th-a')
    await session.loadThread('th-b')
    await session.loadThread('th-a')

    events.emit(doneIn('th-a', 'remote-msg-before-delete'))
    await afterBackgroundRead(() =>
      outdated404.fail(new AgentApiError('not found', 404, null))
    )

    expect(session.threadId.value).toBeNull()
    expect(session.isTranscriptReady.value).toBe(false)
    expect(session.isThreadDeleted('th-a')).toBe(true)
    expect(conversation.isKnownChat('th-a')).toBe(false)
    expect(localStorage.getItem(StorageKeys.agentThread('personal'))).toBeNull()
    session.stop()
  })

  it('rolls back an already-opened cached History fallback when its fallback GET fails without leaking the previous chat rows', async () => {
    let resolveRestore!: (ready: boolean) => void
    const restored = vi
      .fn<() => Promise<boolean> | boolean>()
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(true)
      .mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            resolveRestore = resolve
          })
      )
    const fallbackGet = held()
    const { session, events } = openSession(
      serve({
        'th-a': [ok(rowsOf('th-a', 'Answer A'))],
        'th-b': [ok(rowsOf('th-b', 'Answer B')), fallbackGet.answer]
      }),
      {},
      {
        workflow: { current: () => undefined, adopted: vi.fn(), restored }
      }
    )
    events.status(true)
    const conversation = useAgentConversationStore()

    await session.loadThread('th-b')
    await session.loadThread('th-a')
    expect(prompts(session)).toEqual(['Prompt in th-a'])

    const reopeningB = session.loadThread('th-b')
    events.status(false)
    events.status(true)
    resolveRestore(true)

    await vi.waitFor(() => expect(conversation.isKnownChat('th-b')).toBe(false))
    fallbackGet.fail(new AgentApiError('server error', 500, null))
    expect(await reopeningB).toBe(false)
    expect(session.threadId.value).toBeNull()
    expect(prompts(session)).toEqual([])
    expect(localStorage.getItem(StorageKeys.agentThread('personal'))).toBe(
      'th-a'
    )
    session.stop()
  })

  it('forwards modelSelection on postMessage and omits it when Default returns undefined', async () => {
    let selectedModel: { model_id: string; option_id: string } | undefined = {
      model_id: 'deepseek-v4.1-flash-v1',
      option_id: 'fast'
    }
    const postMessage = vi.fn<AgentRestClient['postMessage']>(async () => ({
      thread_id: 'th-1',
      message_id: 'msg-1',
      workflow_id: 'wf-1'
    }))
    const rest = fakeRest({ postMessage })
    const { source } = fakeEvents()
    const session = useAgentSession({
      rest,
      events: source,
      modelSelection: () => selectedModel
    })

    await session.sendMessage('run fast')
    expect(postMessage.mock.calls[0]?.[1]).toMatchObject({
      content: 'run fast',
      modelSelection: {
        model_id: 'deepseek-v4.1-flash-v1',
        option_id: 'fast'
      }
    })

    selectedModel = undefined
    await session.sendMessage('run default')
    expect(postMessage.mock.calls[1]?.[1]).not.toHaveProperty('modelSelection')
    session.stop()
  })

  it('refreshes options and silently retries once with the default selection when postMessage returns 422 model_unavailable', async () => {
    let resolveRefresh!: () => void
    const onModelUnavailable = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveRefresh = resolve
        })
    )
    const postMessage = vi
      .fn<AgentRestClient['postMessage']>()
      .mockRejectedValueOnce(
        new AgentApiError('the requested model is not available', 422, {
          code: 'model_unavailable',
          error: 'the requested model is not available'
        })
      )
      .mockResolvedValueOnce({
        thread_id: 'th-1',
        message_id: 'msg-1',
        workflow_id: 'wf-1'
      })
    const rest = fakeRest({ postMessage })
    const { source } = fakeEvents()
    const session = useAgentSession({
      rest,
      events: source,
      workspaceId: () => 'ws-1',
      modelSelection: () => ({
        model_id: 'deepseek-v4.1-flash-v1',
        option_id: 'fast'
      }),
      onModelUnavailable
    })

    const sending = session.sendMessage('try removed model')
    await vi.waitFor(() => expect(onModelUnavailable).toHaveBeenCalledOnce())
    expect(postMessage).toHaveBeenCalledTimes(1)
    expect(postMessage.mock.calls[0]?.[1]).toMatchObject({
      content: 'try removed model',
      modelSelection: {
        model_id: 'deepseek-v4.1-flash-v1',
        option_id: 'fast'
      }
    })

    resolveRefresh()
    expect(await sending).toBe(true)
    expect(onModelUnavailable).toHaveBeenCalledExactlyOnceWith({
      threadId: null,
      workspaceId: 'ws-1',
      modelSelection: {
        model_id: 'deepseek-v4.1-flash-v1',
        option_id: 'fast'
      }
    })
    expect(postMessage).toHaveBeenCalledTimes(2)
    expect(postMessage.mock.calls[1]?.[1]).toMatchObject({
      content: 'try removed model'
    })
    expect(postMessage.mock.calls[1]?.[1]).not.toHaveProperty('modelSelection')
    expect(session.entries.value[0]).toMatchObject({
      role: 'user',
      text: 'try removed model'
    })
    expect(session.entries.value[0]).not.toHaveProperty('pending.failure')
    session.stop()
  })

  it('surfaces the existing generic send error without a second retry when the default retry also fails', async () => {
    const onModelUnavailable = vi.fn(async () => {})
    const postMessage = vi
      .fn<AgentRestClient['postMessage']>()
      .mockRejectedValueOnce(
        new AgentApiError('the requested model is not available', 422, {
          code: 'model_unavailable',
          error: 'the requested model is not available'
        })
      )
      .mockRejectedValueOnce(
        new AgentApiError('default model temporarily unavailable', 422, {
          code: 'model_unavailable',
          error: 'default model temporarily unavailable'
        })
      )
    const rest = fakeRest({ postMessage })
    const { source } = fakeEvents()
    const session = useAgentSession({
      rest,
      events: source,
      workspaceId: () => 'ws-1',
      modelSelection: () => ({
        model_id: 'deepseek-v4.1-flash-v1',
        option_id: 'fast'
      }),
      onModelUnavailable
    })

    expect(await session.sendMessage('try removed model')).toBe(false)
    expect(onModelUnavailable).toHaveBeenCalledTimes(1)
    expect(postMessage).toHaveBeenCalledTimes(2)
    expect(postMessage.mock.calls[1]?.[1]).not.toHaveProperty('modelSelection')
    expect(session.entries.value).toMatchObject([
      {
        role: 'user',
        text: 'try removed model',
        pending: {
          status: 'failed',
          failure: {
            kind: 'request',
            message: `${enMessages.agent.sendFailed}: default model temporarily unavailable`
          }
        }
      }
    ])
    session.stop()
  })

  it('does not retry across workspaces if the active workspace changes while refreshing model options', async () => {
    let activeWorkspace = 'ws-1'
    const onModelUnavailable = vi.fn(async () => {
      activeWorkspace = 'ws-2'
    })
    const postMessage = vi
      .fn<AgentRestClient['postMessage']>()
      .mockRejectedValueOnce(
        new AgentApiError('the requested model is not available', 422, {
          code: 'model_unavailable',
          error: 'the requested model is not available'
        })
      )
    const rest = fakeRest({ postMessage })
    const { source } = fakeEvents()
    const session = useAgentSession({
      rest,
      events: source,
      workspaceId: () => activeWorkspace,
      modelSelection: () => ({
        model_id: 'deepseek-v4.1-flash-v1',
        option_id: 'fast'
      }),
      onModelUnavailable
    })

    expect(await session.sendMessage('switch workspace mid-retry')).toBe(false)
    expect(onModelUnavailable).toHaveBeenCalledTimes(1)
    expect(postMessage).toHaveBeenCalledTimes(1)
    session.stop()
  })

  it('skips the 422 model_unavailable retry when no modelSelection was sent', async () => {
    const onModelUnavailable = vi.fn(async () => {})
    const postMessage = vi
      .fn<AgentRestClient['postMessage']>()
      .mockRejectedValueOnce(
        new AgentApiError('default model temporarily unavailable', 422, {
          code: 'model_unavailable',
          error: 'default model temporarily unavailable'
        })
      )
    const rest = fakeRest({ postMessage })
    const { source } = fakeEvents()
    const session = useAgentSession({
      rest,
      events: source,
      workspaceId: () => 'ws-1',
      modelSelection: () => undefined,
      onModelUnavailable
    })

    expect(await session.sendMessage('send with default')).toBe(false)
    expect(onModelUnavailable).toHaveBeenCalledExactlyOnceWith({
      threadId: null,
      workspaceId: 'ws-1',
      modelSelection: undefined
    })
    expect(postMessage).toHaveBeenCalledTimes(1)
    expect(postMessage.mock.calls[0]?.[1]).not.toHaveProperty('modelSelection')
    expect(session.entries.value).toMatchObject([
      {
        role: 'user',
        text: 'send with default',
        pending: {
          status: 'failed',
          failure: {
            kind: 'request',
            message: `${enMessages.agent.sendFailed}: default model temporarily unavailable`
          }
        }
      }
    ])
    session.stop()
  })

  it('captures modelSelection before awaiting prepareWorkflow so switching selection mid-prepare does not leak onto the send', async () => {
    let selectedModel: { model_id: string; option_id: string } | undefined = {
      model_id: 'deepseek-v4.1-flash-v1',
      option_id: 'fast'
    }
    let resolvePrepare!: () => void
    const prepare = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolvePrepare = resolve
        })
    )
    const postMessage = vi.fn<AgentRestClient['postMessage']>(async () => ({
      thread_id: 'th-1',
      message_id: 'msg-1',
      workflow_id: 'wf-1'
    }))
    const rest = fakeRest({ postMessage })
    const { source } = fakeEvents()
    const session = useAgentSession({
      rest,
      events: source,
      modelSelection: () => selectedModel,
      workflow: {
        current: () => undefined,
        adopted: vi.fn(),
        prepare
      }
    })

    const sending = session.sendMessage('captured before prepare')
    await vi.waitFor(() => expect(prepare).toHaveBeenCalledTimes(1))

    selectedModel = {
      model_id: 'sonnet-5-5-v1',
      option_id: 'sonnet-5-5'
    }
    resolvePrepare()
    await sending

    expect(postMessage.mock.calls[0]?.[1]).toMatchObject({
      content: 'captured before prepare',
      modelSelection: {
        model_id: 'deepseek-v4.1-flash-v1',
        option_id: 'fast'
      }
    })
    session.stop()
  })
})

describe('useAgentSession onTurnDispatched', () => {
  it('passes the canvas draft carried on the request', async () => {
    const postMessage = vi.fn<AgentRestClient['postMessage']>(
      () => new Promise<AgentTurnAccepted>(() => {})
    )
    const onTurnDispatched = vi.fn()
    const content = { id: 'wf-42', nodes: [{ id: 1 }, { id: 2 }] }
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source,
      onTurnDispatched,
      workflow: {
        current: () => ({ id: 'wf-42', tabPath: 'workflows/current.json' }),
        adopted: vi.fn(),
        draft: () => ({ content })
      }
    })
    session.start()

    void session.sendMessage(
      'Build workflow',
      undefined,
      undefined,
      undefined,
      undefined,
      'cm-draft'
    )
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledOnce())

    expect(postMessage.mock.calls[0]?.[1]).toMatchObject({
      draft: { content }
    })
    expect(onTurnDispatched).toHaveBeenCalledExactlyOnceWith(
      'cm-draft',
      'wf-42',
      { content }
    )
    session.stop()
  })

  it('fires before postMessage settles with the exact workflowId sent on the request', async () => {
    let resolvePost!: (ack: AgentTurnAccepted) => void
    const postMessage = vi.fn<AgentRestClient['postMessage']>(
      () =>
        new Promise<AgentTurnAccepted>((resolve) => {
          resolvePost = resolve
        })
    )
    const onTurnDispatched = vi.fn()
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source,
      onTurnDispatched,
      workflow: {
        current: () => ({ id: 'wf-42', tabPath: 'workflows/current.json' }),
        adopted: vi.fn()
      }
    })
    session.start()

    const sending = session.sendMessage(
      'Build workflow',
      undefined,
      undefined,
      undefined,
      undefined,
      'cm-bound'
    )
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledOnce())

    expect(postMessage.mock.calls[0]?.[1]).toMatchObject({
      workflowId: 'wf-42',
      clientMessageId: 'cm-bound'
    })
    expect(onTurnDispatched).toHaveBeenCalledExactlyOnceWith(
      'cm-bound',
      'wf-42',
      undefined
    )

    resolvePost({
      thread_id: 'th-1',
      message_id: 'm-1',
      workflow_id: 'wf-42'
    })
    expect(await sending).toBe(true)
    expect(onTurnDispatched).toHaveBeenCalledTimes(1)
    session.stop()
  })

  it('refuses to dispatch when a saved tab stays unresolved past the preparation deadline', async () => {
    vi.useFakeTimers()
    const postMessage = vi.fn<AgentRestClient['postMessage']>()
    const onTurnDispatched = vi.fn()
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source,
      onTurnDispatched,
      workflow: {
        current: () => ({
          tabPath: 'workflows/current.json',
          canMint: false
        }),
        adopted: vi.fn(),
        prepare: () => new Promise<boolean>(() => {})
      }
    })
    session.start()

    const sending = session.sendMessage(
      'Cold saved tab',
      undefined,
      undefined,
      undefined,
      undefined,
      'cm-timeout'
    )
    await vi.advanceTimersByTimeAsync(3000)

    expect(await sending).toBe(false)
    expect(postMessage).not.toHaveBeenCalled()
    expect(onTurnDispatched).not.toHaveBeenCalled()
    session.stop()
  })

  it('reports null on an unbound tab even after the ack adopts a minted workflow', async () => {
    let resolvedId: string | undefined
    const adopted = vi.fn((workflowId: string) => {
      resolvedId = workflowId
    })
    const postMessage = vi.fn<AgentRestClient['postMessage']>(async () => ({
      thread_id: 'th-1',
      message_id: 'm-1',
      workflow_id: 'wf-minted'
    }))
    const onTurnDispatched = vi.fn()
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source,
      onTurnDispatched,
      workflow: {
        current: () => ({
          id: resolvedId,
          tabPath: 'workflows/scratch.json',
          canMint: true
        }),
        adopted
      }
    })
    session.start()

    expect(
      await session.sendMessage(
        'Unbound scratch tab',
        undefined,
        undefined,
        undefined,
        undefined,
        'cm-mint'
      )
    ).toBe(true)

    expect(postMessage.mock.calls[0]?.[1].workflowId).toBeUndefined()
    expect(adopted).toHaveBeenCalledOnce()
    expect(onTurnDispatched).toHaveBeenCalledExactlyOnceWith(
      'cm-mint',
      null,
      undefined
    )
    session.stop()
  })

  it('still reports the posted workflowId when postMessage fails and disowns the workflow', async () => {
    let resolvedId: string | undefined = 'wf-42'
    const disowned = vi.fn(() => {
      resolvedId = undefined
    })
    const postMessage = vi.fn<AgentRestClient['postMessage']>(async () => {
      throw new AgentApiError('forbidden', 403, {
        error: 'workflow not found or access denied'
      })
    })
    const onTurnDispatched = vi.fn()
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source,
      onTurnDispatched,
      workflow: {
        current: () => ({
          id: resolvedId,
          tabPath: 'workflows/current.json'
        }),
        adopted: vi.fn(),
        disowned
      }
    })
    session.start()

    expect(
      await session.sendMessage(
        'Stale id send',
        undefined,
        undefined,
        undefined,
        undefined,
        'cm-403'
      )
    ).toBe(false)

    expect(disowned).toHaveBeenCalledExactlyOnceWith('wf-42')
    expect(onTurnDispatched).toHaveBeenCalledExactlyOnceWith(
      'cm-403',
      'wf-42',
      undefined
    )
    session.stop()
  })

  it.for([
    {
      name: 'ambiguousTarget',
      targetTabPath: undefined,
      workflow: (): NonNullable<AgentSessionDeps['workflow']> => ({
        current: () => ({
          tabPath: 'workflows/current.json',
          canMint: false
        }),
        ambiguousTarget: () => true,
        adopted: vi.fn()
      })
    },
    {
      name: 'lacksCanvasForRemint',
      targetTabPath: undefined,
      boundWorkflowId: 'wf-bound',
      workflow: (): NonNullable<AgentSessionDeps['workflow']> => ({
        current: () => ({
          tabPath: 'workflows/scratch.json',
          canMint: true
        }),
        draft: () => undefined,
        adopted: vi.fn()
      })
    },
    {
      name: 'resolveOriginContext unavailable',
      targetTabPath: 'workflows/missing.json',
      workflow: (): NonNullable<AgentSessionDeps['workflow']> => ({
        current: () => undefined,
        adopted: vi.fn()
      })
    }
  ])(
    'does not fire when refused before POST ($name)',
    async ({ targetTabPath, boundWorkflowId, workflow }) => {
      const postMessage = vi.fn<AgentRestClient['postMessage']>()
      const onTurnDispatched = vi.fn()
      const session = useAgentSession({
        rest: fakeRest({ postMessage }),
        events: fakeEvents().source,
        onTurnDispatched,
        workflow: workflow()
      })
      session.start()
      if (boundWorkflowId !== undefined) session.bindWorkflow(boundWorkflowId)

      expect(
        await session.sendMessage(
          'Refused send',
          undefined,
          undefined,
          undefined,
          undefined,
          'cm-refused',
          undefined,
          targetTabPath
        )
      ).toBe(false)

      expect(postMessage).not.toHaveBeenCalled()
      expect(onTurnDispatched).not.toHaveBeenCalled()
      session.stop()
    }
  )

  it('does not fire when the originating tab closes during prepare', async () => {
    let tabPresent = true
    let resolvePrepare!: () => void
    const postMessage = vi.fn<AgentRestClient['postMessage']>()
    const onTurnDispatched = vi.fn()
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source,
      onTurnDispatched,
      workflow: {
        current: () =>
          tabPresent
            ? { id: 'wf-42', tabPath: 'workflows/current.json' }
            : undefined,
        hasTab: () => tabPresent,
        adopted: vi.fn(),
        prepare: () =>
          new Promise<void>((resolve) => {
            resolvePrepare = resolve
          })
      }
    })
    session.start()

    const sending = session.sendMessage(
      'Tab closes in prepare',
      undefined,
      undefined,
      undefined,
      undefined,
      'cm-closed'
    )
    await vi.waitFor(() => expect(resolvePrepare).toBeTypeOf('function'))
    tabPresent = false
    resolvePrepare()

    expect(await sending).toBe(false)
    expect(postMessage).not.toHaveBeenCalled()
    expect(onTurnDispatched).not.toHaveBeenCalled()
    session.stop()
  })

  it('does not fire when refused as send_busy', async () => {
    let resolvePost!: (ack: AgentTurnAccepted) => void
    const postMessage = vi.fn<AgentRestClient['postMessage']>(
      () =>
        new Promise<AgentTurnAccepted>((resolve) => {
          resolvePost = resolve
        })
    )
    const onTurnDispatched = vi.fn()
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: fakeEvents().source,
      onTurnDispatched,
      workflow: {
        current: () => ({ id: 'wf-42', tabPath: 'workflows/current.json' }),
        adopted: vi.fn()
      }
    })
    session.start()

    const first = session.sendMessage(
      'First send',
      undefined,
      undefined,
      undefined,
      undefined,
      'cm-first'
    )
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledOnce())

    const second = await session.sendMessage(
      'Concurrent send',
      undefined,
      undefined,
      undefined,
      undefined,
      'cm-busy'
    )

    expect(second).toBe(false)
    expect(postMessage).toHaveBeenCalledOnce()
    expect(onTurnDispatched).toHaveBeenCalledExactlyOnceWith(
      'cm-first',
      'wf-42',
      undefined
    )

    resolvePost({
      thread_id: 'th-1',
      message_id: 'm-1',
      workflow_id: 'wf-42'
    })
    expect(await first).toBe(true)
    session.stop()
  })
})

describe('useAgentSession discardThread', () => {
  it('aborts active turn recovery and stops further /messages fetches when discardThread is called', async () => {
    let recoverySignal: AbortSignal | undefined
    const getMessages = vi
      .fn<AgentRestClient['getMessages']>()
      .mockResolvedValueOnce([
        historyRow(1, 'user', 'turn-1', 'add an audio output node'),
        {
          ...historyRow(2, 'assistant', 'turn-1', '', 'msg-1'),
          content: {},
          status: 'streaming'
        }
      ])
      .mockImplementationOnce((threadId, options) => {
        recoverySignal = options?.signal
        return hangingGetMessages(threadId, options)
      })
    const conversation = useAgentConversationStore()
    conversation.setThreadId('th-1')
    const { source } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ getMessages }),
      events: source
    })
    session.start()
    await vi.waitFor(() => expect(getMessages).toHaveBeenCalledTimes(2))
    assert.exists(recoverySignal)
    expect(recoverySignal.aborted).toBe(false)

    vi.useFakeTimers()
    try {
      session.discardThread('th-1')
      expect(recoverySignal.aborted).toBe(true)
      expect(conversation.liveTurns()).toEqual([])

      await vi.advanceTimersByTimeAsync(40_000)
      expect(getMessages).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
      session.stop()
    }
  })

  it.for([
    {
      name: 'marked deleted in history',
      markDeleted: (
        deleted: Set<string>,
        _session: ReturnType<typeof useAgentSession>
      ) => {
        deleted.add('th-follow')
      }
    },
    {
      name: 'discarded via discardThread',
      markDeleted: (
        _deleted: Set<string>,
        session: ReturnType<typeof useAgentSession>
      ) => {
        session.discardThread('th-follow')
      }
    }
  ])(
    'refuses to activate or hydrate a pending workflow-follow load when the chat is $name before GET finishes',
    async ({ markDeleted }) => {
      let resolveMessages!: (messages: AgentMessages) => void
      const getMessages = vi.fn<AgentRestClient['getMessages']>(
        () =>
          new Promise<AgentMessages>((resolve) => {
            resolveMessages = resolve
          })
      )
      const deleted = new Set<string>()
      const onThreadActivated = vi.fn()
      const conversation = useAgentConversationStore()
      const session = useAgentSession({
        rest: fakeRest({ getMessages }),
        events: fakeEvents().source,
        isDeletedThread: (id) => deleted.has(id),
        onThreadActivated
      })
      session.start()
      onThreadActivated.mockClear()

      const loading = session.loadThread('th-follow', () => true, {
        keepOpenChatUntilLoaded: true
      })
      await vi.waitFor(() => expect(getMessages).toHaveBeenCalledOnce())
      expect(conversation.threadId).toBeNull()

      markDeleted(deleted, session)

      resolveMessages([
        historyRow(1, 'user', 'turn-1', 'Deleted chat prompt'),
        historyRow(2, 'assistant', 'turn-1', 'Deleted chat reply', 'msg-1')
      ])

      expect(await loading).toBe(false)
      expect(conversation.threadId).toBeNull()
      expect(conversation.messages).toEqual([])
      expect(onThreadActivated).not.toHaveBeenCalled()
      expect(
        localStorage.getItem(StorageKeys.agentThread('personal'))
      ).toBeNull()
      session.stop()
    }
  )

  it('passes ack.thread_id on background workflow adoption and attributes reportWorkflowBound without clobbering the foreground thread', async () => {
    let resolvePost!: (ack: AgentTurnAccepted) => void
    const postMessage = vi.fn<AgentRestClient['postMessage']>(
      () =>
        new Promise<AgentTurnAccepted>((resolve) => {
          resolvePost = resolve
        })
    )
    const getMessages = vi.fn<AgentRestClient['getMessages']>(async () => [
      historyRow(1, 'user', 'turn-fg', 'Foreground prompt', undefined, 'wf-fg')
    ])
    const adopted = vi.fn()
    const session = useAgentSession({
      rest: fakeRest({ postMessage, getMessages }),
      events: fakeEvents().source,
      workflow: {
        current: () => ({ id: 'wf-bg', tabPath: 'workflows/bg.json' }),
        adopted
      }
    })
    session.start()

    const sendPromise = session.sendMessage('Background prompt')
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledOnce())

    await session.loadThread('th-fg', () => true)
    expect(useAgentConversationStore().threadId).toBe('th-fg')

    const trackWorkflowBound = vi.mocked(
      telemetryProvider.trackAgentWorkflowBound
    )
    trackWorkflowBound.mockClear()

    session.reportWorkflowBound('wf-fg', null, 'restored')
    expect(trackWorkflowBound).toHaveBeenCalledExactlyOnceWith({
      thread_id: 'th-fg',
      workflow_id: 'wf-fg',
      prev_workflow_id: null,
      bind_source: 'restored'
    })
    trackWorkflowBound.mockClear()

    resolvePost({
      thread_id: 'th-bg',
      message_id: 'msg-bg',
      workflow_id: 'wf-bg'
    })
    await sendPromise

    expect(adopted).toHaveBeenCalledWith(
      'wf-bg',
      expect.objectContaining({ id: 'wf-bg', tabPath: 'workflows/bg.json' }),
      null,
      'th-bg',
      expect.any(String)
    )

    session.reportWorkflowBound('wf-bg', null, 'active_tab', 'th-bg')
    expect(trackWorkflowBound).toHaveBeenCalledExactlyOnceWith({
      thread_id: 'th-bg',
      workflow_id: 'wf-bg',
      prev_workflow_id: null,
      bind_source: 'active_tab'
    })

    trackWorkflowBound.mockClear()
    session.reportWorkflowBound('wf-fg', null, 'restored')
    expect(trackWorkflowBound).not.toHaveBeenCalled()

    session.stop()
  })
})

describe('an approval ask that lands after the panel dropped its turn', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    vi.mocked(reportError).mockClear()
  })

  const askRows = (withAsk: boolean): AgentMessages => {
    const assistant: AgentMessages[number] = {
      ...historyRow(2, 'assistant', 'turn-x', '', 'msg-1'),
      content: {},
      status: 'streaming'
    }
    if (withAsk)
      assistant.pending_ask = {
        message_id: 'msg-1',
        ask_id: 'turn-1:call-1',
        kind: 'run_approval',
        context: { workflow_id: 'workflow-1' },
        prompt: 'Run it?',
        options: [
          { id: 'run', label: 'Run' },
          { id: 'cancel', label: 'Cancel' }
        ],
        min_selections: 1,
        max_selections: 1,
        allow_other: false
      }
    return [historyRow(1, 'user', 'turn-x', 'go'), assistant]
  }

  const approvalCards = () =>
    useAgentConversationStore()
      .messages.flatMap((message) => message.parts)
      .filter((part) => part.type === 'runApproval')

  async function remountPanel(rest: AgentRestClient) {
    const events = fakeEvents()
    const first = useAgentSession({ rest: fakeRest(), events: events.source })
    first.start()
    await first.sendMessage('go')
    first.stop()
    await Promise.resolve()
    const second = useAgentSession({ rest, events: events.source })
    second.start()
    return { events, session: second }
  }

  it.for([
    { saved: 'already names the ask', withAsk: true },
    { saved: 'predates the ask', withAsk: false }
  ])(
    'shows one answerable card when the reply being loaded $saved',
    async ({ withAsk }) => {
      let release: (rows: AgentMessages) => void = () => {}
      const getMessages = vi.fn(
        () =>
          new Promise<AgentMessages>((resolve) => {
            release = resolve
          })
      )
      const { events, session } = await remountPanel(fakeRest({ getMessages }))
      await vi.waitFor(() => expect(getMessages).toHaveBeenCalledOnce())

      events.emit(runApproval('msg-1'))
      release(askRows(withAsk))

      await vi.waitFor(() => expect(approvalCards()).toHaveLength(1))
      session.stop()
    }
  )

  it('restores a lost ask when its chat is reopened, then takes a follow-up', async () => {
    let parked = false
    const rest = fakeRest({
      getMessages: vi.fn(async () => (parked ? askRows(true) : [])),
      answerAsk: vi.fn(async (): Promise<AgentAnswerAccepted> => ({
        status: 'answered',
        selected: ['run']
      }))
    })
    const events = fakeEvents()
    const first = useAgentSession({ rest, events: events.source })
    first.start()
    await first.sendMessage('go')
    first.newChat()
    first.stop()
    await Promise.resolve()
    const session = useAgentSession({ rest, events: events.source })
    session.start()

    parked = true
    events.emit(runApproval('msg-1'))
    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        errorType: 'failure_delivering_agent_approval_ask',
        tags: expect.objectContaining({ departed_by: 'panel-teardown' })
      })
    )

    await session.loadThread('th-1')
    expect(approvalCards()).toHaveLength(1)
    useAgentConversationStore().recordApprovalShown(
      'turn-1:call-1',
      'msg-1',
      Date.now()
    )
    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        errorType: 'agent_undeliverable_approval_ask_shown'
      })
    )
    await session.answerAsk('turn-1:call-1', { selected: ['run'] })
    events.emit(askResolved('msg-1'))
    events.emit(done('msg-1'))
    await session.sendMessage('again')

    expect(rest.answerAsk).toHaveBeenCalledOnce()
    expect(rest.postMessage).toHaveBeenCalledTimes(2)
    session.stop()
  })
})

describe('useAgentSession send across a local agent restart', () => {
  beforeEach(() => {
    distribution.isCloud = false
    vi.useFakeTimers()
  })
  afterEach(() => {
    distribution.isCloud = true
  })

  async function sessionInThread(
    overrides: Partial<AgentRestClient> = {},
    workspaceId?: () => string
  ): Promise<{
    session: ReturnType<typeof useAgentSession>
    status: (live: boolean) => void
  }> {
    const { source, emit, status } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest(overrides),
      events: source,
      workspaceId
    })
    session.start()
    status(true)
    expect(await session.sendMessage('first')).toBe(true)
    emit(done('msg-0'))
    return { session, status }
  }

  const sendHeld = (session: ReturnType<typeof useAgentSession>) =>
    session.sendMessage(
      'install the node',
      undefined,
      undefined,
      undefined,
      undefined,
      'cm-restart'
    )

  it('waits to post until the socket reconnects', async () => {
    const postMessage = vi
      .fn<AgentRestClient['postMessage']>()
      .mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-0' })
      .mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-1' })
    const { session, status } = await sessionInThread({ postMessage })

    status(false)
    const sending = sendHeld(session)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(postMessage).toHaveBeenCalledOnce()
    status(true)

    expect(await sending).toBe(true)
    expect(postMessage).toHaveBeenCalledTimes(2)
    expect(postMessage).toHaveBeenLastCalledWith(
      'th-1',
      expect.objectContaining({ clientMessageId: 'cm-restart' })
    )
    expect(session.entries.value.at(-1)).not.toHaveProperty('pending.failure')
    session.stop()
  })

  it('does not repost a request that failed after dispatch', async () => {
    let rejectPost!: (error: unknown) => void
    const postMessage = vi
      .fn<AgentRestClient['postMessage']>()
      .mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-0' })
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectPost = reject
          })
      )
    const { session, status } = await sessionInThread({ postMessage })

    const sending = sendHeld(session)
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledTimes(2))
    status(false)
    rejectPost(new TypeError('Failed to fetch'))
    status(true)

    expect(await sending).toBe(false)
    expect(postMessage).toHaveBeenCalledTimes(2)
    session.stop()
  })

  it('ends the hold immediately when Stop is pressed during the drop', async () => {
    const postMessage = vi
      .fn<AgentRestClient['postMessage']>()
      .mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-0' })
      .mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-1' })
    const { session, status } = await sessionInThread({ postMessage })

    status(false)
    const sending = sendHeld(session)
    await vi.advanceTimersByTimeAsync(0)
    await session.stopTurn()

    expect(await sending).toBe(false)
    status(true)
    expect(postMessage).toHaveBeenCalledOnce()
    expect(reportError).not.toHaveBeenCalledWith(expect.any(Error), {
      surface: 'agent',
      errorType: 'failure_sending_agent_turn_reconnect_timeout'
    })
    session.stop()
  })

  it('ends the hold when the workspace changes and stays cancelled on return', async () => {
    const postMessage = vi
      .fn<AgentRestClient['postMessage']>()
      .mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-0' })
      .mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-1' })
    const workspace = ref('original')
    const { session, status } = await sessionInThread(
      { postMessage },
      () => workspace.value
    )

    status(false)
    const sending = sendHeld(session)
    await vi.advanceTimersByTimeAsync(0)
    workspace.value = 'other'
    workspace.value = 'original'
    status(true)

    expect(await sending).toBe(false)
    expect(postMessage).toHaveBeenCalledOnce()
    expect(
      useAgentConversationStore().getPendingSend('cm-restart')
    ).toBeUndefined()
    expect(reportError).not.toHaveBeenCalledWith(expect.any(Error), {
      surface: 'agent',
      errorType: 'failure_sending_agent_turn_reconnect_timeout'
    })
    session.stop()
  })

  it('gives up when the agent is not back by the deadline', async () => {
    const postMessage = vi
      .fn<AgentRestClient['postMessage']>()
      .mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-0' })
      .mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-1' })
    const { session, status } = await sessionInThread({ postMessage })

    status(false)
    const sending = sendHeld(session)
    await vi.advanceTimersByTimeAsync(60_000)

    expect(await sending).toBe(false)
    expect(postMessage).toHaveBeenCalledOnce()
    expect(reportError).toHaveBeenCalledWith(expect.any(Error), {
      surface: 'agent',
      errorType: 'failure_sending_agent_turn_reconnect_timeout'
    })
    session.stop()
  })

  async function parkedOnLocalApproval(
    workspaceId?: () => string,
    heldPost: AgentRestClient['postMessage'] = async () => ({
      thread_id: 'th-1',
      message_id: 'msg-2'
    }),
    getMessages: AgentRestClient['getMessages'] = async () => []
  ) {
    const postMessage = vi
      .fn<AgentRestClient['postMessage']>()
      .mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-1' })
      .mockImplementation(heldPost)
    const { source, emit, status } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ postMessage, getMessages }),
      events: source,
      workspaceId
    })
    session.start()
    status(true)
    expect(await session.sendMessage('build it and run it')).toBe(true)
    emit(runApproval('msg-1'))
    expect(session.sendDismissesAsk.value).toBe(true)
    status(false)
    const sending = sendOverCard(session, 'actually, do this instead')
    await vi.advanceTimersByTimeAsync(0)
    expect(heldRunCard()).not.toMatchObject({ dismissed: true })
    return { session, status, postMessage, sending }
  }

  const heldRunCard = () =>
    useAgentConversationStore()
      .messages.flatMap((message) => message.parts)
      .find((part) => part.type === 'runApproval')

  it('leaves the card open when a held send over it times out', async () => {
    const { session, postMessage, sending } = await parkedOnLocalApproval()

    await vi.advanceTimersByTimeAsync(60_000)

    expect(await sending).toBe(false)
    expect(postMessage).toHaveBeenCalledOnce()
    expect(heldRunCard()).toBeDefined()
    expect(heldRunCard()).not.toMatchObject({ dismissed: true })
    expect(session.sendDismissesAsk.value).toBe(true)
    expect(session.entries.value.at(-1)).toMatchObject({
      pending: {
        status: 'failed',
        failure: { kind: 'network', retryable: true }
      }
    })
    session.stop()
  })

  it('leaves the card open when Stop ends a held send over it', async () => {
    const { session, postMessage, sending } = await parkedOnLocalApproval()

    await session.stopTurn()

    expect(await sending).toBe(false)
    expect(postMessage).toHaveBeenCalledOnce()
    expect(heldRunCard()).toBeDefined()
    expect(heldRunCard()).not.toMatchObject({ dismissed: true })
    session.stop()
  })

  it('leaves the card open when a workspace change ends a held send over it', async () => {
    const workspace = ref('original')
    const { session, status, postMessage, sending } =
      await parkedOnLocalApproval(() => workspace.value)

    workspace.value = 'other'
    workspace.value = 'original'
    status(true)

    expect(await sending).toBe(false)
    expect(postMessage).toHaveBeenCalledOnce()
    expect(heldRunCard()).toBeDefined()
    expect(heldRunCard()).not.toMatchObject({ dismissed: true })
    session.stop()
  })

  const cardWaiting = () =>
    useAgentConversationStore().pendingAskIds.includes('turn-1:call-1')

  it('dismisses the card in the chat it came from when a held send posts after New Chat', async () => {
    let waitingAtPost: boolean | undefined
    const { session, status, sending } = await parkedOnLocalApproval(
      undefined,
      async () => {
        waitingAtPost = cardWaiting()
        return { thread_id: 'th-1', message_id: 'msg-2' }
      }
    )

    session.newChat()
    expect(cardWaiting()).toBe(true)
    status(true)

    expect(await sending).toBe(true)
    expect(waitingAtPost).toBe(false)
    session.stop()
  })

  it('reopens the card and keeps offering Send over cards when a held send after New Chat is refused as a turn in progress', async () => {
    const { session, status, sending } = await parkedOnLocalApproval(
      undefined,
      async () => {
        expect(cardWaiting()).toBe(false)
        throw new AgentApiError('a turn is already in progress', 409, {
          error: 'a turn is already in progress for this thread',
          type: 'TURN_IN_PROGRESS',
          active_message_id: 'msg-1'
        })
      }
    )

    session.newChat()
    status(true)

    expect(await sending).toBe(false)
    expect(cardWaiting()).toBe(true)
    await session.loadThread('th-1')
    expect(session.entries.value.at(-1)).toMatchObject({
      pending: {
        status: 'failed',
        failure: { message: 'A reply was still running in this chat.' }
      }
    })
    expect(session.sendDismissesAsk.value).toBe(true)
    session.stop()
  })

  it('leaves the card alone when its turn ended before a held send over it posts', async () => {
    let cardAtPost: unknown
    const { session, status, sending } = await parkedOnLocalApproval(
      undefined,
      async () => {
        cardAtPost = heldRunCard()
        return { thread_id: 'th-1', message_id: 'msg-2' }
      }
    )

    useAgentConversationStore().abortActiveTurn()
    status(true)

    expect(await sending).toBe(true)
    expect(cardAtPost).toBeDefined()
    expect(cardAtPost).not.toMatchObject({ dismissed: true })
    session.stop()
  })

  it('dismisses the card right before a held send posts once the agent is back', async () => {
    let cardAtPost: unknown
    const { session, status, sending } = await parkedOnLocalApproval(
      undefined,
      async () => {
        cardAtPost = heldRunCard()
        return { thread_id: 'th-1', message_id: 'msg-2' }
      }
    )

    status(true)

    expect(await sending).toBe(true)
    expect(cardAtPost).toMatchObject({ dismissed: true })
    session.stop()
  })

  it('reopens the card when the agent rejects a held send over it', async () => {
    let cardAtPost: unknown
    const { session, status, sending } = await parkedOnLocalApproval(
      undefined,
      async () => {
        cardAtPost = heldRunCard()
        throw new AgentApiError(
          'a.pdf is not a file type the agent accepts',
          422,
          {
            type: 'ATTACHMENT_TYPE_NOT_ACCEPTED',
            rejected: ['a.pdf'],
            rejected_count: 1
          }
        )
      }
    )

    status(true)

    expect(await sending).toBe(false)
    expect(cardAtPost).toMatchObject({ dismissed: true })
    expect(heldRunCard()).not.toMatchObject({ dismissed: true })
    expect(session.sendDismissesAsk.value).toBe(true)
    session.stop()
  })

  it('stops offering Send over cards when a held send on screen is refused as a turn in progress', async () => {
    const { session, status, sending } = await parkedOnLocalApproval(
      undefined,
      async () => {
        throw new AgentApiError('a turn is already in progress', 409, {
          error: 'a turn is already in progress for this thread',
          type: 'TURN_IN_PROGRESS',
          active_message_id: 'msg-1'
        })
      },
      async () => [
        historyRow(1, 'user', 'turn-1', 'build it and run it'),
        pendingApprovalRow(2, 'turn-1', 'msg-1', 'turn-1:call-1')
      ]
    )

    status(true)

    expect(await sending).toBe(false)
    expect(heldRunCard()).not.toMatchObject({ dismissed: true })
    expect(session.entries.value.at(-1)).toMatchObject({
      pending: {
        status: 'failed',
        failure: { message: 'Answer the card or press Stop first.' }
      }
    })
    expect(session.sendDismissesAsk.value).toBe(false)
    session.stop()
  })

  async function newChatDuringDrop(
    postMessage: AgentRestClient['postMessage']
  ) {
    const { source, status } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: source
    })
    session.start()
    status(true)
    status(false)
    return { session, status }
  }

  it('holds a new-chat send until the socket reconnects', async () => {
    const postMessage = vi
      .fn<AgentRestClient['postMessage']>()
      .mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-0' })
    const { session, status } = await newChatDuringDrop(postMessage)

    const sending = session.sendMessage('hello')
    await vi.advanceTimersByTimeAsync(20_000)
    expect(postMessage).not.toHaveBeenCalled()
    status(true)

    expect(await sending).toBe(true)
    expect(postMessage).toHaveBeenCalledExactlyOnceWith(
      'new',
      expect.objectContaining({ content: 'hello' })
    )
    expect(session.entries.value.at(-1)).not.toHaveProperty('pending.failure')
    session.stop()
  })

  it('keeps a held send retryable when the panel closes before reconnect', async () => {
    const postMessage = vi.fn<AgentRestClient['postMessage']>()
    const { session } = await newChatDuringDrop(postMessage)

    const sending = session.sendMessage(
      'hello',
      undefined,
      undefined,
      undefined,
      undefined,
      'cm-closed'
    )
    await vi.advanceTimersByTimeAsync(0)
    session.stop()

    expect(await sending).toBe(false)
    expect(postMessage).not.toHaveBeenCalled()
    expect(
      useAgentConversationStore().getPendingSend('cm-closed')
    ).toMatchObject({
      status: 'failed',
      failure: { kind: 'network', retryable: true }
    })
  })

  it('leaves a retryable failure when a held new-chat send times out', async () => {
    const postMessage = vi.fn<AgentRestClient['postMessage']>()
    const { session } = await newChatDuringDrop(postMessage)

    const sending = session.sendMessage('hello')
    await vi.advanceTimersByTimeAsync(60_000)

    expect(await sending).toBe(false)
    expect(postMessage).not.toHaveBeenCalled()
    expect(reportError).toHaveBeenCalledWith(expect.any(Error), {
      surface: 'agent',
      errorType: 'failure_sending_agent_turn_reconnect_timeout'
    })
    session.stop()
  })

  it('does not hold a send when the socket was never live', async () => {
    const postMessage = vi
      .fn<AgentRestClient['postMessage']>()
      .mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-0' })
    const { source, status } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: source
    })
    session.start()
    status(false)
    status(false)

    const sending = session.sendMessage('hello')
    await vi.advanceTimersByTimeAsync(0)

    expect(postMessage).toHaveBeenCalledOnce()
    expect(await sending).toBe(true)
    session.stop()
  })

  it('still holds an existing-chat send when the socket was never live', async () => {
    const postMessage = vi
      .fn<AgentRestClient['postMessage']>()
      .mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-0' })
    const { source, emit, status } = fakeEvents()
    const session = useAgentSession({
      rest: fakeRest({ postMessage }),
      events: source
    })
    session.start()
    status(false)
    status(false)
    expect(await session.sendMessage('first')).toBe(true)
    emit(done('msg-0'))

    const sending = sendHeld(session)
    await vi.advanceTimersByTimeAsync(60_000)

    expect(await sending).toBe(false)
    expect(postMessage).toHaveBeenCalledOnce()
    expect(
      useAgentConversationStore().getPendingSend('cm-restart')
    ).toMatchObject({
      status: 'failed',
      failure: { kind: 'network', retryable: true }
    })
    session.stop()
  })

  it('does not hold cloud sends', async () => {
    const postMessage = vi
      .fn<AgentRestClient['postMessage']>()
      .mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-0' })
      .mockResolvedValueOnce({ thread_id: 'th-1', message_id: 'msg-1' })
    distribution.isCloud = true
    const { session, status } = await sessionInThread({ postMessage })

    status(false)
    expect(await sendHeld(session)).toBe(true)
    expect(postMessage).toHaveBeenCalledTimes(2)
    session.stop()
  })
})
