import { defineStore } from 'pinia'
import { ref, watch } from 'vue'

import type { TurnId } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import { toTurnId } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import type {
  AskUserPart,
  AssistantMessage
} from '@/workbench/extensions/agent/services/agent/agentMessageParts'
import { createAssistantMessage } from '@/workbench/extensions/agent/services/agent/agentMessageParts'
import type { ConversationEntry } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import { useAgentPromptQueueStore } from '@/workbench/extensions/agent/stores/agent/agentPromptQueueStore'

import type { FakeOutcome } from './fakeSnippetAgent'
import {
  fakeFollowThrough,
  fakeOutcome,
  streamChunks
} from './fakeSnippetAgent'

/** Where a snippet's exchange stands. */
export type SnippetStatus =
  | 'queued'
  | 'working'
  | 'done'
  | 'needsYou'
  | 'failed'

/** A box on screen in CSS px: where an open card grows from, or sits. */
export interface SnippetScreenBox {
  x: number
  y: number
  width: number
  height: number
}

/** A node a snippet is about. */
export interface SnippetNode {
  id: string
  title: string
}

/** One exchange of the main chat, pinned to the nodes it was about. */
export interface CanvasSnippet {
  id: string
  nodeIds: string[]
  nodeTitles: string[]
  userTurnId: TurnId
  replyTurnId: TurnId
  status: SnippetStatus
  read: boolean
  queueItemId?: string
  queuedText?: string
  editing?: boolean
}

const THINK_MS = 700
const CHUNK_MS = 70
const HIGHLIGHT_MS = 2000

const setKey = (ids: readonly string[]) => [...ids].sort().join(',')

/** Whether a snippet's badge shows: while working or waiting on you, and until its result is read. */
export function badgeShows(snippet: Pick<CanvasSnippet, 'status' | 'read'>) {
  return (
    snippet.status === 'queued' ||
    snippet.status === 'working' ||
    snippet.status === 'needsYou' ||
    !snippet.read
  )
}

/**
 * The prototype's main chat: the fake agent's entries, which the panel shows,
 * and the snippets that pin each exchange to its nodes on the canvas.
 */
export const useCanvasSnippetStore = defineStore('canvasSnippets', () => {
  const entries = ref<ConversationEntry[]>([])
  const snippets = ref<CanvasSnippet[]>([])
  const openId = ref<string | null>(null)
  const openFrom = ref<SnippetScreenBox | null>(null)
  const focusReply = ref(false)
  const hidesToolbox = ref(false)
  const highlightedTurnIds = ref<TurnId[]>([])
  const timers = new Set<ReturnType<typeof setTimeout>>()
  const queue = useAgentPromptQueueStore()
  let counter = 0
  let highlightToken = 0

  const nextTurnId = (prefix: string) =>
    toTurnId(`${prefix}-${Date.now()}-${++counter}`)

  function later(ms: number, run: () => void): void {
    const timer = setTimeout(() => {
      timers.delete(timer)
      run()
    }, ms)
    timers.add(timer)
  }

  function find(id: string): CanvasSnippet | undefined {
    return snippets.value.find((snippet) => snippet.id === id)
  }

  function replyOf(snippet: CanvasSnippet): AssistantMessage | undefined {
    const entry = entries.value.find(
      (candidate) =>
        candidate.role === 'assistant' && candidate.id === snippet.replyTurnId
    )
    return entry?.role === 'assistant' ? entry : undefined
  }

  /** The user's message and the agent's reply a snippet shows. */
  function exchangeOf(snippet: CanvasSnippet) {
    const question = entries.value.find(
      (entry) => entry.role === 'user' && entry.id === snippet.userTurnId
    )
    if (snippet.status === 'queued')
      return { question: snippet.queuedText ?? '', reply: undefined }
    return {
      question: question?.role === 'user' ? question.text : '',
      reply: replyOf(snippet)
    }
  }

  function stream(
    snippet: CanvasSnippet,
    text: string,
    then: () => void
  ): void {
    const message = replyOf(snippet)
    if (!message) return
    message.thinking = false
    message.streaming = true
    message.parts.push({ type: 'text', text: '', state: 'streaming' })
    const chunks = streamChunks(text)
    chunks.forEach((chunk, i) =>
      later(i * CHUNK_MS, () => {
        const part = replyOf(snippet)?.parts.at(-1)
        if (part?.type === 'text') part.text += chunk
      })
    )
    later(chunks.length * CHUNK_MS, () => {
      const part = replyOf(snippet)?.parts.at(-1)
      if (part?.type === 'text') part.state = 'done'
      then()
    })
  }

  function settle(snippet: CanvasSnippet, status: SnippetStatus): void {
    const live = find(snippet.id)
    const message = live && replyOf(live)
    if (!live || !message) return
    message.streaming = false
    live.status = status
    pump()
  }

  const busy = () =>
    snippets.value.some((snippet) => snippet.status === 'working')

  function upsert(next: CanvasSnippet): CanvasSnippet {
    snippets.value = [
      ...snippets.value.filter((snippet) => snippet.id !== next.id),
      next
    ]
    return find(next.id) ?? next
  }

  function enqueue(text: string, nodes: readonly SnippetNode[]): CanvasSnippet {
    const item = queue.enqueueNodeAsk(
      text,
      nodes.map((node) => ({ id: node.id, title: node.title }))
    )
    const nodeIds = nodes.map((node) => node.id)
    const sameNodes = snippets.value.find(
      (snippet) =>
        setKey(snippet.nodeIds) === setKey(nodeIds) &&
        snippet.status !== 'working'
    )
    return upsert({
      id: sameNodes?.id ?? `snippet-${item.id}`,
      nodeIds,
      nodeTitles: nodes.map((node) => node.title),
      userTurnId: nextTurnId('queued'),
      replyTurnId: nextTurnId('queued-reply'),
      status: 'queued',
      read: false,
      queueItemId: item.id,
      queuedText: text
    })
  }

  function pump(): void {
    if (busy()) return
    const next = queue.nextItem
    const owner = next
      ? snippets.value.find((snippet) => snippet.queueItemId === next.id)
      : undefined
    if (!next || !owner) return
    queue.begin(next.id)
    queue.finish(next.id)
    start(next.text, next.nodes)
  }

  /** Takes a queued message out of the main chat's queue, and its snippet off the canvas. */
  function removeQueued(id: string): void {
    const snippet = find(id)
    if (snippet?.status !== 'queued' || !snippet.queueItemId) return
    queue.deleteItem(snippet.queueItemId)
    snippets.value = snippets.value.filter((s) => s.id !== id)
    if (openId.value === id) openId.value = null
  }

  watch(
    () => queue.items.map((item) => item.id).join(),
    () => {
      const queued = new Set(queue.items.map((item) => item.id))
      snippets.value = snippets.value.filter(
        (snippet) =>
          snippet.status !== 'queued' ||
          snippet.editing ||
          (snippet.queueItemId !== undefined && queued.has(snippet.queueItemId))
      )
    },
    { flush: 'sync' }
  )

  function play(snippet: CanvasSnippet, outcome: FakeOutcome): void {
    later(THINK_MS, () =>
      stream(snippet, outcome.text, () => {
        const message = replyOf(snippet)
        if (!message) return
        if (outcome.kind === 'ask')
          message.parts.push({
            type: 'askUser',
            askId: `ask-${snippet.replyTurnId}`,
            prompt: outcome.prompt,
            options: outcome.options,
            minSelections: 1,
            maxSelections: 1,
            allowOther: false
          })
        if (outcome.kind === 'fail')
          message.parts.push({
            type: 'notice',
            level: 'error',
            text: outcome.error
          })
        settle(
          snippet,
          outcome.kind === 'ask'
            ? 'needsYou'
            : outcome.kind === 'fail'
              ? 'failed'
              : 'done'
        )
      })
    )
  }

  function startExchange(
    text: string,
    nodes: readonly SnippetNode[]
  ): CanvasSnippet {
    const userTurnId = nextTurnId('user')
    const replyTurnId = nextTurnId('reply')
    const nodeTitles = nodes.map((node) => node.title)
    const reply = createAssistantMessage(replyTurnId)
    reply.thinking = true
    entries.value = [
      ...entries.value,
      { id: userTurnId, role: 'user', text, tags: nodeTitles },
      reply
    ]
    const nodeIds = nodes.map((node) => node.id)
    const existing = snippets.value.find(
      (snippet) => setKey(snippet.nodeIds) === setKey(nodeIds)
    )
    return upsert({
      id: existing?.id ?? `snippet-${userTurnId}`,
      nodeIds,
      nodeTitles,
      userTurnId,
      replyTurnId,
      status: 'working',
      read: false
    })
  }

  /**
   * Sends a question about these nodes into the main chat; the fake agent
   * answers it. While the chat is busy it waits in the chat's prompt queue.
   */
  function ask(text: string, nodes: readonly SnippetNode[]): CanvasSnippet {
    return busy() ? enqueue(text, nodes) : start(text, nodes)
  }

  function start(text: string, nodes: readonly SnippetNode[]): CanvasSnippet {
    const snippet = startExchange(text, nodes)
    play(
      snippet,
      fakeOutcome(
        text,
        nodes.map((node) => node.title)
      )
    )
    return snippet
  }

  /** Sends a follow-up from a snippet into the main chat, with the same nodes. */
  function followUp(id: string, text: string): void {
    const snippet = find(id)
    if (!snippet || !text.trim()) return
    ask(
      text.trim(),
      snippet.nodeIds.map((nodeId, i) => ({
        id: nodeId,
        title: snippet.nodeTitles[i]
      }))
    )
  }

  function snippetForAsk(askId: string) {
    for (const snippet of snippets.value) {
      const part = replyOf(snippet)?.parts.find(
        (candidate): candidate is AskUserPart =>
          candidate.type === 'askUser' && candidate.askId === askId
      )
      if (part) return { snippet, part }
    }
    return undefined
  }

  /** Whether the fake agent asked this question, so its answer belongs here. */
  function ownsAsk(askId: string): boolean {
    return snippetForAsk(askId) !== undefined
  }

  /** Answers the fake agent's question; it goes back to work and finishes. */
  function answer(askId: string, selected: readonly string[]): void {
    const found = snippetForAsk(askId)
    if (!found || found.part.resolution) return
    const { snippet, part } = found
    part.resolution = { status: 'answered', selected: [...selected] }
    const choice =
      part.options.find((option) => option.id === selected[0])?.label ??
      selected[0]
    snippet.status = 'working'
    snippet.read = false
    stream(snippet, fakeFollowThrough(choice, snippet.nodeTitles), () =>
      settle(snippet, 'done')
    )
  }

  /** Counts a snippet's result as read, so its badge goes. */
  function markRead(id: string): void {
    const snippet = find(id)
    if (snippet && (snippet.status === 'done' || snippet.status === 'failed'))
      snippet.read = true
  }

  /** Briefly highlights a snippet's exchange in the panel chat. */
  function highlight(snippet: CanvasSnippet): void {
    const token = ++highlightToken
    highlightedTurnIds.value = [snippet.userTurnId, snippet.replyTurnId]
    later(HIGHLIGHT_MS, () => {
      if (token === highlightToken) highlightedTurnIds.value = []
    })
  }

  /** Builds one snippet in a given state at once, for review. */
  function seed(
    text: string,
    nodes: readonly SnippetNode[],
    status: SnippetStatus
  ): void {
    const snippet = startExchange(text, nodes)
    const message = replyOf(snippet)
    if (!message) return
    const titles = nodes.map((node) => node.title)
    const outcome =
      status === 'needsYou'
        ? fakeOutcome('Add an upscaler', titles)
        : status === 'failed'
          ? fakeOutcome('Why did this fail?', titles)
          : fakeOutcome(text, titles)
    const words = outcome.text.split(' ')
    message.thinking = false
    message.parts.push({
      type: 'text',
      text:
        status === 'working'
          ? words.slice(0, Math.ceil(words.length / 2)).join(' ')
          : outcome.text,
      state: status === 'working' ? 'streaming' : 'done'
    })
    if (outcome.kind === 'ask' && status === 'needsYou')
      message.parts.push({
        type: 'askUser',
        askId: `ask-${snippet.replyTurnId}`,
        prompt: outcome.prompt,
        options: outcome.options,
        minSelections: 1,
        maxSelections: 1,
        allowOther: false
      })
    if (outcome.kind === 'fail' && status === 'failed')
      message.parts.push({
        type: 'notice',
        level: 'error',
        text: outcome.error
      })
    message.streaming = status === 'working'
    snippet.status = status
  }

  /** Seeds one snippet working and a second waiting behind it in the queue, for review. */
  function seedQueued(
    working: readonly SnippetNode[],
    queued: readonly SnippetNode[]
  ): void {
    seed('Make it sharper', working, 'working')
    enqueue('Tighten the prompt', queued)
  }

  /** Drops the prototype chat and every snippet. */
  function clear(): void {
    for (const snippet of snippets.value)
      if (snippet.queueItemId) queue.deleteItem(snippet.queueItemId)
    for (const timer of timers) clearTimeout(timer)
    timers.clear()
    entries.value = []
    snippets.value = []
    openId.value = null
    highlightedTurnIds.value = []
  }

  /** Opens a snippet's card, growing out of `from`: its badge, ✦, or the composer it was sent from. Opening it reads it. */
  function open(
    id: string,
    from: SnippetScreenBox | null,
    { focus = false }: { focus?: boolean } = {}
  ): void {
    openId.value = id
    openFrom.value = from
    focusReply.value = focus
    markRead(id)
  }

  /** The snippet still showing a badge for exactly these nodes, which ✦ reopens instead of starting a new ask. */
  function activeFor(nodeIds: readonly string[]): CanvasSnippet | undefined {
    const key = setKey(nodeIds)
    return snippets.value.find(
      (snippet) => setKey(snippet.nodeIds) === key && badgeShows(snippet)
    )
  }

  /** Takes a queued message back out of the queue to edit it in its card; returns its text. */
  function editQueued(id: string): string {
    const snippet = find(id)
    const itemId = snippet?.queueItemId
    if (snippet?.status !== 'queued' || !itemId) return ''
    snippet.editing = true
    snippet.queueItemId = undefined
    queue.deleteItem(itemId)
    return snippet.queuedText ?? ''
  }

  /** Closes the open card at once; a queued message being edited is dropped. */
  function shut(): void {
    snippets.value = snippets.value.filter(
      (snippet) => !(snippet.editing && snippet.id === openId.value)
    )
    openId.value = null
    openFrom.value = null
  }

  return {
    entries,
    snippets,
    openId,
    openFrom,
    focusReply,
    activeFor,
    hidesToolbox,
    editQueued,
    open,
    shut,
    highlightedTurnIds,
    exchangeOf,
    ask,
    followUp,
    ownsAsk,
    answer,
    markRead,
    highlight,
    removeQueued,
    seed,
    seedQueued,
    clear
  }
})
