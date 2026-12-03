import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { z } from 'zod'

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

export type ChatNodeLifecycle = {
  revision: number
  draft: string
  output: unknown
}

type ChatRun =
  | { phase: 'idle' | 'loading' | 'resetting' | 'queueing' }
  | {
      phase: 'turn'
      promptId: string | null
      generatorId: string
      thinking: boolean
      waiter: ChatWaiter | null
      pending: string | null
    }

export function useChatNode(node: LGraphNode, lifecycle: ChatNodeLifecycle) {
  const app = useApp()
  const messages = shallowRef<TranscriptMessage[]>([])
  const draft = ref(lifecycle.draft)
  const error = ref('')
  const run = shallowRef<ChatRun>({ phase: 'idle' })
  function activeTurn() {
    const current = run.value
    return current.phase === 'turn' ? current : undefined
  }
  const listeners = new AbortController()
  let historyFilename: string | null = null
  let historyRequest = 0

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
          !run.value.pending))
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
      run.value.phase === 'turn' ||
      run.value.phase === 'resetting'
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
        const message = await response.text()
        if (request === historyRequest) error.value = message
        return
      }
      const history = z.array(zChatHistoryMessage).parse(await response.json())
      if (request !== historyRequest || name !== filename()) return
      messages.value = restoreMessages(history, messages.value)
      historyFilename = name
      error.value = ''
    } catch (problem) {
      if (request === historyRequest) error.value = String(problem)
    } finally {
      if (request === historyRequest && run.value.phase === 'loading')
        run.value = { phase: 'idle' }
    }
  }

  function output(message: ChatMessage) {
    if (message.node_id !== getExecutionIdByNode(app.rootGraph, node)) return
    messages.value = upsertMessage(messages.value, message)
  }

  async function submitWaiting(text: string) {
    const current = run.value
    if (current.phase !== 'turn' || !current.waiter) return
    const waiter = current.waiter
    run.value = { ...current, pending: text }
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
      if (!response.ok) {
        error.value = await response.text()
        return
      }
      if (draft.value === text) draft.value = ''
      const updated = activeTurn()
      if (updated?.waiter?.request_id === waiter.request_id)
        run.value = { ...updated, waiter: null }
    } catch (problem) {
      error.value = String(problem)
    } finally {
      const updated = activeTurn()
      if (updated) run.value = { ...updated, pending: null }
    }
  }

  async function send() {
    if (!canSend.value) return
    const text = draft.value
    error.value = ''
    if (run.value.phase === 'turn') return submitWaiting(text)
    run.value = { phase: 'queueing' }
    try {
      connectChat(node)
      const nodeId = getExecutionIdByNode(app.rootGraph, node)
      if (!nodeId) {
        error.value = t('chat.queueFailed')
        run.value = { phase: 'idle' }
        return
      }
      const prompt = await app.graphToPrompt()
      const turn = chatTurn(prompt.output, nodeId)
      if (!turn.ok) {
        error.value = t(
          turn.reason === 'generator'
            ? 'chat.connectGenerator'
            : 'chat.connectInput'
        )
        run.value = { phase: 'idle' }
        return
      }
      run.value = {
        phase: 'turn',
        promptId: null,
        generatorId: turn.generatorId,
        thinking: thinking(turn.generatorId),
        waiter: null,
        pending: text
      }
      const result = await api.queuePrompt(
        0,
        { ...prompt, output: turn.output },
        {
          partialExecutionTargets: [nodeId]
        }
      )
      if (!result.prompt_id) {
        error.value = t('chat.queueFailed')
        run.value = { phase: 'idle' }
        return
      }
      const updated = activeTurn()
      if (updated) run.value = { ...updated, promptId: result.prompt_id }
    } catch (problem) {
      error.value = String(problem)
      run.value = { phase: 'idle' }
    }
  }

  function waiting(waiter: ChatWaiter) {
    if (
      waiter.node_id !== getExecutionIdByNode(app.rootGraph, node) ||
      waiter.filename !== filename()
    )
      return
    const current = run.value
    if (
      current.phase === 'turn' &&
      current.promptId &&
      current.promptId !== waiter.prompt_id
    )
      return
    historyRequest++
    historyFilename = waiter.filename
    messages.value = restoreMessages(waiter.history, messages.value)
    run.value = {
      phase: 'turn',
      promptId: waiter.prompt_id,
      generatorId: waiter.generator_node_id,
      thinking: thinking(waiter.generator_node_id),
      waiter,
      pending: null
    }
    if (current.phase === 'turn' && current.pending)
      void submitWaiting(current.pending)
  }

  async function resume() {
    if (!api.clientId) return
    try {
      const response = await api.fetchApi(
        `/chat/waiting?client_id=${encodeURIComponent(api.clientId)}`
      )
      if (!response.ok) {
        error.value = await response.text()
        return
      }
      const waiters = z.array(zChatWaiter).parse(await response.json())
      const waiter = waiters.find(
        (item) =>
          item.node_id === getExecutionIdByNode(app.rootGraph, node) &&
          item.filename === filename()
      )
      if (waiter) waiting(waiter)
      else if (run.value.phase === 'turn' && run.value.promptId) {
        const job = await api.getJobDetail(run.value.promptId)
        if (job && ['completed', 'cancelled', 'failed'].includes(job.status)) {
          error.value = job.execution_error?.exception_message ?? ''
          run.value = { phase: 'idle' }
          await loadHistory(true)
        }
      }
    } catch (problem) {
      error.value = String(problem)
    }
  }

  async function stop() {
    if (run.value.phase !== 'turn' || !run.value.promptId) return
    try {
      await api.cancelJob(run.value.promptId)
    } catch (problem) {
      error.value = String(problem)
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
      if (!response.ok) {
        error.value = await response.text()
        return
      }
      messages.value = []
      draft.value = ''
      historyFilename = name
      historyRequest++
    } catch (problem) {
      error.value = String(problem)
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
      if (
        result.success &&
        run.value.phase === 'turn' &&
        run.value.waiter?.request_id === result.data.request_id
      )
        run.value = { ...run.value, waiter: null }
    },
    options
  )
  api.addCustomEventListener(
    'chat.output',
    ({ detail }) => {
      const result = zChatMessage.safeParse(detail)
      if (
        result.success &&
        run.value.phase === 'turn' &&
        result.data.prompt_id === run.value.promptId
      )
        output(result.data)
    },
    options
  )
  api.addEventListener(
    'progress_text',
    ({ detail }) => {
      const current = run.value
      if (
        current.phase !== 'turn' ||
        !current.promptId ||
        String(detail.nodeId) !== current.generatorId
      )
        return
      if (detail.prompt_id && detail.prompt_id !== current.promptId) return
      const text = assistantPreview(detail.text, { thinking: current.thinking })
      if (text)
        output({
          node_id: String(getExecutionIdByNode(app.rootGraph, node)),
          prompt_id: current.promptId,
          message_id: `${current.promptId}:${getExecutionIdByNode(app.rootGraph, node)}:assistant:0`,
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
        if (
          run.value.phase !== 'turn' ||
          detail.prompt_id !== run.value.promptId
        )
          return
        error.value =
          'exception_message' in detail ? detail.exception_message : ''
        run.value = { phase: 'idle' }
        void loadHistory()
      },
      options
    )
  api.addEventListener('reconnected', () => void resume(), options)
  watch(
    () => lifecycle.revision,
    () => {
      if (!node.graph) return
      void loadHistory(true)
      void resume()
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
