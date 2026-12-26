import { zJobDetail } from '@comfyorg/api-client/jobTypes'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import { reportError } from '@comfyorg/telemetry/reportError'
import { defineStore } from 'pinia'
import {
  computed,
  effectScope,
  onScopeDispose,
  shallowReactive,
  shallowRef,
  toRefs,
  watch,
} from 'vue'
import { z } from 'zod'

import {
  getGraphLoadGeneration,
  isGraphLoading,
} from '@/core/graph/graphLoadState'
import { t } from '@/i18n'
import { graphNodeEvents } from '@/lib/litegraph/src/graphNodeEvents'
import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { isEmbeddedChatNode } from '@/platform/workflow/execution/embeddedChatNode'
import { api } from '@/scripts/api'
import { useApp } from '@/scripts/appInstance'
import { useLinkStore } from '@/stores/linkStore'
import { useNodeDataStore } from '@/stores/nodeDataStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import type { QueuePromptOptions } from '@/types/comfy'
import {
  getExecutionIdByNode,
  getNodeByExecutionId,
  getNodeByState,
} from '@/utils/graphTraversalUtil'
import { createUuidv4 } from '@/utils/uuid'

import { chatTurn, connectChat } from './chatGraph'
import type { ChatMessage, ChatWaiter } from './chatSchema'
import {
  zChatHistoryMessage,
  zChatInputClosed,
  zChatMessage,
  zChatMetadata,
  zChatWaiter,
  zSavedChatState,
} from './chatSchema'
import type { TranscriptMessage } from './chatTranscript'
import {
  assistantPreview,
  restoreMessages,
  upsertMessage,
} from './chatTranscript'

type SubmissionOutcome = Parameters<
  NonNullable<QueuePromptOptions['submission']>['settle']
>[0]
type DraftRevision = { text: string; revision: number }
type ChatRun =
  | { phase: 'idle' | 'loading' }
  | { phase: 'queueing'; promptId: string }
  | {
      phase: 'turn'
      promptId: string
      nodeId: NodeExecutionId
      filename: string
      metadata: string
      generatorId: string
      thinking: boolean
      submission: 'pending' | 'unknown' | 'accepted'
      stopping: boolean
      waiter: ChatWaiter | null
      seen: ReadonlySet<string>
      initial: DraftRevision | null
      receivedReply: boolean
    }

type ChatSession = {
  messages: TranscriptMessage[]
  draft: string
  error: string
  run: ChatRun
}

type Turn = Extract<ChatRun, { phase: 'turn' }>
type ChatSnapshot = {
  filename: string
  metadata: z.infer<typeof zChatMetadata>
}
const zJobState = zJobDetail.pick({ status: true, outputs: true })

export type ChatController = ReturnType<typeof createChatSession>['controller']

export const useChatSessionStore = defineStore('embeddedChatSessions', () => {
  const nodes = useNodeDataStore()
  const effects = effectScope()
  const sessions = shallowReactive(
    new Map<WidgetId, { controller: ChatController; dispose: () => void }>(),
  )
  const prompts = new Map<
    string,
    ReturnType<typeof createChatSession>['protocol']
  >()
  const abandonedPrompts = new Set<string>()
  const cancelingAbandoned = new Set<string>()
  const listeners = new AbortController()
  let executingPromptId: string | undefined
  let connection = 0

  async function cancelAbandoned(promptId: string) {
    if (cancelingAbandoned.has(promptId)) return
    cancelingAbandoned.add(promptId)
    try {
      if ((await api.cancelJob(promptId))?.cancelled)
        abandonedPrompts.delete(promptId)
    } catch (problem) {
      reportError(problem, { surface: 'graph', errorType: 'chat_stop_failed' })
    } finally {
      cancelingAbandoned.delete(promptId)
    }
  }

  function waiting(waiter: ChatWaiter) {
    if (abandonedPrompts.has(waiter.prompt_id)) {
      void cancelAbandoned(waiter.prompt_id)
      return
    }
    prompts.get(waiter.prompt_id)?.waiting(waiter)
  }

  function reconcileAbandonedWaiters(waiters: ChatWaiter[]) {
    for (const { prompt_id } of waiters) {
      if (abandonedPrompts.has(prompt_id)) void cancelAbandoned(prompt_id)
    }
  }

  async function resume(promptId?: string) {
    if ((!prompts.size && !abandonedPrompts.size) || !api.clientId) return
    const requestedConnection = connection
    const turns = [...prompts].flatMap(([id, protocol]) => {
      if (promptId && id !== promptId) return []
      const turn = protocol.activeTurn()
      return turn ? [{ protocol, turn }] : []
    })
    const result = await chatRequest(
      `/chat/waiting?client_id=${encodeURIComponent(api.clientId)}`,
      async (response) => z.array(zChatWaiter).parse(await response.json()),
    )
    if (connection !== requestedConnection) return
    if (!result.ok) {
      for (const { protocol, turn } of turns)
        protocol.resumeFailed(turn.promptId, result.error)
      return
    }
    const waiters = new Map(
      result.data.map((waiter) => [waiter.prompt_id, waiter]),
    )
    reconcileAbandonedWaiters(result.data)
    for (const { protocol, turn } of turns)
      void protocol.reconcileWaiterSnapshot(turn, waiters.get(turn.promptId))
  }

  const options = { signal: listeners.signal }
  graphNodeEvents.addEventListener(
    'node:attached',
    ({ detail: { node } }) => {
      const root = node.graph?.rootGraph
      if (
        node.comfyClass === 'Chat' &&
        root &&
        !isGraphLoading(root) &&
        !useApp().configuringGraph
      )
        attachNode(node)
    },
    options,
  )
  api.addCustomEventListener(
    'chat.waiting',
    ({ detail }) => {
      const result = zChatWaiter.safeParse(detail)
      if (result.success) waiting(result.data)
    },
    options,
  )
  api.addCustomEventListener(
    'chat.input_closed',
    ({ detail }) => {
      const result = zChatInputClosed.safeParse(detail)
      if (result.success)
        prompts.get(result.data.prompt_id)?.inputClosed(result.data)
    },
    options,
  )
  api.addCustomEventListener(
    'chat.output',
    ({ detail }) => {
      const result = zChatMessage.safeParse(detail)
      if (result.success)
        prompts.get(result.data.prompt_id)?.output(result.data)
    },
    options,
  )
  api.addEventListener(
    'executed',
    ({ detail }) => {
      const protocol = prompts.get(detail.prompt_id)
      if (
        !protocol ||
        protocol.activeTurn()?.nodeId !==
          String(detail.display_node || detail.node)
      )
        return
      protocol.executed(detail.output)
    },
    options,
  )
  api.addEventListener(
    'execution_start',
    ({ detail }) => {
      executingPromptId = detail.prompt_id
    },
    options,
  )
  api.addEventListener(
    'progress_text',
    ({ detail }) => {
      const promptId = detail.prompt_id ?? executingPromptId
      if (promptId)
        prompts
          .get(promptId)
          ?.preview(promptId, String(detail.nodeId), detail.text)
    },
    options,
  )
  for (const type of [
    'execution_success',
    'execution_interrupted',
    'execution_error',
  ] as const)
    api.addEventListener(
      type,
      ({ detail }) => {
        const promptId = detail.prompt_id
        abandonedPrompts.delete(promptId)
        if (executingPromptId === promptId) executingPromptId = undefined
        const protocol = prompts.get(promptId)
        void protocol?.finish(
          promptId,
          type === 'execution_error' ? t('chat.executionFailed') : '',
          type === 'execution_success' && !protocol.activeTurn()?.receivedReply,
        )
      },
      options,
    )
  api.addEventListener(
    'reconnecting',
    () => {
      executingPromptId = undefined
      connection++
    },
    options,
  )
  api.addEventListener('reconnected', () => void resume(), options)
  api.addEventListener(
    'status',
    () => {
      for (const protocol of prompts.values()) protocol.reconcileStatus()
    },
    options,
  )

  function getSession(rootId: string, nodeId: NodeId) {
    return sessions.get(widgetId(rootId, nodeId, 'conversation'))?.controller
  }

  function attachNode(node: LGraphNode) {
    if (node.comfyClass !== 'Chat' || !isEmbeddedChatNode(node.comfyClass))
      return
    const root = node.graph?.rootGraph
    if (!root) return
    const session = openSession(root, node.id)
    if (!session) return
    session.seedDraft(connectChat(node))
    void session.loadHistory(true)
    void session.refreshFiles()
  }

  function openSession(root: LGraph, nodeId: NodeId) {
    const id = widgetId(root.id, nodeId, 'conversation')
    const existing = sessions.get(id)
    if (existing) return existing.controller

    return effects.run(() => {
      const owner = () => nodes.getNode(root.id, nodeId)
      if (!owner()) return
      const { controller, dispose, protocol } = createChatSession(
        root,
        nodeId,
        {
          claim: (promptId) => prompts.set(promptId, protocol),
          release: (promptId) => prompts.delete(promptId),
          abandon: (promptId) => abandonedPrompts.add(promptId),
          isExecuting: (promptId) => executingPromptId === promptId,
          resume,
        },
      )
      const stopWatchingOwner = watch(owner, () => close(), { flush: 'sync' })
      function close() {
        stopWatchingOwner()
        dispose()
        sessions.delete(id)
      }
      sessions.set(id, { controller, dispose: close })
      return controller
    })
  }

  onScopeDispose(() => {
    for (const session of sessions.values()) session.dispose()
    listeners.abort()
    connection++
    prompts.clear()
    abandonedPrompts.clear()
  })

  return { getSession, attachNode }
})

async function chatRequest<T>(
  path: string,
  read: (response: Response) => Promise<T>,
  options?: RequestInit,
) {
  try {
    const response = await api.fetchApi(path, options)
    if (!response.ok)
      return {
        ok: false,
        error: new Error(`${path.split('?')[0]}: ${response.status}`),
      } as const
    return { ok: true, data: await read(response) } as const
  } catch (error) {
    return { ok: false, error } as const
  }
}

function postChat(path: string, body: object) {
  return chatRequest(path, async () => undefined, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function createChatSession(
  root: LGraph,
  nodeId: NodeId,
  prompts: {
    claim: (promptId: string) => void
    release: (promptId: string) => void
    abandon: (promptId: string) => void
    isExecuting: (promptId: string) => boolean
    resume: (promptId: string) => Promise<void>
  },
) {
  const app = useApp()
  const rootId = root.id
  const nodes = useNodeDataStore()
  const links = useLinkStore()
  const widgets = useWidgetValueStore()
  const filenameId = widgetId(rootId, nodeId, 'filename')
  const metadataId = widgetId(rootId, nodeId, 'metadata')
  const files = shallowRef<ChatSnapshot[]>([])
  let filesRequest = 0
  const session = shallowReactive<ChatSession>({
    messages: [],
    draft: '',
    error: '',
    run: { phase: 'idle' },
  })
  const { messages, error, run } = toRefs(session)
  let draftRevision = 0
  const draft = computed({
    get: () => session.draft,
    set: (text: string) => {
      if (text === session.draft) return
      draftRevision++
      session.draft = text
    },
  })
  const pendingAnswer = shallowRef<{
    draft: DraftRevision
    waiter: ChatWaiter
  }>()
  let detached = false
  function activeTurn() {
    const current = run.value
    return current.phase === 'turn' ? current : undefined
  }
  function turnFor(promptId: string) {
    const current = activeTurn()
    return current?.promptId === promptId ? current : undefined
  }
  let historyFilename: string | null = null
  let historyRequest = 0
  let reconcilingPromptId: string | undefined
  let jobLookup: string | undefined

  function reportFailure(
    problem: unknown,
    message: string,
    errorType: `chat_${string}`,
  ) {
    error.value = message
    reportError(problem, { surface: 'graph', errorType })
  }

  function liveNode() {
    const state = nodes.getNode(rootId, nodeId)
    return state && getNodeByState(root, state)
  }

  function filename() {
    const value = widgets.getWidget(filenameId)?.value
    return typeof value === 'string' ? value : ''
  }

  function metadataText() {
    const value = widgets.getWidget(metadataId)?.value
    return typeof value === 'string' ? value : '{}'
  }
  const conversationMetadata = computed(() => {
    try {
      const result = zChatMetadata.safeParse(JSON.parse(metadataText()))
      return result.success ? result.data : undefined
    } catch {
      return undefined
    }
  })
  const conversationName = computed(
    () => conversationMetadata.value?.conversation_name ?? 'chat-001',
  )
  const conversations = computed(() => {
    const latest = new Map<string, ChatSnapshot>()
    for (const snapshot of files.value) {
      const name = snapshot.metadata.conversation_name
      const previous = latest.get(name)
      if (
        !previous ||
        snapshot.metadata.message_index > previous.metadata.message_index
      )
        latest.set(name, snapshot)
    }
    return latest
  })
  const chatNames = computed(() =>
    [...new Set([conversationName.value, ...conversations.value.keys()])]
      .filter(Boolean)
      .sort(),
  )
  const nextChatName = computed(() => {
    const counters = chatNames.value.map((name) =>
      Number(/^chat-(\d+)$/.exec(name)?.[1] ?? 0),
    )
    return `chat-${String(Math.max(0, ...counters) + 1).padStart(3, '0')}`
  })

  function selectSnapshot({ filename, metadata }: ChatSnapshot) {
    root.beforeChange()
    widgets.setValue(metadataId, JSON.stringify(metadata))
    widgets.setValue(filenameId, filename)
    root.afterChange()
  }

  function selectChat(name: string) {
    if (detached || run.value.phase !== 'idle') return
    const snapshot = conversations.value.get(name)
    if (!snapshot) return
    selectSnapshot(snapshot)
    draft.value = ''
  }

  async function refreshFiles() {
    const request = ++filesRequest
    const result = await chatRequest('/chat/files', async (response) => {
      const entries = z
        .array(z.tuple([z.string(), z.unknown()]))
        .parse(await response.json())
      return entries.flatMap(([filename, metadata]) => {
        const parsed = zChatMetadata.safeParse(metadata)
        return parsed.success ? [{ filename, metadata: parsed.data }] : []
      })
    })
    if (detached || request !== filesRequest) return
    if (!result.ok) {
      reportFailure(
        result.error,
        t('chat.historyFailed'),
        'chat_loading_history',
      )
      return
    }
    files.value = result.data
    if (!conversationMetadata.value && canLoadHistory() && filename()) {
      const snapshot = files.value.find((file) => file.filename === filename())
      if (snapshot) selectSnapshot(snapshot)
    }
  }

  function createChat(name: string) {
    if (detached || run.value.phase !== 'idle' || !name.trim()) return
    if (conversations.value.has(name)) {
      error.value = t('chat.nameExists')
      return
    }
    selectSnapshot({
      filename: '',
      metadata: { conversation_name: name, message_index: 0 },
    })
    historyRequest++
    restoreHistory('', [])
    draft.value = ''
    error.value = ''
  }

  function thinking(generatorId: string) {
    return !!getNodeByExecutionId(root, generatorId)?.widgets?.find(
      ({ name }) => name === 'thinking',
    )?.value
  }

  const canSend = computed(
    () =>
      !!draft.value.trim() &&
      !pendingAnswer.value &&
      (run.value.phase === 'idle' ||
        (run.value.phase === 'turn' &&
          !!run.value.waiter &&
          !run.value.stopping)),
  )
  const status = computed(() => {
    if (error.value) return error.value
    switch (run.value.phase) {
      case 'loading':
        return t('chat.loading')
      case 'queueing':
        return t('chat.running')
      case 'turn':
        if (run.value.submission === 'unknown') return t('chat.queueUnknown')
        return run.value.waiter ? t('chat.yourTurn') : t('chat.running')
      default:
        return t('chat.oneTurn')
    }
  })

  function canLoadHistory() {
    return (
      !detached && (run.value.phase === 'idle' || run.value.phase === 'loading')
    )
  }

  async function loadHistory(force = false) {
    if (!canLoadHistory()) return
    const name = filename()
    if (!force && historyFilename === name) return
    if (!name) {
      historyRequest++
      restoreHistory('', [])
      run.value = { phase: 'idle' }
      return
    }
    const request = ++historyRequest
    if (historyFilename !== name) {
      messages.value = []
      historyFilename = null
    }
    run.value = { phase: 'loading' }
    const result = await chatRequest(
      `/chat/history?filename=${encodeURIComponent(name)}`,
      async (response) =>
        z.array(zChatHistoryMessage).parse(await response.json()),
    )
    if (request !== historyRequest) return
    run.value = { phase: 'idle' }
    if (!result.ok) {
      reportFailure(
        result.error,
        t('chat.historyFailed'),
        'chat_loading_history',
      )
      return
    }
    if (name === filename()) {
      if (error.value === t('chat.historyFailed')) error.value = ''
      restoreHistory(name, result.data)
    }
  }

  function restoreHistory(
    name: string,
    history: Parameters<typeof restoreMessages>[0],
  ) {
    messages.value = restoreMessages(
      history,
      historyFilename === name ? messages.value : [],
    )
    historyFilename = name
  }

  function output(message: ChatMessage, isPreview = false) {
    const current = activeTurn()
    if (
      detached ||
      message.node_id !== current?.nodeId ||
      message.prompt_id !== current.promptId
    )
      return
    confirmUserEcho(message)
    messages.value = upsertMessage(messages.value, message)
    if (!isPreview && message.kind === 'assistant' && !current.receivedReply)
      run.value = { ...current, submission: 'accepted', receivedReply: true }
  }

  function executed(value: unknown) {
    const result = z
      .object({
        chat: z.array(zChatMessage).optional(),
        files: z.array(zSavedChatState).optional(),
      })
      .safeParse(value)
    if (!result.success) return
    result.data.chat?.forEach((message) => output(message))
    const current = activeTurn()
    const saved = result.data.files?.at(-1)
    if (
      !current ||
      !saved ||
      detached ||
      filename() !== current.filename ||
      metadataText() !== current.metadata
    )
      return
    const snapshot = {
      metadata: saved.metadata,
      filename: `${saved.subfolder ? `${saved.subfolder}/` : ''}${saved.filename} [${saved.type}]`,
    }
    filesRequest++
    files.value = [...files.value, snapshot]
    selectSnapshot(snapshot)
  }

  function confirmUserEcho(message: ChatMessage) {
    const answer = pendingAnswer.value
    if (
      answer?.waiter.prompt_id === message.prompt_id &&
      message.kind === 'user' &&
      message.text === answer.draft.text
    )
      acceptAnswer(answer)
  }

  function finish(promptId: string, message = '', refreshHistory = false) {
    if (activeTurn()?.promptId !== promptId) return
    prompts.release(promptId)
    reconcilingPromptId = undefined
    run.value = { phase: 'idle' }
    if (detached) return
    error.value = message
    return loadHistory(refreshHistory)
  }

  async function submitWaiting(submittedDraft: DraftRevision) {
    const current = activeTurn()
    if (!current?.waiter || pendingAnswer.value || current.stopping) return
    const waiter = current.waiter
    const answer = { draft: submittedDraft, waiter }
    pendingAnswer.value = answer
    run.value = { ...current, initial: null }
    const result = await postChat('/chat/input', {
      prompt_id: waiter.prompt_id,
      request_id: waiter.request_id,
      client_id: api.clientId,
      text: submittedDraft.text,
    })
    if (pendingAnswer.value !== answer) return
    if (result.ok) acceptAnswer(answer)
    else {
      pendingAnswer.value = undefined
      if (!detached)
        reportFailure(result.error, t('chat.sendFailed'), 'chat_sending_answer')
    }
  }

  function acceptAnswer(answer: NonNullable<typeof pendingAnswer.value>) {
    pendingAnswer.value = undefined
    if (draftRevision === answer.draft.revision) draft.value = ''
    const current = turnFor(answer.waiter.prompt_id)
    if (current?.waiter?.request_id === answer.waiter.request_id)
      run.value = { ...current, waiter: null }
  }

  async function send() {
    if (detached || !canSend.value) return
    const submittedDraft = { text: draft.value, revision: draftRevision }
    error.value = ''
    if (run.value.phase === 'turn') return submitWaiting(submittedDraft)
    const node = liveNode()
    if (!node) return
    const graph = root
    const generation = getGraphLoadGeneration(graph)
    const name = filename()
    const metadata = metadataText()
    const promptId = createUuidv4()
    const canPrepare = () =>
      app.rootGraph === graph &&
      getGraphLoadGeneration(graph) === generation &&
      !detached
    run.value = { phase: 'queueing', promptId }
    try {
      connectChat(node)
      const nodeId = getExecutionIdByNode(root, node)
      if (!nodeId) {
        error.value = t('chat.queueFailed')
        run.value = { phase: 'idle' }
        return
      }
      const outcome = await new Promise<SubmissionOutcome>(
        (resolve, reject) => {
          void app
            .queuePrompt(0, 1, {
              queueNodeIds: [nodeId],
              submission: {
                promptId,
                prepare(output) {
                  if (
                    !canPrepare() ||
                    name !== filename() ||
                    metadata !== metadataText()
                  )
                    return
                  const turn = chatTurn(output, nodeId)
                  if (!turn.ok) {
                    error.value = t(
                      turn.reason === 'generator'
                        ? 'chat.connectGenerator'
                        : 'chat.connectInput',
                    )
                    return
                  }
                  run.value = {
                    phase: 'turn',
                    promptId,
                    nodeId,
                    filename: name,
                    metadata,
                    generatorId: turn.generatorId,
                    thinking: thinking(turn.generatorId),
                    submission: 'pending',
                    stopping: false,
                    waiter: null,
                    seen: new Set(),
                    initial: submittedDraft,
                    receivedReply: false,
                  }
                  prompts.claim(promptId)
                  return {
                    ...turn.output,
                    [nodeId]: {
                      ...turn.output[nodeId],
                      inputs: {
                        ...turn.output[nodeId].inputs,
                        metadata: JSON.stringify({
                          ...conversationMetadata.value,
                          conversation_name: conversationName.value,
                          message_index:
                            (conversationMetadata.value?.message_index ?? 0) +
                            1,
                        }),
                      },
                    },
                  }
                },
                settle: resolve,
              },
            })
            .catch(reject)
        },
      )
      settleSubmission(promptId, outcome)
    } catch (problem) {
      prompts.release(promptId)
      reportFailure(problem, t('chat.queueFailed'), 'chat_queueing_turn')
      run.value = { phase: 'idle' }
    }
  }

  function settleSubmission(promptId: string, outcome: SubmissionOutcome) {
    const current = run.value
    if (!('promptId' in current) || current.promptId !== promptId) return
    if (current.phase === 'queueing' || outcome === 'rejected') {
      rejectSubmission(promptId)
    } else {
      run.value = {
        ...current,
        submission: current.submission === 'accepted' ? 'accepted' : outcome,
      }
      if (detached) void stop()
      else if (outcome === 'unknown') void prompts.resume(promptId)
    }
  }

  function rejectSubmission(promptId: string) {
    prompts.release(promptId)
    run.value = { phase: 'idle' }
    if (detached) return
    error.value ||= t('chat.queueFailed')
    void loadHistory()
  }

  function turnForWaiter(waiter: ChatWaiter) {
    const current = turnFor(waiter.prompt_id)
    if (
      current?.nodeId === waiter.node_id &&
      current.filename === waiter.filename &&
      current.generatorId === waiter.generator_node_id
    )
      return current
  }

  function waiting(waiter: ChatWaiter) {
    const current = turnForWaiter(waiter)
    if (!current) return
    if (detached) {
      run.value = { ...current, submission: 'accepted' }
      void stop()
      return
    }
    if (current.seen.has(waiter.request_id)) return
    reconcilingPromptId = undefined
    historyRequest++
    restoreHistory(waiter.filename, waiter.history)
    run.value = {
      ...current,
      submission: 'accepted',
      waiter,
      seen: new Set([...current.seen, waiter.request_id]),
    }
    if (current.initial !== null) void submitWaiting(current.initial)
  }

  function resumeFailed(promptId: string, error: unknown) {
    if (turnFor(promptId) && !detached)
      reportFailure(error, t('chat.resumeFailed'), 'chat_resuming_turn')
  }

  async function reconcileWaiterSnapshot(
    current: Turn,
    waiter: ChatWaiter | undefined,
  ) {
    const updated = turnFor(current.promptId)
    if (!updated || updated.waiter !== current.waiter) return
    if (waiter && turnForWaiter(waiter)) return waiting(waiter)
    if (current.waiter) run.value = { ...updated, waiter: null }
    reconcilingPromptId = updated.promptId
    await reconcileJob(updated.promptId)
  }

  function reconcileStatus() {
    if (reconcilingPromptId) void reconcileJob(reconcilingPromptId)
  }

  async function applyJobResponse(
    promptId: string,
    response: Response,
    missingIsTerminal: boolean,
  ) {
    if (response.status === 404) {
      if (missingIsTerminal && reconcilingPromptId === promptId)
        await finish(promptId, '', true)
      return
    }
    if (!response.ok)
      return resumeFailed(
        promptId,
        new Error(`Chat job lookup: ${response.status}`),
      )
    const { status, outputs } = zJobState.parse(await response.json())
    const current = turnFor(promptId)
    if (status === 'completed' && current) executed(outputs?.[current.nodeId])
    switch (status) {
      case 'completed':
      case 'cancelled':
        return finish(promptId, '', true)
      case 'failed':
        return finish(promptId, t('chat.executionFailed'), true)
    }
  }

  async function reconcileJob(promptId: string) {
    if (jobLookup === promptId) return
    const missingIsTerminal =
      reconcilingPromptId === promptId &&
      turnFor(promptId)?.submission === 'accepted'
    jobLookup = promptId
    try {
      const response = await api.fetchApi(
        `/jobs/${encodeURIComponent(promptId)}`,
      )
      await applyJobResponse(promptId, response, missingIsTerminal)
    } catch (problem) {
      resumeFailed(promptId, problem)
    } finally {
      if (jobLookup === promptId) jobLookup = undefined
    }
  }

  async function stop() {
    const current = activeTurn()
    if (!current || current.submission === 'pending' || current.stopping) return
    run.value = { ...current, stopping: true }
    let canceled: boolean | undefined
    try {
      const result = await api.cancelJob(current.promptId)
      canceled = result?.cancelled
      await settleCancellation(current.promptId, canceled)
    } catch (problem) {
      if (turnFor(current.promptId))
        reportFailure(problem, t('chat.stopFailed'), 'chat_stopping_turn')
    } finally {
      finishStopping(current.promptId, canceled === false)
    }
  }

  function finishStopping(promptId: string, refused: boolean) {
    const current = turnFor(promptId)
    if (!current) return
    run.value = { ...current, stopping: false }
    if (refused && !detached && current.initial)
      void submitWaiting(current.initial)
  }

  async function settleCancellation(
    promptId: string,
    canceled: boolean | undefined,
  ) {
    const current = turnFor(promptId)
    if (!current) return
    if (canceled === undefined)
      return reportFailure(
        new Error('Chat cancellation failed'),
        t('chat.stopFailed'),
        'chat_stopping_turn',
      )
    if (!canceled) return settleUnconfirmedStop(current)
    if (!prompts.isExecuting(promptId) && !current.seen.size)
      return finish(promptId)
    return reconcileJob(promptId)
  }

  function canAbandonUnconfirmedTurn(turn: Turn) {
    return turn.submission === 'unknown' && !detached
  }

  async function settleUnconfirmedStop(turn: Turn) {
    if (!canAbandonUnconfirmedTurn(turn)) return reconcileJob(turn.promptId)
    const { promptId } = turn
    const job = await api.fetchApi(`/jobs/${encodeURIComponent(promptId)}`)
    const current = turnFor(promptId)
    if (!current) return
    if (job.status !== 404 || !canAbandonUnconfirmedTurn(current))
      return reconcileJob(promptId)
    prompts.abandon(promptId)
    await finish(promptId)
  }

  function reset() {
    if (detached || run.value.phase !== 'idle') return
    selectSnapshot({
      filename: '',
      metadata: {
        ...conversationMetadata.value,
        conversation_name: conversationName.value,
        message_index: conversationMetadata.value?.message_index ?? 0,
      },
    })
    historyRequest++
    restoreHistory('', [])
    draft.value = ''
    error.value = ''
  }

  function inputClosed(detail: z.infer<typeof zChatInputClosed>) {
    const current = turnFor(detail.prompt_id)
    if (current?.nodeId !== detail.node_id) return
    run.value = {
      ...current,
      seen: new Set([...current.seen, detail.request_id]),
      waiter:
        current.waiter?.request_id === detail.request_id
          ? null
          : current.waiter,
    }
  }

  function preview(promptId: string, generatorId: string, rawText: string) {
    const current = turnFor(promptId)
    if (!current || generatorId !== current.generatorId) return
    const text = assistantPreview(rawText, { thinking: current.thinking })
    if (text)
      output(
        {
          node_id: current.nodeId,
          prompt_id: promptId,
          message_id: `${promptId}:${current.nodeId}:assistant:0`,
          kind: 'assistant',
          text,
          replacements: [],
        },
        true,
      )
  }
  function seedDraft(value: string) {
    if (!draft.value) draft.value = value
  }
  const stopWatchingFilename = watch(filename, () => {
    if (!app.configuringGraph) void loadHistory(true)
  })
  const stopWatchingLink = watch(
    () => {
      const node = liveNode()
      if (node?.graph)
        return links.getInputSlotLink(
          graphScopeOf(node.graph),
          nodeId,
          node.findInputSlot('text'),
        )
    },
    () => {
      const node = liveNode()
      if (node?.graph && !app.configuringGraph) seedDraft(connectChat(node))
    },
  )
  function dispose() {
    stopWatchingFilename()
    stopWatchingLink()
    detached = true
    historyRequest++
    filesRequest++
    const current = activeTurn()
    if (current && current.submission !== 'pending') void stop()
  }
  const controller = {
    identity: Symbol(),
    messages,
    draft,
    run,
    error,
    status,
    canSend,
    filename,
    conversationName,
    chatNames,
    nextChatName,
    selectChat,
    createChat,
    refreshFiles,
    send,
    stop,
    reset,
    loadHistory,
    seedDraft,
  }
  const protocol = {
    activeTurn,
    finish,
    inputClosed,
    output,
    executed,
    preview,
    reconcileStatus,
    reconcileWaiterSnapshot,
    resumeFailed,
    waiting,
  }
  return { controller, dispose, protocol }
}
