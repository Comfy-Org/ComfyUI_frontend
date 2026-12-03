import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { z } from 'zod'

import type { NodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import { reportError } from '@comfyorg/telemetry/reportError'
import { getGraphLoadGeneration } from '@/core/graph/graphLoadState'
import { t } from '@/i18n'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import {
  zChatHistoryMessage,
  zChatInputClosed,
  zChatMessage,
  zChatWaiter
} from '@/schemas/chatSchema'
import type { ChatMessage, ChatWaiter } from '@/schemas/chatSchema'
import { api } from '@/scripts/api'
import { useApp } from '@/scripts/appInstance'
import {
  assistantPreview,
  chatTurn,
  connectChat,
  restoreMessages,
  upsertMessage
} from '@/utils/chatUtil'
import type { TranscriptMessage } from '@/utils/chatUtil'
import {
  getExecutionIdByNode,
  getNodeByExecutionId
} from '@/utils/graphTraversalUtil'
import { createUuidv4 } from '@/utils/uuid'

export type ChatNodeLifecycle = {
  revision: number
  draft: string
  output: unknown
}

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
      ownsGraph: () => boolean
      accepted: boolean
      stopping: boolean
      waiter: ChatWaiter | null
      seen: ReadonlySet<string>
      initial: string | null
      answering: boolean
    }

export function useChatNode(node: LGraphNode, lifecycle: ChatNodeLifecycle) {
  const app = useApp()
  const messages = shallowRef<TranscriptMessage[]>([])
  const draft = ref(lifecycle.draft)
  const error = ref('')
  const run = shallowRef<ChatRun>({ phase: 'idle' })
  function activeTurn() {
    const current = run.value
    return !listeners.signal.aborted &&
      current.phase === 'turn' &&
      current.ownsGraph()
      ? current
      : undefined
  }
  function isQueueing(promptId: string) {
    return run.value.phase === 'queueing' && run.value.promptId === promptId
  }
  const listeners = new AbortController()
  let historyFilename: string | null = null
  let historyRequest = 0
  let executingPromptId: string | undefined

  function reportFailure(problem: unknown, message: string) {
    error.value = message
    reportError(problem, { surface: 'graph', errorType: 'chat_failure' })
  }

  function filename() {
    const value = node.widgets?.find(({ name }) => name === 'filename')?.value
    return typeof value === 'string' ? value : ''
  }

  function thinking(generatorId: string) {
    return !!getNodeByExecutionId(app.rootGraph, generatorId)?.widgets?.find(
      ({ name }) => name === 'thinking'
    )?.value
  }

  const canSend = computed(
    () =>
      !!draft.value.trim() &&
      (run.value.phase === 'idle' ||
        (run.value.phase === 'turn' &&
          !!run.value.waiter &&
          !run.value.answering &&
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
        return run.value.waiter ? t('chat.yourTurn') : t('chat.running')
      default:
        return t('chat.oneTurn')
    }
  })

  async function loadHistory(force = false) {
    if (
      !node.graph ||
      (run.value.phase !== 'idle' && run.value.phase !== 'loading')
    )
      return
    const name = filename()
    if (!force && historyFilename === name) return
    const request = ++historyRequest
    run.value = { phase: 'loading' }
    try {
      const response = await api.fetchApi(
        `/chat/history?filename=${encodeURIComponent(name)}`
      )
      if (!response.ok) {
        if (request === historyRequest)
          reportFailure(
            new Error(`Chat history: ${response.status}`),
            t('chat.historyFailed')
          )
        return
      }
      const history = z.array(zChatHistoryMessage).parse(await response.json())
      if (request !== historyRequest || name !== filename()) return
      messages.value = restoreMessages(
        history,
        historyFilename === name ? messages.value : []
      )
      historyFilename = name
    } catch (problem) {
      if (request === historyRequest)
        reportFailure(problem, t('chat.historyFailed'))
    } finally {
      if (request === historyRequest && run.value.phase === 'loading')
        run.value = { phase: 'idle' }
    }
  }

  function output(message: ChatMessage) {
    const current = activeTurn()
    if (
      message.node_id !== current?.nodeId ||
      message.prompt_id !== current.promptId
    )
      return
    messages.value = upsertMessage(messages.value, message)
  }

  function finish(promptId: string, message = '') {
    if (activeTurn()?.promptId !== promptId) return
    error.value = message
    run.value = { phase: 'idle' }
    void loadHistory()
  }

  async function submitWaiting(text: string) {
    const current = activeTurn()
    if (!current?.waiter || current.answering || current.stopping) return
    const waiter = current.waiter
    run.value = { ...current, initial: null, answering: true }
    try {
      const response = await api.fetchApi('/chat/input', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt_id: waiter.prompt_id,
          request_id: waiter.request_id,
          client_id: api.clientId,
          text
        })
      })
      const updated = activeTurn()
      if (updated?.promptId !== current.promptId) return
      if (!response.ok) {
        reportFailure(
          new Error(`Chat input: ${response.status}`),
          t('chat.sendFailed')
        )
        return
      }
      if (draft.value === text) draft.value = ''
      if (updated.waiter?.request_id === waiter.request_id)
        run.value = { ...updated, waiter: null }
    } catch (problem) {
      if (activeTurn()?.promptId === current.promptId)
        reportFailure(problem, t('chat.sendFailed'))
    } finally {
      const updated = activeTurn()
      if (updated?.promptId === current.promptId) {
        run.value = { ...updated, answering: false }
        if (updated.initial !== null && updated.waiter)
          void submitWaiting(updated.initial)
      }
    }
  }

  async function send() {
    if (!canSend.value) return
    const text = draft.value
    error.value = ''
    if (run.value.phase === 'turn') return submitWaiting(text)
    const graph = app.rootGraph
    const generation = getGraphLoadGeneration(graph)
    const name = filename()
    const promptId = createUuidv4()
    const ownsGraph = () =>
      app.rootGraph === graph &&
      getGraphLoadGeneration(graph) === generation &&
      !!node.graph &&
      !listeners.signal.aborted
    run.value = { phase: 'queueing', promptId }
    try {
      connectChat(node)
      const nodeId = getExecutionIdByNode(app.rootGraph, node)
      if (!nodeId) {
        error.value = t('chat.queueFailed')
        run.value = { phase: 'idle' }
        return
      }
      const accepted = await new Promise<boolean>((resolve, reject) => {
        void app
          .queuePrompt(0, 1, {
            queueNodeIds: [nodeId],
            submission: {
              promptId,
              prepare(output) {
                if (!ownsGraph() || name !== filename()) return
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
                  ownsGraph,
                  generatorId: turn.generatorId,
                  thinking: thinking(turn.generatorId),
                  accepted: false,
                  stopping: false,
                  waiter: null,
                  seen: new Set(),
                  initial: text,
                  answering: false
                }
                return turn.output
              },
              settle: resolve
            }
          })
          .catch(reject)
      })
      if (listeners.signal.aborted) return
      const current = activeTurn()
      if (current?.promptId === promptId && accepted) {
        run.value = { ...current, accepted: true }
      } else if (isQueueing(promptId) || current?.promptId === promptId) {
        error.value ||= t('chat.queueFailed')
        run.value = { phase: 'idle' }
        void loadHistory()
      }
    } catch (problem) {
      reportFailure(problem, t('chat.queueFailed'))
      run.value = { phase: 'idle' }
    }
  }

  function waiting(waiter: ChatWaiter) {
    const current = activeTurn()
    if (
      current?.promptId !== waiter.prompt_id ||
      current.nodeId !== waiter.node_id ||
      current.filename !== waiter.filename ||
      current.generatorId !== waiter.generator_node_id ||
      current.seen.has(waiter.request_id)
    )
      return
    historyRequest++
    messages.value = restoreMessages(
      waiter.history,
      historyFilename === waiter.filename ? messages.value : []
    )
    historyFilename = waiter.filename
    run.value = {
      ...current,
      accepted: true,
      waiter,
      seen: new Set([...current.seen, waiter.request_id])
    }
    if (current.initial !== null) void submitWaiting(current.initial)
  }

  async function resume() {
    const current = activeTurn()
    if (!current || !api.clientId) return
    try {
      const response = await api.fetchApi(
        `/chat/waiting?client_id=${encodeURIComponent(api.clientId)}`
      )
      if (!response.ok) {
        if (activeTurn() === current)
          reportFailure(
            new Error(`Chat waiting: ${response.status}`),
            t('chat.resumeFailed')
          )
        return
      }
      const waiters = z.array(zChatWaiter).parse(await response.json())
      const waiter = waiters.find(
        (item) =>
          item.prompt_id === current.promptId && item.node_id === current.nodeId
      )
      if (activeTurn() !== current) return
      if (waiter) waiting(waiter)
      else {
        const job = await api.getJobDetail(current.promptId)
        if (activeTurn() !== current) return
        if (job && ['completed', 'cancelled', 'failed'].includes(job.status)) {
          finish(
            current.promptId,
            job.status === 'failed' ? t('chat.executionFailed') : ''
          )
          await loadHistory(true)
        }
      }
    } catch (problem) {
      if (activeTurn() === current)
        reportFailure(problem, t('chat.resumeFailed'))
    }
  }

  async function stop() {
    const current = activeTurn()
    if (!current?.accepted || current.stopping) return
    run.value = { ...current, stopping: true }
    try {
      const result = await api.cancelJob(current.promptId)
      if (activeTurn()?.promptId !== current.promptId) return
      if (!result) {
        reportFailure(
          new Error('Chat cancellation failed'),
          t('chat.stopFailed')
        )
        return
      }
      if (
        result.cancelled &&
        executingPromptId !== current.promptId &&
        !current.seen.size
      )
        finish(current.promptId)
      else await resume()
    } catch (problem) {
      if (activeTurn()?.promptId === current.promptId)
        reportFailure(problem, t('chat.stopFailed'))
    } finally {
      const updated = activeTurn()
      if (updated?.promptId === current.promptId)
        run.value = { ...updated, stopping: false }
    }
  }

  async function reset() {
    if (run.value.phase !== 'idle') return
    const name = filename()
    run.value = { phase: 'resetting' }
    error.value = ''
    try {
      const response = await api.fetchApi('/chat/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: name })
      })
      if (listeners.signal.aborted) return
      if (!response.ok) {
        reportFailure(
          new Error(`Chat reset: ${response.status}`),
          t('chat.resetFailed')
        )
        return
      }
      messages.value = []
      draft.value = ''
      historyFilename = name
      historyRequest++
    } catch (problem) {
      if (!listeners.signal.aborted)
        reportFailure(problem, t('chat.resetFailed'))
    } finally {
      run.value = { phase: 'idle' }
      if (name !== filename()) void loadHistory()
    }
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
        output({
          node_id: current.nodeId,
          prompt_id: current.promptId,
          message_id: `${current.promptId}:${current.nodeId}:assistant:0`,
          kind: 'assistant',
          text,
          replacements: []
        })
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
        if (executingPromptId === detail.prompt_id)
          executingPromptId = undefined
        finish(
          detail.prompt_id,
          type === 'execution_error' ? t('chat.executionFailed') : ''
        )
      },
      options
    )
  api.addEventListener('reconnected', () => void resume(), options)
  watch(
    () => lifecycle.revision,
    () => {
      if (!node.graph) return
      if (run.value.phase === 'turn' && !activeTurn())
        run.value = { phase: 'idle' }
      void loadHistory(true)
    },
    { immediate: true }
  )
  watch(
    () => lifecycle.draft,
    (value) => {
      if (!draft.value) draft.value = value
    }
  )
  watch(
    () => lifecycle.output,
    (value) => {
      const result = z.object({ chat: z.array(zChatMessage) }).safeParse(value)
      if (result.success) result.data.chat.forEach(output)
    }
  )
  onScopeDispose(() => {
    listeners.abort()
    historyRequest++
  })
  return { messages, draft, run, error, status, canSend, send, stop, reset }
}
