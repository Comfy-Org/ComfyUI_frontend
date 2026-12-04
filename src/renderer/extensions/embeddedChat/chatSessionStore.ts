import { defineStore } from 'pinia'
import {
  computed,
  effectScope,
  onScopeDispose,
  shallowReactive,
  shallowRef,
  toRefs,
  watch
} from 'vue'
import { z } from 'zod'

import type { NodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import { reportError } from '@comfyorg/telemetry/reportError'
import { getGraphLoadGeneration } from '@/core/graph/graphLoadState'
import { t } from '@/i18n'
import type { LGraph } from '@/lib/litegraph/src/litegraph'
import { api } from '@/scripts/api'
import { useApp } from '@/scripts/appInstance'
import { useLinkStore } from '@/stores/linkStore'
import { useNodeDataStore } from '@/stores/nodeDataStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import {
  getExecutionIdByNode,
  getNodeByExecutionId,
  getNodeByState
} from '@/utils/graphTraversalUtil'
import { createUuidv4 } from '@/utils/uuid'
import type { QueuePromptOptions } from '@/types/comfy'

import { chatTurn, connectChat } from './chatGraph'
import type { ChatMessage, ChatWaiter } from './chatSchema'
import {
  zChatHistoryMessage,
  zChatInputClosed,
  zChatMessage,
  zChatWaiter
} from './chatSchema'
import type { TranscriptMessage } from './chatTranscript'
import {
  assistantPreview,
  restoreMessages,
  upsertMessage
} from './chatTranscript'

type SubmissionOutcome = Parameters<
  NonNullable<QueuePromptOptions['submission']>['settle']
>[0]
type DraftRevision = { text: string; revision: number }
type ChatRun =
  | { phase: 'idle' | 'loading' | 'resetting' }
  | { phase: 'queueing'; promptId: string }
  | {
      phase: 'turn'
      promptId: string
      nodeId: NodeExecutionId
      filename: string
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

export type ChatController = ReturnType<typeof createChatSession>['controller']

export const useChatSessionStore = defineStore('embeddedChatSessions', () => {
  const nodes = useNodeDataStore()
  const effects = effectScope()
  const sessions = shallowReactive(
    new Map<WidgetId, { controller: ChatController; dispose: () => void }>()
  )

  function getSession(rootId: string, nodeId: NodeId) {
    return sessions.get(widgetId(rootId, nodeId, 'conversation'))?.controller
  }

  function openSession(root: LGraph, nodeId: NodeId) {
    const id = widgetId(root.id, nodeId, 'conversation')
    const existing = sessions.get(id)
    if (existing) return existing.controller

    return effects.run(() => {
      const owner = () => nodes.getNode(root.id, nodeId)
      if (!owner()) return
      const { controller, dispose } = createChatSession(root, nodeId)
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
  })

  return { getSession, openSession }
})

async function chatRequest<T>(
  path: string,
  read: (response: Response) => Promise<T>,
  options?: RequestInit
) {
  try {
    const response = await api.fetchApi(path, options)
    if (!response.ok)
      return {
        ok: false,
        error: new Error(`${path.split('?')[0]}: ${response.status}`)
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
    body: JSON.stringify(body)
  })
}

function createChatSession(root: LGraph, nodeId: NodeId) {
  const app = useApp()
  const rootId = root.id
  const nodes = useNodeDataStore()
  const links = useLinkStore()
  const widgets = useWidgetValueStore()
  const filenameId = widgetId(rootId, nodeId, 'filename')
  const session = shallowReactive<ChatSession>({
    messages: [],
    draft: '',
    error: '',
    run: { phase: 'idle' }
  })
  const { messages, error, run } = toRefs(session)
  let draftRevision = 0
  const draft = computed({
    get: () => session.draft,
    set: (text: string) => {
      if (text === session.draft) return
      draftRevision++
      session.draft = text
    }
  })
  const pendingAnswer = shallowRef<{
    draft: DraftRevision
    waiter: ChatWaiter
  }>()
  const abandonedPrompts = new Set<string>()
  const cancellingAbandoned = new Set<string>()
  let detached = false
  function activeTurn() {
    const current = run.value
    return !listeners.signal.aborted && current.phase === 'turn'
      ? current
      : undefined
  }
  function turnFor(promptId: string) {
    const current = activeTurn()
    return current?.promptId === promptId ? current : undefined
  }
  type Turn = NonNullable<ReturnType<typeof activeTurn>>
  const listeners = new AbortController()
  let historyFilename: string | null = null
  let historyRequest = 0
  let executingPromptId: string | undefined
  let reconcilingPromptId: string | undefined

  function reportFailure(problem: unknown, message: string) {
    error.value = message
    reportError(problem, { surface: 'graph', errorType: 'chat_failure' })
  }

  function liveNode() {
    const state = nodes.getNode(rootId, nodeId)
    return state && getNodeByState(root, state)
  }

  function filename() {
    const value = widgets.getWidget(filenameId)?.value
    return typeof value === 'string' ? value : ''
  }

  function thinking(generatorId: string) {
    return !!getNodeByExecutionId(root, generatorId)?.widgets?.find(
      ({ name }) => name === 'thinking'
    )?.value
  }

  const canSend = computed(
    () =>
      !!draft.value.trim() &&
      !pendingAnswer.value &&
      (run.value.phase === 'idle' ||
        (run.value.phase === 'turn' &&
          !!run.value.waiter &&
          !run.value.stopping))
  )
  const status = computed(() => {
    if (error.value) return error.value
    switch (run.value.phase) {
      case 'loading':
        return t('chat.loading')
      case 'resetting':
        return t('chat.resetting')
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
    const request = ++historyRequest
    if (historyFilename !== name) {
      messages.value = []
      historyFilename = null
    }
    run.value = { phase: 'loading' }
    const result = await chatRequest(
      `/chat/history?filename=${encodeURIComponent(name)}`,
      async (response) =>
        z.array(zChatHistoryMessage).parse(await response.json())
    )
    if (request !== historyRequest) return
    run.value = { phase: 'idle' }
    if (!result.ok) {
      reportFailure(result.error, t('chat.historyFailed'))
      return
    }
    if (name === filename()) {
      if (error.value === t('chat.historyFailed')) error.value = ''
      restoreHistory(name, result.data)
    }
  }

  function restoreHistory(
    name: string,
    history: Parameters<typeof restoreMessages>[0]
  ) {
    messages.value = restoreMessages(
      history,
      historyFilename === name ? messages.value : []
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
    reconcilingPromptId = undefined
    if (detached) {
      listeners.abort()
      return
    }
    error.value = message
    run.value = { phase: 'idle' }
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
      text: submittedDraft.text
    })
    if (pendingAnswer.value !== answer) return
    if (result.ok) acceptAnswer(answer)
    else {
      pendingAnswer.value = undefined
      if (!detached) reportFailure(result.error, t('chat.sendFailed'))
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
                  if (!canPrepare() || name !== filename()) return
                  const turn = chatTurn(output, nodeId)
                  if (!turn.ok) {
                    error.value = t(
                      turn.reason === 'generator'
                        ? 'chat.connectGenerator'
                        : 'chat.connectInput'
                    )
                    return
                  }
                  run.value = {
                    phase: 'turn',
                    promptId,
                    nodeId,
                    filename: name,
                    generatorId: turn.generatorId,
                    thinking: thinking(turn.generatorId),
                    submission: 'pending',
                    stopping: false,
                    waiter: null,
                    seen: new Set(),
                    initial: submittedDraft,
                    receivedReply: false
                  }
                  return turn.output
                },
                settle: resolve
              }
            })
            .catch(reject)
        }
      )
      settleSubmission(promptId, outcome)
    } catch (problem) {
      reportFailure(problem, t('chat.queueFailed'))
      run.value = { phase: 'idle' }
    }
  }

  function settleSubmission(promptId: string, outcome: SubmissionOutcome) {
    if (listeners.signal.aborted) return
    const current = run.value
    if (!('promptId' in current) || current.promptId !== promptId) return
    if (current.phase === 'queueing' || outcome === 'rejected') {
      rejectSubmission()
    } else {
      run.value = {
        ...current,
        submission: current.submission === 'accepted' ? 'accepted' : outcome
      }
      if (detached) void stop()
      else if (outcome === 'unknown') void resume()
    }
  }

  function rejectSubmission() {
    if (detached) return listeners.abort()
    error.value ||= t('chat.queueFailed')
    run.value = { phase: 'idle' }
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
    if (abandonedPrompts.has(waiter.prompt_id)) {
      void cancelAbandoned(waiter.prompt_id)
      return
    }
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
      seen: new Set([...current.seen, waiter.request_id])
    }
    if (current.initial !== null) void submitWaiting(current.initial)
  }

  async function resume() {
    const current = activeTurn()
    if ((!current && !abandonedPrompts.size) || !api.clientId) return
    const result = await chatRequest(
      `/chat/waiting?client_id=${encodeURIComponent(api.clientId)}`,
      async (response) => z.array(zChatWaiter).parse(await response.json())
    )
    if (result.ok) {
      await reconcileWaiterSnapshot(current, result.data)
    } else {
      if (current && turnFor(current.promptId) && !detached)
        reportFailure(result.error, t('chat.resumeFailed'))
    }
  }

  async function reconcileWaiterSnapshot(
    current: Turn | undefined,
    snapshot: ChatWaiter[]
  ) {
    for (const waiter of snapshot) {
      if (abandonedPrompts.has(waiter.prompt_id))
        void cancelAbandoned(waiter.prompt_id)
    }
    if (!current) return
    const updated = turnFor(current.promptId)
    if (!updated) return
    const waiter = snapshot.find(
      (item) =>
        item.prompt_id === current.promptId && item.node_id === current.nodeId
    )
    if (waiter) return waiting(waiter)
    if (current.waiter && updated.waiter === current.waiter)
      run.value = { ...updated, waiter: null }
    if (detached) return stop()
    reconcilingPromptId = updated.promptId
    await reconcileJob(updated)
  }

  async function cancelAbandoned(promptId: string) {
    if (cancellingAbandoned.has(promptId)) return
    cancellingAbandoned.add(promptId)
    try {
      if ((await api.cancelJob(promptId))?.cancelled)
        abandonedPrompts.delete(promptId)
    } catch (problem) {
      reportError(problem, { surface: 'graph', errorType: 'chat_stop_failed' })
    } finally {
      cancellingAbandoned.delete(promptId)
    }
  }

  async function reconcileJob(current: Turn) {
    try {
      const job = await api.getJobDetail(current.promptId)
      if (!turnFor(current.promptId)) return
      if (job && ['completed', 'cancelled', 'failed'].includes(job.status)) {
        await finish(
          current.promptId,
          job.status === 'failed' ? t('chat.executionFailed') : '',
          true
        )
      }
    } catch (problem) {
      if (turnFor(current.promptId))
        reportFailure(problem, t('chat.resumeFailed'))
    }
  }

  async function stop() {
    const current = activeTurn()
    if (!current || current.submission === 'pending' || current.stopping) return
    run.value = { ...current, stopping: true }
    try {
      const result = await api.cancelJob(current.promptId)
      await settleCancellation(current.promptId, result?.cancelled)
    } catch (problem) {
      if (turnFor(current.promptId))
        reportFailure(problem, t('chat.stopFailed'))
    } finally {
      const updated = turnFor(current.promptId)
      if (updated) run.value = { ...updated, stopping: false }
    }
  }

  async function settleCancellation(
    promptId: string,
    cancelled: boolean | undefined
  ) {
    const current = turnFor(promptId)
    if (!current) return
    if (cancelled === undefined)
      return reportFailure(
        new Error('Chat cancellation failed'),
        t('chat.stopFailed')
      )
    if (!cancelled) return settleUnconfirmedStop(current)
    if (executingPromptId !== promptId && !current.seen.size)
      return finish(promptId)
    return reconcileJob(current)
  }

  function canAbandonUnconfirmedTurn(turn: Turn) {
    return turn.submission === 'unknown' && !detached
  }

  async function settleUnconfirmedStop(turn: Turn) {
    if (!canAbandonUnconfirmedTurn(turn)) return reconcileJob(turn)
    const { promptId } = turn
    const job = await api.fetchApi(`/jobs/${encodeURIComponent(promptId)}`)
    const current = turnFor(promptId)
    if (!current) return
    if (job.status !== 404 || !canAbandonUnconfirmedTurn(current))
      return reconcileJob(current)
    abandonedPrompts.add(promptId)
    await finish(promptId)
  }

  async function reset() {
    if (detached || run.value.phase !== 'idle') return
    const name = filename()
    const confirmedDraft = draft.value
    run.value = { phase: 'resetting' }
    error.value = ''
    const result = await postChat('/chat/reset', { filename: name })
    if (listeners.signal.aborted) return
    if (result.ok) {
      restoreHistory(name, [])
      if (draft.value === confirmedDraft) draft.value = ''
      historyRequest++
    } else {
      reportFailure(result.error, t('chat.resetFailed'))
    }
    run.value = { phase: 'idle' }
    if (name !== filename()) void loadHistory()
  }

  const options = { signal: listeners.signal }
  api.addCustomEventListener(
    'chat.waiting',
    ({ detail }) => {
      const result = zChatWaiter.safeParse(detail)
      if (result.success) waiting(result.data)
    },
    options
  )
  api.addCustomEventListener(
    'chat.input_closed',
    ({ detail }) => {
      const result = zChatInputClosed.safeParse(detail)
      const current = activeTurn()
      if (
        result.success &&
        current?.promptId === result.data.prompt_id &&
        current.nodeId === result.data.node_id
      )
        run.value = {
          ...current,
          seen: new Set([...current.seen, result.data.request_id]),
          waiter:
            current.waiter?.request_id === result.data.request_id
              ? null
              : current.waiter
        }
    },
    options
  )
  api.addCustomEventListener(
    'chat.output',
    ({ detail }) => {
      const result = zChatMessage.safeParse(detail)
      if (result.success) output(result.data)
    },
    options
  )
  api.addEventListener(
    'executed',
    ({ detail }) => {
      const current = turnFor(detail.prompt_id)
      if (current?.nodeId !== String(detail.display_node || detail.node)) return
      const result = z
        .object({ chat: z.array(zChatMessage) })
        .safeParse(detail.output)
      if (result.success) result.data.chat.forEach((message) => output(message))
    },
    options
  )
  api.addEventListener(
    'execution_start',
    ({ detail }) => {
      executingPromptId = detail.prompt_id
    },
    options
  )
  api.addEventListener(
    'progress_text',
    ({ detail }) => {
      const current = activeTurn()
      if (!current || String(detail.nodeId) !== current.generatorId) return
      if ((detail.prompt_id ?? executingPromptId) !== current.promptId) return
      const text = assistantPreview(detail.text, { thinking: current.thinking })
      if (text)
        output(
          {
            node_id: current.nodeId,
            prompt_id: current.promptId,
            message_id: `${current.promptId}:${current.nodeId}:assistant:0`,
            kind: 'assistant',
            text,
            replacements: []
          },
          true
        )
    },
    options
  )
  for (const type of [
    'execution_success',
    'execution_interrupted',
    'execution_error'
  ] as const)
    api.addEventListener(
      type,
      ({ detail }) => {
        abandonedPrompts.delete(detail.prompt_id)
        if (executingPromptId === detail.prompt_id)
          executingPromptId = undefined
        void finish(
          detail.prompt_id,
          type === 'execution_error' ? t('chat.executionFailed') : '',
          type === 'execution_success' && !activeTurn()?.receivedReply
        )
      },
      options
    )
  api.addEventListener('reconnected', () => void resume(), options)
  api.addEventListener(
    'status',
    () => {
      const current = activeTurn()
      if (current && current.promptId === reconcilingPromptId)
        void reconcileJob(current)
    },
    options
  )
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
          node.findInputSlot('text')
        )
    },
    () => {
      const node = liveNode()
      if (node?.graph && !app.configuringGraph) seedDraft(connectChat(node))
    }
  )
  function dispose() {
    stopWatchingFilename()
    stopWatchingLink()
    detached = true
    historyRequest++
    const current = activeTurn()
    if (!current) listeners.abort()
    else if (current.submission !== 'pending') void stop()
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
    send,
    stop,
    reset,
    loadHistory,
    seedDraft
  }
  if (!app.configuringGraph) {
    const node = liveNode()
    if (node) seedDraft(connectChat(node))
    void loadHistory()
  }
  return { controller, dispose }
}
