import { useLocalStorage } from '@vueuse/core'
import { computed, ref } from 'vue'

import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import type { TabChatStatus } from '@/stores/workflowTabActivityStore'

/** DES-1270 prototype options, switched from the tune panel. */
export interface Des1270Options {
  reveal: 'toolbar' | 'hover' | 'off'
  toolbarFill: 'white' | 'plain'
  composerOpens: 'aboveToolbar' | 'morph' | 'bottom'
  pinsControl: 'toolbar' | 'history' | 'both'
  chatHistory: 'screen' | 'menu'
  pinStyle: 'bubble' | 'buttonDot'
  composerNodes: 'none' | 'count'
  examplePrompts: 'off' | 'list'
  actionPrompts: 'canvas' | 'panel'
  canvasPins: 'on' | 'off'
  nodeMenuAsk: 'on' | 'off'
  topbarAgent: 'show' | 'hide'
  composerNodePick: 'show' | 'hide'
  sendTo: 'canvasChat' | 'panelChat'
  chatLanding: 'off' | 'titleList' | 'hybrid'
  historyTiles: 'rows' | 'tiles'
  cardComposer: 'plain' | 'mini'
  threadSurface: 'card' | 'pills'
  orchestration: 'off' | 'actors'
}

/** The shipped MVP: the tune panel's first milestone and the first-load default. */
export const MVP_OPTIONS: Des1270Options = {
  reveal: 'toolbar',
  toolbarFill: 'white',
  composerOpens: 'morph',
  pinsControl: 'toolbar',
  chatHistory: 'screen',
  pinStyle: 'buttonDot',
  composerNodes: 'none',
  examplePrompts: 'list',
  actionPrompts: 'canvas',
  canvasPins: 'off',
  nodeMenuAsk: 'off',
  topbarAgent: 'show',
  composerNodePick: 'show',
  sendTo: 'panelChat',
  chatLanding: 'off',
  historyTiles: 'rows',
  cardComposer: 'plain',
  threadSurface: 'card',
  orchestration: 'off'
}

export const options = useLocalStorage<Des1270Options>(
  'proto.des1270.options.v1',
  { ...MVP_OPTIONS },
  { mergeDefaults: true }
)

const savedPinStyle: string = options.value.pinStyle
const savedExamples: string = options.value.examplePrompts
const savedComposerNodes: string = options.value.composerNodes
const savedReveal: string = options.value.reveal
if (savedReveal === 'selection') options.value.reveal = 'toolbar'
if (savedComposerNodes === 'line') options.value.composerNodes = 'count'
if (savedExamples === 'chips') options.value.examplePrompts = 'list'
if (savedPinStyle === 'button') options.value.pinStyle = 'buttonDot'
if ('jumpZoom' in options.value) {
  const { jumpZoom: _dropped, ...kept } = options.value as Des1270Options & {
    jumpZoom?: unknown
  }
  options.value = kept
}

/** What a canvas chat's pin shows. `seen` is finished and already opened. */
export type PinStatus = 'working' | 'waiting' | 'done' | 'failed' | 'seen'

interface CanvasChatMessage {
  role: 'user' | 'assistant'
  text: string
  choices?: string[]
  error?: boolean
  nodeTitles?: string[]
  files?: string[]
}

export interface CanvasChat {
  id: string
  scope: string
  title: string
  nodeIds: string[]
  nodeTitles: string[]
  status: PinStatus
  messages: CanvasChatMessage[]
  updatedAt: number
  nodeRemoved?: boolean
  removedIds?: string[]
  held?: boolean
  change?: TaskChange
  actor?: ChatActor
  subtaskIds?: string[]
}

/** A subagent's colour; each actor on the canvas has its own. */
export type ActorTone = 'azure' | 'plum' | 'magenta'

/** The kind of fake subtask an actor runs, which decides its lines. */
export type SubtaskKind = 'prompt' | 'sampler' | 'upscaler' | 'settings'

/** One answer to an actor's question; the cost is in credits. */
interface ActorChoice {
  label: string
  hint?: string
  cost?: number
}

/** What an actor asks before it can go on. */
export interface ActorQuestion {
  text: string
  choices: ActorChoice[]
}

/** The subagent side of a subtask chat: who works on it, for which lead, and what it is doing now. */
export interface ChatActor {
  leadId: string
  name: string
  tone: ActorTone
  kind: SubtaskKind
  task: string
  step: string
  startedAt: number
  question?: ActorQuestion
  answer?: string
  fresh?: boolean
}

/** What a finished task changed, in one line, and whether it was undone. */
interface TaskChange {
  summary: string
  undone?: boolean
}

export const WORK_MS = 3000

/** Every canvas chat, across workflow tabs; each one belongs to its tab's scope. */
export const chats = useLocalStorage<CanvasChat[]>('proto.des1270.chats.v1', [])

/** The nodes the mini composer is open for, and the toolbar width it grows from. */
export interface ComposerTarget {
  ids: string[]
  titles: string[]
  fromWidth?: number
}

/** The open mini composer, wherever it shows. */
export const composerFor = ref<ComposerTarget | null>(null)

/** The chat whose card is open next to its pin. */
export const openCardId = ref<string | null>(null)

/** How much of the open chat shows: a one-line pill, the follow-up strip, or the whole thread. */
export type TaskSurface = 'pill' | 'strip' | 'card'

/** The size of the open chat's surface; always `card` unless the tune shows pills. */
export const surfaceSize = ref<TaskSurface>('card')

/** How long a result pill stays before it collapses to the badge. */
export const RESULT_MS = 4000

const pillsOn = () => options.value.threadSurface === 'pills'

/** Opens a chat's surface at a size; the card size when the tune shows cards. */
export function openSurface(id: string, size: TaskSurface): void {
  openCardId.value = id
  surfaceSize.value = pillsOn() ? size : 'card'
}

/** Closes whichever chat surface is open. */
export function closeSurface(): void {
  openCardId.value = null
}

/** The canvas chat the side panel shows in place of its own. */
export const panelChatId = ref<string | null>(null)

/** Asks the canvas to pan to these nodes; the canvas layer clears it. */
export const focusRequest = ref<string[] | null>(null)

export const panelChat = computed(() =>
  chats.value.find((chat) => chat.id === panelChatId.value)
)

type ScopedWorkflow = Pick<ComfyWorkflow, 'path'> &
  Partial<Pick<ComfyWorkflow, 'activeState' | 'originalContent'>>

function documentIdOf(workflow: ScopedWorkflow): string | undefined {
  const activeId = workflow.activeState?.id
  if (activeId) return activeId
  if (typeof workflow.originalContent !== 'string') return undefined
  try {
    const parsed: unknown = JSON.parse(workflow.originalContent)
    return typeof parsed === 'object' &&
      parsed !== null &&
      'id' in parsed &&
      typeof parsed.id === 'string' &&
      parsed.id
      ? parsed.id
      : undefined
  } catch {
    return undefined
  }
}

/**
 * The scope a workflow tab's canvas chats belong to: the workflow's document
 * id, the same proof the tab binding uses, so it survives rename, save and
 * reload. A tab with no document id yet falls back to its path.
 */
export function scopeOf(
  workflow: ScopedWorkflow | null | undefined
): string | null {
  if (!workflow) return null
  const id = documentIdOf(workflow)
  return id ? `doc:${id}` : `path:${workflow.path}`
}

/** The canvas chats that belong to one workflow tab. */
export function chatsIn(scope: string | null): CanvasChat[] {
  return scope ? chats.value.filter((chat) => chat.scope === scope) : []
}

const ANSWER =
  'Your negative prompt has no blur terms, and CFG is 4. Add "blurry, soft focus" to the negative prompt and raise CFG to 7.'
const QUESTION = 'I can fix this two ways. Which one?'
const CHOICES = ['Add blur terms to the negative prompt', 'Raise CFG to 7']
const STOPPED = 'Stopped.'

const FAILURE =
  "I couldn't finish: the workflow failed to load the checkpoint. Try again?"

const timers = new Map<string, ReturnType<typeof setTimeout>>()

const setKey = (nodeIds: readonly string[]) => [...nodeIds].sort().join(',')

/** A short chat title made from the first words of a request. */
export function titleFor(text: string): string {
  if (/blur/i.test(text)) return 'Blurry faces'
  const words = text.trim().split(/\s+/).slice(0, 4).join(' ')
  return words.length > 32 ? `${words.slice(0, 31)}…` : words
}

function find(id: string): CanvasChat | undefined {
  return chats.value.find((chat) => chat.id === id)
}

function latest(scope?: string | null): CanvasChat | undefined {
  const pool = scope === undefined ? chats.value : chatsIn(scope)
  return [...pool].sort((a, b) => b.updatedAt - a.updatedAt)[0]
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

/** The canvas chat for exactly this set of nodes in this tab, if there is one. */
export function chatForNodes(
  scope: string | null,
  nodeIds: readonly string[]
): CanvasChat | undefined {
  const key = setKey(nodeIds)
  return chatsIn(scope).find((chat) => setKey(chat.nodeIds) === key)
}

/** Sends a message about these nodes: continues their chat or starts one. */
export function ask(
  scope: string,
  nodeIds: string[],
  nodeTitles: string[],
  text: string
): CanvasChat {
  const existing = chatForNodes(scope, nodeIds)
  if (!existing)
    chats.value = [
      ...chats.value,
      {
        id: `canvas-${Date.now()}-${chats.value.length}`,
        scope,
        title: titleFor(text),
        nodeIds,
        nodeTitles,
        status: 'working',
        messages: [],
        updatedAt: Date.now()
      }
    ]
  const live = existing ?? chats.value[chats.value.length - 1]
  live.messages.push({ role: 'user', text })
  startWork(live)
  return live
}

/**
 * The chat the side panel would show for this tab: the one it shows now, else
 * the tab's latest.
 */
export function currentPanelChat(scope: string): CanvasChat | undefined {
  const shown = panelChatId.value ? find(panelChatId.value) : undefined
  return shown?.scope === scope ? shown : latest(scope)
}

/** Sends a message about these nodes to the panel's current chat, or starts one; the nodes go with the message. */
export function askInPanel(
  scope: string,
  nodeIds: string[],
  nodeTitles: string[],
  text: string
): CanvasChat {
  const current = currentPanelChat(scope)
  if (current) {
    current.messages.push({ role: 'user', text, nodeTitles })
    startWork(current)
    return current
  }
  return startPanelChat(scope, nodeIds, nodeTitles, text)
}

/** Starts a new chat in the panel with this message. */
export function startPanelChat(
  scope: string,
  nodeIds: string[],
  nodeTitles: string[],
  text: string
): CanvasChat {
  chats.value = [
    ...chats.value,
    {
      id: `canvas-${Date.now()}-${chats.value.length}`,
      scope,
      title: titleFor(text),
      nodeIds,
      nodeTitles,
      status: 'working',
      messages: [{ role: 'user', text, nodeTitles }],
      updatedAt: Date.now()
    }
  ]
  const started = chats.value[chats.value.length - 1]
  startWork(started)
  return started
}

/** A question the panel should put in its composer, with its nodes, because the chat was busy. */
export interface PanelDraft {
  text: string
  nodeIds: string[]
  nodeTitles: string[]
}

/** The draft waiting for the side panel's composer; the panel clears it. */
export const pendingPanelDraft = ref<PanelDraft | null>(null)

/** What a reply carries along besides its text. */
export interface ReplyAttachments {
  nodeTitles?: string[]
  files?: string[]
}

/** Sends a reply in an existing canvas chat. */
export function reply(
  id: string,
  text: string,
  { nodeTitles, files }: ReplyAttachments = {}
): void {
  const chat = find(id)
  if (!chat || !text.trim()) return
  chat.messages.push({
    role: 'user',
    text,
    ...(nodeTitles?.length && { nodeTitles }),
    ...(files?.length && { files })
  })
  startWork(chat)
}

/** Stops the agent's turn; the chat keeps what it said so far. */
export function stop(id: string): void {
  const chat = find(id)
  if (chat?.status !== 'working') return
  stopTimer(chat.id)
  chat.status = 'seen'
  chat.messages.push({ role: 'assistant', text: STOPPED })
  chat.updatedAt = Date.now()
}

function pick(idOrScope?: string | null): CanvasChat | undefined {
  return (idOrScope && find(idOrScope)) || latest(idOrScope)
}

/** Ends the agent's turn with an answer the user hasn't seen. */
export function finish(idOrScope?: string | null): void {
  const chat = pick(idOrScope)
  if (!chat) return
  stopTimer(chat.id)
  const open = openCardId.value === chat.id
  const asPill = open && surfaceSize.value === 'pill'
  chat.status = open && !asPill ? 'seen' : 'done'
  const turn = chat.messages.filter((m) => m.role === 'user').length
  chat.change = { summary: changeSummary(chat.nodeTitles, turn) }
  chat.messages.push({
    role: 'assistant',
    text: pillsOn() ? `Done: ${chat.change.summary}` : ANSWER
  })
  chat.updatedAt = Date.now()
  if (asPill) collapseLater(chat.id)
}

function collapseLater(id: string): void {
  clearTimeout(collapseTimer)
  collapseTimer = setTimeout(() => {
    if (openCardId.value === id && surfaceSize.value === 'pill') closeSurface()
  }, RESULT_MS)
}

let collapseTimer: ReturnType<typeof setTimeout> | undefined

const steps = (turn: number) => `Steps ${10 + turn * 10} → ${20 + turn * 10}`

const CHANGES: [RegExp, (turn: number) => string][] = [
  [/ksampler/i, steps],
  [/clip text/i, () => 'Added “blurry, soft focus” to the negative prompt'],
  [/checkpoint|loader/i, () => 'Model → sdxl_base_1.0']
]

/** The fake one-line change for a task on these nodes at its nth turn: what changed, then where. */
export function changeSummary(nodeTitles: readonly string[], turn = 1): string {
  const first = nodeTitles[0] ?? 'Workflow'
  const change = CHANGES.find(([pattern]) =>
    nodeTitles.some((t) => pattern.test(t))
  )?.[1]
  const what = change ? change(turn) : 'Updated settings'
  const more = nodeTitles.length > 1 ? ` +${nodeTitles.length - 1}` : ''
  return `${what} · ${first}${more}`
}

/** The fake step line a working task shows. */
export function workingStep(nodeTitles: readonly string[]): string {
  return `Changing ${nodeTitles[0] ?? 'the workflow'}…`
}

/** Undoes a finished task's change; the thread notes it. */
export function undo(id: string): void {
  const chat = find(id)
  if (!chat?.change || chat.change.undone) return
  chat.change = { ...chat.change, undone: true }
  chat.messages.push({
    role: 'assistant',
    text: `Undid: ${chat.change.summary}`
  })
  chat.updatedAt = Date.now()
}

/** Ends the agent's turn with a question for the user. */
export function forceWaiting(idOrScope?: string | null): void {
  const chat = pick(idOrScope)
  if (!chat) return
  stopTimer(chat.id)
  chat.status = 'waiting'
  chat.messages.push({ role: 'assistant', text: QUESTION, choices: CHOICES })
  chat.updatedAt = Date.now()
}

/** Ends the agent's turn with an error. */
export function forceFailed(idOrScope?: string | null): void {
  const chat = pick(idOrScope)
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
  scope: string,
  nodeIds: string[],
  nodeTitles: string[],
  text: string,
  status: PinStatus
): CanvasChat {
  const chat = ask(scope, nodeIds, nodeTitles, text)
  if (status === 'working') return chat
  if (status === 'waiting') forceWaiting(chat.id)
  else if (status === 'failed') forceFailed(chat.id)
  else finish(chat.id)
  if (status === 'seen') markSeen(chat.id)
  return chat
}

const TAB_STATUS: Partial<Record<PinStatus, TabChatStatus>> = {
  waiting: 'waiting',
  working: 'in-progress',
  done: 'unseen',
  seen: 'seen'
}
const TAB_ORDER: TabChatStatus[] = ['waiting', 'in-progress', 'unseen', 'seen']

const SHOWN_WHEN_HIDDEN: PinStatus[] = ['waiting', 'done', 'failed']

/**
 * Whether a chat's pin shows on the canvas. With pins hidden, only news
 * stays: a question, an unseen answer or a failure, plus the pin whose card
 * is open.
 */
export function pinShows(
  chat: Pick<CanvasChat, 'id' | 'status'>,
  {
    hidden,
    openId = openCardId.value
  }: { hidden: boolean; openId?: string | null }
): boolean {
  return (
    !hidden || SHOWN_WHEN_HIDDEN.includes(chat.status) || chat.id === openId
  )
}

/** Where the tune shows the hide-pins control. */
export function showsPinsControl(place: 'toolbar' | 'history'): boolean {
  const { pinsControl, canvasPins } = options.value
  return (
    canvasPins === 'on' && (pinsControl === place || pinsControl === 'both')
  )
}

/** The more urgent of two tab chat marks. */
export function moreUrgentTabStatus(
  a: TabChatStatus | undefined,
  b: TabChatStatus | undefined
): TabChatStatus | undefined {
  return TAB_ORDER.find((status) => status === a || status === b)
}

/** The tab mark a tab's canvas chats call for. Failed has no tab chat mark. */
export function canvasTabStatus(
  scope: string | null
): TabChatStatus | undefined {
  return chatsIn(scope)
    .map((chat) => TAB_STATUS[chat.status])
    .reduce<TabChatStatus | undefined>(
      (most, status) => moreUrgentTabStatus(most, status),
      undefined
    )
}

/** Drops this tab's canvas chats, or every tab's without a scope. */
export function resetChats(scope?: string | null): void {
  const dropped = scope === undefined ? chats.value : chatsIn(scope ?? null)
  for (const chat of dropped) stopTimer(chat.id)
  chats.value =
    scope === undefined
      ? []
      : chats.value.filter((chat) => chat.scope !== scope)
  openCardId.value = null
  panelChatId.value = null
  focusRequest.value = null
}

for (const chat of chats.value)
  if (chat.status === 'working' && !chat.held) startWork(chat)

/** A node a mock chat is about. */
export interface MockNode {
  id: string
  title: string
}

const MINUTE = 60_000

/**
 * Gives a workflow tab a few chats so the panel opens on its chat list: two
 * from the canvas, one working, one waiting for an answer, and one with a long
 * title. They stay in their state; the fake agent doesn't run them.
 */
export function seedMockChats(
  scope: string,
  nodes: { sampler?: MockNode; prompts: MockNode[] }
): void {
  resetChats(scope)
  const now = Date.now()
  const chat = (
    id: string,
    title: string,
    ago: number,
    status: PinStatus,
    about: MockNode[],
    messages: CanvasChatMessage[]
  ): CanvasChat => ({
    id: `mock-${id}-${now}`,
    scope,
    title,
    nodeIds: about.map((node) => node.id),
    nodeTitles: about.map((node) => node.title),
    status,
    messages,
    updatedAt: now - ago,
    held: true
  })
  const sampler = nodes.sampler ? [nodes.sampler] : []
  chats.value = [
    ...chats.value,
    chat(
      'sunset',
      'Swap the background for a sunset beach',
      25 * MINUTE,
      'working',
      [],
      [
        {
          role: 'user',
          text: 'Swap the background for a sunset beach, keep the subject.'
        }
      ]
    ),
    chat(
      'upscaler',
      'Pick an upscaler for print',
      2 * MINUTE,
      'waiting',
      [],
      [
        { role: 'user', text: 'I need this at 4K for print.' },
        {
          role: 'assistant',
          text: 'Which matters more for the print?',
          choices: ['Sharp detail', 'Fast renders']
        }
      ]
    ),
    chat('blur', 'Blurry faces', 3 * 60 * MINUTE, 'seen', sampler, [
      {
        role: 'user',
        text: 'Why are the faces blurry?',
        nodeTitles: sampler.map((n) => n.title)
      },
      {
        role: 'assistant',
        text: 'CFG is 1. Raise it to 6 and add 8 more steps.'
      }
    ]),
    chat(
      'batch',
      'Turn this portrait workflow into a batch job that renders twelve seeds and saves each to its own folder',
      26 * 60 * MINUTE,
      'seen',
      [],
      [
        { role: 'user', text: 'Make this a batch job with twelve seeds.' },
        {
          role: 'assistant',
          text: 'Done. Each seed now saves to its own folder under output/portraits.'
        }
      ]
    ),
    chat(
      'prompts',
      'Tighten both prompts',
      3 * 24 * 60 * MINUTE,
      'done',
      nodes.prompts,
      [
        {
          role: 'user',
          text: 'Make these prompts shorter.',
          nodeTitles: nodes.prompts.map((n) => n.title)
        },
        {
          role: 'assistant',
          text: 'Both prompts are now under 40 words and keep the lighting cues.'
        }
      ]
    )
  ]
}
