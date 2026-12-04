import { chunk } from 'es-toolkit'

import type {
  ActorQuestion,
  ActorTone,
  CanvasChat,
  PinStatus,
  SubtaskKind
} from './des1270'
import { RESULT_MS, chats, stop, titleFor } from './des1270'

/** A node the fake lead can hand to a subagent. */
export interface PlanNode {
  id: string
  title: string
  type: string
}

/** One piece of a lead request: the kind of work and the nodes it touches. */
export interface PlannedSubtask {
  kind: SubtaskKind
  nodes: PlanNode[]
}

const MAX_SUBTASKS = 3
const NODES_PER_SUBTASK = 2

const MATCHERS: [SubtaskKind, RegExp][] = [
  ['sampler', /^KSampler/],
  ['upscaler', /VAEDecode|SaveImage|PreviewImage|Upscale/],
  ['prompt', /CLIPTextEncode/]
]

/**
 * How the fake lead splits a request: a sampler, an output and a prompt
 * group when the graph has them, otherwise the nodes in up to three chunks.
 */
export function planSubtasks(nodes: readonly PlanNode[]): PlannedSubtask[] {
  const matched = MATCHERS.flatMap(([kind, pattern]) => {
    const group = nodes
      .filter((node) => pattern.test(node.type))
      .slice(0, NODES_PER_SUBTASK)
    return group.length ? [{ kind, nodes: group }] : []
  })
  if (matched.length >= 2) return matched.slice(0, MAX_SUBTASKS)
  if (!nodes.length) return []
  return chunk([...nodes], Math.ceil(nodes.length / MAX_SUBTASKS))
    .slice(0, MAX_SUBTASKS)
    .map((group) => ({ kind: 'settings', nodes: group }))
}

const KEEP_OUTPUT = 'Keep the current output'

const UPSCALER_QUESTION: ActorQuestion = {
  text: 'Which upscaler should I swap in?',
  choices: [
    { label: '4x-UltraSharp', hint: 'Recommended', cost: 8 },
    { label: 'RealESRGAN 2×', cost: 4 },
    { label: KEEP_OUTPUT }
  ]
}

const CONFIRM_QUESTION: ActorQuestion = {
  text: 'This changes the look a lot. Go ahead?',
  choices: [{ label: 'Go ahead' }, { label: 'Keep it as it was' }]
}

interface SubtaskLines {
  task: string
  step: string
  question: ActorQuestion
  failure: string
  resumed: (answer: string) => string
  summary: (answer?: string) => string
}

const LINES: Record<SubtaskKind, SubtaskLines> = {
  sampler: {
    task: 'Raise sampler steps',
    step: 'Raising sampler steps…',
    question: CONFIRM_QUESTION,
    failure: 'The sampler rejected 30 steps.',
    resumed: () => 'Raising sampler steps…',
    summary: () => 'Steps 20 → 30'
  },
  upscaler: {
    task: 'Swap upscaler',
    step: 'Swapping upscaler…',
    question: UPSCALER_QUESTION,
    failure: 'Couldn’t load 4x-UltraSharp.',
    resumed: (answer) =>
      answer === KEEP_OUTPUT
        ? 'Leaving the output as it is…'
        : `Adding ${answer}…`,
    summary: (answer) =>
      answer === KEEP_OUTPUT
        ? 'Kept the current output'
        : `Upscaler → ${answer ?? '4x-UltraSharp'}`
  },
  prompt: {
    task: 'Tighten prompt',
    step: 'Tightening the prompt…',
    question: CONFIRM_QUESTION,
    failure: 'The prompt node is locked.',
    resumed: () => 'Tightening the prompt…',
    summary: () => 'Prompt cut to 32 words'
  },
  settings: {
    task: 'Tune settings',
    step: 'Tuning settings…',
    question: CONFIRM_QUESTION,
    failure: 'The node didn’t accept the change.',
    resumed: () => 'Tuning settings…',
    summary: () => 'Updated settings'
  }
}

const CREW: [string, ActorTone][] = [
  ['Ada', 'azure'],
  ['Milo', 'plum'],
  ['Juno', 'magenta']
]

const WORK_MS: Record<SubtaskKind, number> = {
  sampler: 3500,
  upscaler: 2000,
  prompt: 5000,
  settings: 4000
}
const RESUME_MS = 2500

const timers = new Map<string, ReturnType<typeof setTimeout>>()

function clearTimer(id: string): void {
  clearTimeout(timers.get(id))
  timers.delete(id)
}

function schedule(id: string, ms: number, run: (id: string) => void): void {
  clearTimer(id)
  timers.set(
    id,
    setTimeout(() => {
      timers.delete(id)
      run(id)
    }, ms)
  )
}

function find(id: string): CanvasChat | undefined {
  return chats.value.find((chat) => chat.id === id)
}

function actorChat(id: string): CanvasChat | undefined {
  const chat = find(id)
  return chat?.actor ? chat : undefined
}

const where = (titles: readonly string[]) =>
  `${titles[0] ?? 'Workflow'}${titles.length > 1 ? ` +${titles.length - 1}` : ''}`

const ROSTER_ORDER: PinStatus[] = [
  'waiting',
  'failed',
  'working',
  'done',
  'seen'
]

/** A lead's subagent chats, the ones that need you first. */
export function subtasksOf(leadId: string): CanvasChat[] {
  const lead = find(leadId)
  return (lead?.subtaskIds ?? [])
    .flatMap((id) => find(id) ?? [])
    .sort(
      (a, b) => ROSTER_ORDER.indexOf(a.status) - ROSTER_ORDER.indexOf(b.status)
    )
}

const ON_CANVAS: PinStatus[] = ['working', 'waiting', 'failed']

/** Whether a subagent still shows as an actor on the canvas: working, asking or failed. */
export const actorOnCanvas = (chat: CanvasChat): boolean =>
  !!chat.actor && ON_CANVAS.includes(chat.status)

const LEAD_ORDER: PinStatus[] = ['waiting', 'working', 'failed']

function syncLead(leadId: string): void {
  const lead = find(leadId)
  if (!lead) return
  const statuses = subtasksOf(leadId).map((chat) => chat.status)
  const next = LEAD_ORDER.find((status) => statuses.includes(status))
  if (next) {
    lead.status = next
  } else if (lead.status !== 'done' && lead.status !== 'seen') {
    lead.status = 'done'
    lead.messages.push({
      role: 'assistant',
      text: `All ${statuses.length} tasks finished.`
    })
  }
  lead.updatedAt = Date.now()
}

function startActor(id: string): void {
  const chat = actorChat(id)
  if (!chat?.actor) return
  chat.status = 'working'
  const asks = chat.actor.kind === 'upscaler' && !chat.actor.answer
  if (asks) schedule(id, WORK_MS.upscaler, askActor)
  else
    schedule(
      id,
      chat.actor.answer ? RESUME_MS : WORK_MS[chat.actor.kind],
      finishActor
    )
}

/**
 * Sends a request to the lead: it splits the work across subagents on node
 * groups, logs a "Started" line for each and sets them working. Continues the
 * given lead, or starts one.
 */
export function orchestrate(
  scope: string,
  text: string,
  nodes: readonly PlanNode[],
  leadId?: string | null
): CanvasChat | undefined {
  const plan = planSubtasks(nodes)
  if (!plan.length) return undefined
  const now = Date.now()
  const existing = leadId ? find(leadId) : undefined
  const id = existing?.id ?? `lead-${now}-${chats.value.length}`
  const offset = existing?.subtaskIds?.length ?? 0
  const subtasks: CanvasChat[] = plan.map((planned, i) => {
    const [name, tone] = CREW[(offset + i) % CREW.length]
    const lines = LINES[planned.kind]
    return {
      id: `${id}-sub-${offset + i}`,
      scope,
      title: lines.task,
      nodeIds: planned.nodes.map((node) => node.id),
      nodeTitles: planned.nodes.map((node) => node.title),
      status: 'working',
      messages: [{ role: 'user', text: `${lines.task}. You said: “${text}”` }],
      updatedAt: now,
      held: true,
      actor: {
        leadId: id,
        name,
        tone,
        kind: planned.kind,
        task: lines.task,
        step: lines.step,
        startedAt: now + i * 250
      }
    }
  })
  const lead: CanvasChat = existing ?? {
    id,
    scope,
    title: titleFor(text),
    nodeIds: [],
    nodeTitles: [],
    status: 'working',
    messages: [],
    updatedAt: now,
    held: true,
    subtaskIds: []
  }
  chats.value = [
    ...chats.value.filter((chat) => chat.id !== id),
    lead,
    ...subtasks
  ]
  const live = find(id)
  if (!live) return undefined
  live.messages.push({ role: 'user', text })
  for (const sub of subtasks)
    live.messages.push({
      role: 'assistant',
      text: `Started · ${sub.actor?.name}: ${sub.title}`
    })
  live.subtaskIds = [...(live.subtaskIds ?? []), ...subtasks.map((s) => s.id)]
  for (const sub of subtasks) startActor(sub.id)
  syncLead(id)
  return live
}

/** Ends a subagent's task with its change; the result shows as a pill for a moment. */
export function finishActor(id: string): void {
  const chat = actorChat(id)
  if (!chat?.actor) return
  clearTimer(id)
  const summary = `${LINES[chat.actor.kind].summary(chat.actor.answer)} · ${where(chat.nodeTitles)}`
  chat.status = 'done'
  chat.change = { summary }
  chat.actor.fresh = true
  chat.messages.push({ role: 'assistant', text: `Done: ${summary}` })
  chat.updatedAt = Date.now()
  setTimeout(() => {
    const later = actorChat(id)
    if (later?.actor) later.actor.fresh = false
  }, RESULT_MS)
  syncLead(chat.actor.leadId)
}

/** Stops a subagent with its question: the scripted one for an upscaler, a confirm otherwise. */
export function askActor(id: string): void {
  const chat = actorChat(id)
  if (!chat?.actor) return
  clearTimer(id)
  const question = LINES[chat.actor.kind].question
  chat.status = 'waiting'
  chat.actor.question = question
  chat.actor.step = question.text
  chat.messages.push({
    role: 'assistant',
    text: question.text,
    choices: question.choices.map((choice) => choice.label)
  })
  chat.updatedAt = Date.now()
  syncLead(chat.actor.leadId)
}

/** Answers a subagent's question; it goes back to work with the answer. */
export function answerActor(id: string, answer: string): void {
  const chat = actorChat(id)
  if (!chat?.actor || chat.status !== 'waiting') return
  chat.messages.push({ role: 'user', text: answer })
  chat.actor.answer = answer
  chat.actor.question = undefined
  chat.actor.step = LINES[chat.actor.kind].resumed(answer)
  startActor(id)
  syncLead(chat.actor.leadId)
}

/** Ends a subagent's task with an error. */
export function failActor(id: string): void {
  const chat = actorChat(id)
  if (!chat?.actor) return
  clearTimer(id)
  const failure = LINES[chat.actor.kind].failure
  chat.status = 'failed'
  chat.actor.question = undefined
  chat.actor.step = failure
  chat.messages.push({ role: 'assistant', text: failure, error: true })
  chat.updatedAt = Date.now()
  syncLead(chat.actor.leadId)
}

/** Sets a failed subagent working on its task again. */
export function retryActor(id: string): void {
  const chat = actorChat(id)
  if (!chat?.actor || chat.status !== 'failed') return
  chat.messages.push({ role: 'user', text: 'Try again' })
  chat.actor.step = LINES[chat.actor.kind].step
  startActor(id)
  syncLead(chat.actor.leadId)
}

/** Stops a subagent; it leaves the canvas without a change. */
export function stopActor(id: string): void {
  const chat = actorChat(id)
  if (!chat?.actor) return
  clearTimer(id)
  stop(id)
  syncLead(chat.actor.leadId)
}

/** Sends a follow-up straight to one subagent. */
export function replyToActor(id: string, text: string): void {
  const chat = actorChat(id)
  if (!chat?.actor || !text.trim()) return
  chat.messages.push({ role: 'user', text })
  chat.actor.question = undefined
  chat.actor.step = LINES[chat.actor.kind].resumed(text)
  chat.actor.answer ??= text
  startActor(id)
  syncLead(chat.actor.leadId)
}

/** Leaves every subagent of a lead as it is now, for the tune scenarios. */
export function holdLead(leadId: string): void {
  for (const sub of subtasksOf(leadId)) clearTimer(sub.id)
}

for (const chat of chats.value) {
  if (!chat.actor) continue
  chat.actor.fresh = false
  if (chat.status === 'working') startActor(chat.id)
}
