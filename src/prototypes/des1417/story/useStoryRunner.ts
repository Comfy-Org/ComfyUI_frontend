import { computed, ref, shallowRef } from 'vue'

import { useSafeLocalStorage } from '@/platform/storage/useSafeStorage'
import type { ComfyBridge } from '@/prototypes/des1417/bridge'

import { fixErrors, fixWhileAway } from './fixErrors'
import type {
  ApprovalAnswer,
  Message,
  Reply,
  Scenario,
  Step,
  StoryContext,
} from './types'

export const scenarios: Scenario[] = [fixErrors, fixWhileAway]

/** You: you reply. Step: every step waits. Auto: replies play by themselves. */
export type PlayMode = 'you' | 'step' | 'auto'

export type ChatEntry =
  | { id: number; kind: 'user'; text: string }
  | { id: number; kind: 'assistant'; message: Message }
  | {
      id: number
      kind: 'activity'
      text: string
      state: 'working' | 'done' | 'stopped'
    }

type EntryContent = ChatEntry extends infer Entry
  ? Entry extends ChatEntry
    ? Omit<Entry, 'id'>
    : never
  : never

const REPLY_DELAY_MS = 1600
const TYPING_MS = 700
const EDIT_MS = 1100
const HOW_TO_TURN_ON =
  'To turn it on, open the Claude Code menu in ComfyUI’s top bar and choose “Let Claude Code edit”.'

export function useStoryRunner() {
  const scenarioId = useSafeLocalStorage('des1417.scenario', scenarios[0].id)
  const mode = useSafeLocalStorage<PlayMode>('des1417.mode', 'you')
  const speed = useSafeLocalStorage('des1417.speed', 1)

  const entries = ref<ChatEntry[]>([])
  const replies = shallowRef<Reply[]>([])
  const isAskingToEdit = ref(false)
  const isThinking = ref(false)
  const caption = ref<string | null>(null)
  const isWaitingForNext = ref(false)

  const scenario = computed(
    () => scenarios.find(({ id }) => id === scenarioId.value) ?? scenarios[0],
  )

  let bridge: ComfyBridge | null = null
  let playId = 0
  let entryId = 0
  let resolveReply: ((reply: Reply) => void) | null = null
  let resolveApproval: ((answer: ApprovalAnswer) => void) | null = null
  let resolveNext: (() => void) | null = null
  let isEditing = false
  let stoppedByPerson = false
  let alwaysAllowed = false
  const context: StoryContext = { run: null, progress: null }

  function add(content: EntryContent): number {
    const id = ++entryId
    entries.value.push({ ...content, id })
    return id
  }

  function settle(
    id: number,
    text: string,
    state: 'done' | 'stopped' = 'done',
  ) {
    const entry = entries.value.find((candidate) => candidate.id === id)
    if (entry?.kind === 'activity') Object.assign(entry, { text, state })
  }

  /** Never settles for a story that has ended, so its steps stop there. */
  function checkCurrent(play: number): Promise<void> {
    return new Promise((resolve) => {
      if (play === playId) resolve()
    })
  }

  async function wait(ms: number, play: number) {
    await new Promise((resolve) => setTimeout(resolve, ms / speed.value))
    await checkCurrent(play)
  }

  async function gate(play: number) {
    if (mode.value !== 'step') return
    isWaitingForNext.value = true
    await new Promise<void>((resolve) => (resolveNext = resolve))
    await checkCurrent(play)
  }

  function next() {
    isWaitingForNext.value = false
    resolveNext?.()
    resolveNext = null
  }

  async function say(message: Message, play: number) {
    if (message.length === 0) return
    isThinking.value = true
    await wait(TYPING_MS, play)
    isThinking.value = false
    add({ kind: 'assistant', message })
  }

  /** Shows the replies and waits for one, or for `unless` to settle first. */
  async function askPerson(
    options: Reply[],
    play: number,
    unless?: Promise<unknown>,
  ): Promise<Reply | null> {
    replies.value = options
    const answered = new Promise<Reply>((resolve) => (resolveReply = resolve))
    if (mode.value !== 'you')
      void wait(REPLY_DELAY_MS, play).then(() => reply(options[0]))
    const chosen = await (unless
      ? Promise.race([answered, unless.then(() => null)])
      : answered)
    await checkCurrent(play)
    replies.value = []
    resolveReply = null
    return chosen
  }

  function reply(chosen: Reply, text = chosen.say) {
    if (!resolveReply || !replies.value.includes(chosen)) return
    add({ kind: 'user', text })
    resolveReply(chosen)
    resolveReply = null
  }

  /** Typed text counts when it roughly matches one of the shown replies. */
  function send(text: string) {
    const match = replies.value.find((option) => option.match.test(text))
    if (match) {
      reply(match, text)
      return
    }
    add({ kind: 'user', text })
    add({
      kind: 'assistant',
      message: [
        {
          p: [
            isAskingToEdit.value
              ? 'Answer the question above the message box first.'
              : replies.value.length > 0
                ? `This demo follows a script. Try “${replies.value[0].say}”.`
                : 'This demo follows a script. Wait for the next suggestion, or restart.',
          ],
        },
      ],
    })
  }

  /** The assistant's own prompt. An approval lasts for the whole request. */
  async function getApproval(
    step: Extract<Step, { do: 'askToEdit' }>,
    play: number,
  ) {
    while (!alwaysAllowed) {
      isAskingToEdit.value = true
      const answered = new Promise<ApprovalAnswer>(
        (resolve) => (resolveApproval = resolve),
      )
      if (mode.value !== 'you')
        void wait(REPLY_DELAY_MS, play).then(() => answerApproval('once'))
      const answer = await answered
      await checkCurrent(play)
      if (answer !== 'denied') {
        alwaysAllowed = answer === 'always'
        add({
          kind: 'activity',
          text: alwaysAllowed
            ? 'You always allow editing'
            : 'You allowed editing',
          state: 'done',
        })
        return
      }
      note('You did not allow editing')
      await say(step.denied, play)
      await askPerson([step.askAgain], play)
    }
  }

  function answerApproval(answer: ApprovalAnswer) {
    isAskingToEdit.value = false
    resolveApproval?.(answer)
    resolveApproval = null
  }

  /** ComfyUI refuses while the person has editing turned off there. */
  async function beginEditing(comfy: ComfyBridge, play: number) {
    while (!comfy.beginRequest(scenario.value.workflow)) {
      note('Could not edit: editing is turned off in ComfyUI')
      await say(
        [
          {
            p: [
              `Editing is turned off in ComfyUI, so I can’t change “${scenario.value.workflow}”. ${HOW_TO_TURN_ON}`,
            ],
          },
        ],
        play,
      )
      await askPerson(
        [{ say: 'Try again', match: /\b(try|again|go|yes|ok|done)\b/i }],
        play,
      )
    }
    isEditing = true
    stoppedByPerson = false
  }

  /** Stopping the editing does not stop a run, so the chat says so. */
  function runContinues(comfy: ComfyBridge): string {
    return comfy.runProgress() ? 'The run continues. ' : ''
  }

  /** After the person stops the editing: says so and waits to be asked again. */
  async function resumeIfStopped(comfy: ComfyBridge, play: number) {
    while (stoppedByPerson) {
      note('You stopped the editing in ComfyUI')
      await say(
        [
          {
            p: [
              `I stopped. ${runContinues(comfy)}What I changed so far is still in “${scenario.value.workflow}”, and the rest is not done. Undo in ComfyUI takes it back. Editing is now turned off. ${HOW_TO_TURN_ON}`,
            ],
          },
        ],
        play,
      )
      await askPerson(
        [{ say: 'Carry on', match: /\b(carry|continue|go|resume|yes|ok)\b/i }],
        play,
      )
      await beginEditing(comfy, play)
    }
  }

  async function playRun(
    comfy: ComfyBridge,
    step: Extract<Step, { do: 'run' }>,
    play: number,
  ): Promise<boolean> {
    const { workflow } = scenario.value
    const id = add({
      kind: 'activity',
      text: `Running “${workflow}”`,
      state: 'working',
    })
    const isRunning = ref(true)
    const running = comfy.run(workflow).then((result) => {
      isRunning.value = false
      return result
    })
    const ticker = setInterval(() => {
      if (play !== playId || !isRunning.value) return clearInterval(ticker)
      const progress = comfy.runProgress()
      const entry = entries.value.find((candidate) => candidate.id === id)
      if (progress?.step && entry?.kind === 'activity')
        entry.text = `Running “${workflow}”, step ${progress.step} of ${progress.steps}`
    }, 200)
    await wait(1200, play)
    while (isRunning.value) {
      const asked = await askPerson(step.whileRunning, play, running)
      if (!asked) break
      context.progress = comfy.runProgress()
      await playSteps(comfy, asked.next ?? [], play)
      if (mode.value !== 'you') await running
    }
    const result = await running
    await checkCurrent(play)
    context.run = result
    const { outcome } = result
    settle(
      id,
      outcome === 'finished'
        ? `Ran “${workflow}”`
        : `Did not finish “${workflow}”`,
      outcome === 'finished' ? 'done' : 'stopped',
    )
    if (outcome === 'finished') return true
    await say(outcome === 'stopped' ? step.stopped : step.refused, play)
    return false
  }

  async function playSteps(comfy: ComfyBridge, steps: Step[], play: number) {
    for (const step of steps) {
      await resumeIfStopped(comfy, play)
      switch (step.do) {
        case 'user': {
          comfy.setWaitingForAnswer(entries.value.length > 0)
          for (;;) {
            const chosen = await askPerson(step.replies, play)
            await playSteps(comfy, chosen?.next ?? [], play)
            if (!chosen?.asksAgain) break
          }
          comfy.setWaitingForAnswer(false)
          break
        }
        case 'hideErrorNotice':
          comfy.hideErrorNotice(scenario.value.workflow)
          break
        case 'say':
          await gate(play)
          await say(
            typeof step.message === 'function'
              ? step.message(context)
              : step.message,
            play,
          )
          break
        case 'tool': {
          await gate(play)
          const id = add({
            kind: 'activity',
            text: step.doing,
            state: 'working',
          })
          await wait(step.ms, play)
          settle(id, step.done)
          break
        }
        case 'askToEdit':
          await gate(play)
          await getApproval(step, play)
          break
        case 'startEditing':
          await beginEditing(comfy, play)
          break
        case 'edit': {
          await gate(play)
          const id = add({
            kind: 'activity',
            text: step.doing,
            state: 'working',
          })
          await wait(EDIT_MS / 2, play)
          if (stoppedByPerson) {
            settle(id, step.doing, 'stopped')
            await resumeIfStopped(comfy, play)
          }
          comfy.edit(scenario.value.workflow, step.ops)
          settle(id, step.done)
          await wait(EDIT_MS, play)
          break
        }
        case 'doneEditing':
          isEditing = false
          caption.value = null
          comfy.endRequest()
          break
        case 'run':
          await gate(play)
          if (!(await playRun(comfy, step, play))) return
          break
        case 'openTab':
          await gate(play)
          caption.value = step.caption
          await comfy.openWorkflow(step.workflow)
          await checkCurrent(play)
          break
        case 'wait':
          await wait(step.ms, play)
      }
    }
  }

  /** Plays the chosen scenario against a ComfyUI that has just loaded. */
  async function play(comfy: ComfyBridge) {
    stop()
    const current = playId
    bridge = comfy
    comfy.setSpeed(speed.value)
    comfy.on('editingAllowed', (allowed) => {
      if (current !== playId) return
      if (allowed) {
        add({
          kind: 'activity',
          text: 'You turned editing back on in ComfyUI',
          state: 'done',
        })
      } else if (isEditing) {
        isEditing = false
        stoppedByPerson = true
      } else {
        note(
          `You turned off editing in ComfyUI. ${runContinues(comfy)}I can’t edit until you turn it back on.`,
        )
      }
    })
    await playSteps(comfy, scenario.value.steps, current)
  }

  /** Ends the story and empties the chat. */
  function stop() {
    playId++
    bridge = null
    entries.value = []
    replies.value = []
    caption.value = null
    isAskingToEdit.value = false
    isThinking.value = false
    isEditing = false
    alwaysAllowed = false
    stoppedByPerson = false
    context.run = null
    context.progress = null
    resolveReply = null
    resolveApproval = null
    next()
  }

  /** A line about something the person did, outside the script. */
  function note(text: string) {
    add({ kind: 'activity', text, state: 'stopped' })
  }

  function setScenario(id: string) {
    scenarioId.value = id
  }

  function setMode(value: PlayMode) {
    mode.value = value
  }

  function setSpeed(value: number) {
    speed.value = value
    bridge?.setSpeed(value)
  }

  return {
    scenarioId,
    scenario,
    mode,
    speed,
    entries,
    replies,
    isAskingToEdit,
    isThinking,
    caption,
    isWaitingForNext,
    play,
    stop,
    next,
    reply,
    send,
    answerApproval,
    note,
    setScenario,
    setMode,
    setSpeed,
  }
}

export type StoryRunner = ReturnType<typeof useStoryRunner>
