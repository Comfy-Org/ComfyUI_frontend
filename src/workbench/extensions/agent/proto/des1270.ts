import { useLocalStorage } from '@vueuse/core'
import { computed, ref } from 'vue'

/** DES-1270 prototype options, switched from the tune panel. */
export interface Des1270Options {
  reveal: 'selection' | 'hover'
  pinStyle: 'bubble' | 'button'
}

export const options = useLocalStorage<Des1270Options>(
  'proto.des1270.options.v1',
  { reveal: 'selection', pinStyle: 'bubble' },
  { mergeDefaults: true }
)

/** What a canvas chat's pin shows. `seen` is finished and already opened. */
export type PinStatus = 'working' | 'waiting' | 'done' | 'failed' | 'seen'

export interface CanvasChatMessage {
  role: 'user' | 'assistant'
  text: string
  choices?: string[]
  error?: boolean
}

export interface CanvasChat {
  id: string
  title: string
  nodeIds: string[]
  nodeTitles: string[]
  status: PinStatus
  messages: CanvasChatMessage[]
  updatedAt: number
  nodeRemoved?: boolean
}

export const WORK_MS = 3000

export const chats = ref<CanvasChat[]>([])

/** The chat whose card is open next to its pin. */
export const openCardId = ref<string | null>(null)

/** The canvas chat the side panel shows in place of its own. */
export const panelChatId = ref<string | null>(null)

/** Asks the canvas to pan to these nodes; the canvas layer clears it. */
export const focusRequest = ref<string[] | null>(null)

export const panelChat = computed(() =>
  chats.value.find((chat) => chat.id === panelChatId.value)
)

const ANSWER =
  'Your negative prompt has no blur terms, and CFG is 4. Add "blurry, soft focus" to the negative prompt and raise CFG to 7.'
const QUESTION = 'I can fix this two ways. Which one?'
const CHOICES = ['Add blur terms to the negative prompt', 'Raise CFG to 7']
const FAILURE =
  "I couldn't finish: the workflow failed to load the checkpoint. Try again?"

const timers = new Map<string, ReturnType<typeof setTimeout>>()

const setKey = (nodeIds: readonly string[]) => [...nodeIds].sort().join(',')

function titleFor(text: string): string {
  if (/blur/i.test(text)) return 'Blurry faces'
  const words = text.trim().split(/\s+/).slice(0, 4).join(' ')
  return words.length > 32 ? `${words.slice(0, 31)}…` : words
}

function find(id: string): CanvasChat | undefined {
  return chats.value.find((chat) => chat.id === id)
}

function latest(): CanvasChat | undefined {
  return [...chats.value].sort((a, b) => b.updatedAt - a.updatedAt)[0]
}

function stopTimer(id: string): void {
  clearTimeout(timers.get(id))
  timers.delete(id)
}

function startWork(chat: CanvasChat): void {
  chat.status = 'working'
  chat.updatedAt = Date.now()
  stopTimer(chat.id)
  timers.set(
    chat.id,
    setTimeout(() => finish(chat.id), WORK_MS)
  )
}

/** The canvas chat for exactly this set of nodes, if there is one. */
export function chatForNodes(
  nodeIds: readonly string[]
): CanvasChat | undefined {
  const key = setKey(nodeIds)
  return chats.value.find((chat) => setKey(chat.nodeIds) === key)
}

/** Sends a message about these nodes: continues their chat or starts one. */
export function ask(
  nodeIds: string[],
  nodeTitles: string[],
  text: string
): CanvasChat {
  const existing = chatForNodes(nodeIds)
  const chat: CanvasChat = existing ?? {
    id: `canvas-${Date.now()}-${chats.value.length}`,
    title: titleFor(text),
    nodeIds,
    nodeTitles,
    status: 'working',
    messages: [],
    updatedAt: Date.now()
  }
  if (!existing) chats.value = [...chats.value, chat]
  const live = find(chat.id)!
  live.messages.push({ role: 'user', text })
  startWork(live)
  return live
}

/** Sends a reply in an existing canvas chat. */
export function reply(id: string, text: string): void {
  const chat = find(id)
  if (!chat || !text.trim()) return
  chat.messages.push({ role: 'user', text })
  startWork(chat)
}

/** Ends the agent's turn with an answer the user hasn't seen. */
export function finish(id?: string): void {
  const chat = id ? find(id) : latest()
  if (!chat) return
  stopTimer(chat.id)
  chat.status = openCardId.value === chat.id ? 'seen' : 'done'
  chat.messages.push({ role: 'assistant', text: ANSWER })
  chat.updatedAt = Date.now()
}

/** Ends the agent's turn with a question for the user. */
export function forceWaiting(id?: string): void {
  const chat = id ? find(id) : latest()
  if (!chat) return
  stopTimer(chat.id)
  chat.status = 'waiting'
  chat.messages.push({ role: 'assistant', text: QUESTION, choices: CHOICES })
  chat.updatedAt = Date.now()
}

/** Ends the agent's turn with an error. */
export function forceFailed(id?: string): void {
  const chat = id ? find(id) : latest()
  if (!chat) return
  stopTimer(chat.id)
  chat.status = 'failed'
  chat.messages.push({ role: 'assistant', text: FAILURE, error: true })
  chat.updatedAt = Date.now()
}

/** Opening a chat's card or panel view counts as seeing its answer. */
export function markSeen(id: string): void {
  const chat = find(id)
  if (chat?.status === 'done') chat.status = 'seen'
}

/** Builds a chat in a given state, for the tune scenarios. */
export function seedChat(
  nodeIds: string[],
  nodeTitles: string[],
  text: string,
  status: PinStatus
): CanvasChat {
  const chat = ask(nodeIds, nodeTitles, text)
  if (status === 'working') return chat
  if (status === 'waiting') forceWaiting(chat.id)
  else if (status === 'failed') forceFailed(chat.id)
  else finish(chat.id)
  if (status === 'seen') markSeen(chat.id)
  return chat
}

export function resetChats(): void {
  for (const id of timers.keys()) stopTimer(id)
  chats.value = []
  openCardId.value = null
  panelChatId.value = null
  focusRequest.value = null
}
