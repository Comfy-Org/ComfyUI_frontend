import { computed, ref, shallowRef } from 'vue'

import { useSafeLocalStorage } from '@/platform/storage/useSafeStorage'
import type { ComfyBridge, RunResult } from '@/prototypes/des1417/bridge'

import { scenarios } from './scenarios'
import type {
  ApprovalAnswer,
  Live,
  Message,
  PersonTask,
  Prompt,
  Reply,
  ServerStatus,
  Step,
  StoryContext,
} from './types'

/** You: you reply. Step: every step waits. Auto: replies play by themselves. */
export type PlayMode = 'you' | 'step' | 'auto'

export type ChatEntry =
  | { id: number; kind: 'user'; text: string; pasted?: string }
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
const PERSON_POLL_MS = 150
const CONNECT_MS = 1100
const HOW_TO_TURN_ON =
  'To turn it on, open the Claude Code menu in ComfyUI’s top bar and switch on “Allow editing”.'

export function useStoryRunner() {
  const scenarioId = useSafeLocalStorage('des1417.scenario', scenarios[0].id)
  const mode = useSafeLocalStorage<PlayMode>('des1417.mode', 'you')
  const speed = useSafeLocalStorage('des1417.speed', 1)

  const entries = ref<ChatEntry[]>([])
  const replies = shallowRef<Reply[]>([])
  const prompt = shallowRef<Prompt | null>(null)
  const isAskingToEdit = ref(false)
  const isThinking = ref(false)
  const caption = ref<string | null>(null)
  const personTask = shallowRef<PersonTask | null>(null)
  const isConnected = ref(true)
  const serverStatus = ref<ServerStatus | null>(null)
  const isWaitingForNext = ref(false)

  const scenario = computed(
    () => scenarios.find(({ id }) => id === scenarioId.value) ?? scenarios[0],
  )

  let bridge: ComfyBridge | null = null
  let playId = 0
  let entryId = 0
  let resolveReply: ((reply: Reply) => void) | null = null
  let resolveApproval: ((answer: ApprovalAnswer) => void) | null = null
  let resolveReconnect: (() => void) | null = null
  let resolveNext: (() => void) | null = null
  let isEditing = false
  let stoppedByPerson = false
  let hasChanged = false
  let alwaysAllowed = false
  let target = ''
  let context: StoryContext | null = null

  function story(comfy: ComfyBridge): StoryContext {
    context ??= { comfy, run: null, progress: null }
    return context
  }

  function live<T>(value: Live<T>, comfy: ComfyBridge): T {
    return value instanceof Function ? value(story(comfy)) : value
  }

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

  async function askPerson(
    options: Reply[],
    play: number,
    unless?: Promise<unknown>,
    suggested = 0,
  ): Promise<Reply | null> {
    replies.value = options
    const answered = new Promise<Reply>((resolve) => (resolveReply = resolve))
    if (mode.value !== 'you')
      void wait(REPLY_DELAY_MS, play).then(() => reply(options[suggested]))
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
    const copied = chosen.pastes ? bridge?.copiedText() : null
    const pasted = copied && !text.includes(copied) ? copied : undefined
    add({ kind: 'user', text, pasted })
    resolveReply(chosen)
    resolveReply = null
  }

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
              : serverStatus.value === 'failed'
                ? 'Press “Reconnect” above the message box first.'
                : replies.value.length > 0
                  ? `This demo follows a script. Try “${replies.value[0].say}”.`
                  : 'This demo follows a script. Wait for the next suggestion, or restart.',
          ],
        },
      ],
    })
  }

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

  async function beginEditing(comfy: ComfyBridge, play: number) {
    while (!comfy.beginRequest(target)) {
      note('Could not edit: editing is turned off in ComfyUI')
      await say(
        [
          {
            p: [
              `Editing is turned off in ComfyUI, so I can’t change “${target}”. ${HOW_TO_TURN_ON}`,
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

  function runContinues(comfy: ComfyBridge): string {
    return comfy.runProgress() ? 'The run continues. ' : ''
  }

  function changesSoFar(): string {
    return hasChanged
      ? `What I changed so far is still in “${target}”, and the rest is not done. Undo in ComfyUI takes it back.`
      : `I have not changed anything in “${target}” yet.`
  }

  async function resumeIfStopped(comfy: ComfyBridge, play: number) {
    while (stoppedByPerson) {
      note('You stopped the editing in ComfyUI')
      await say(
        [
          {
            p: [
              `I stopped. ${runContinues(comfy)}${changesSoFar()} Editing is now turned off. ${HOW_TO_TURN_ON}`,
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

  async function followUntilDone(
    comfy: ComfyBridge,
    running: Promise<RunResult>,
    whileRunning: Reply[],
    play: number,
  ): Promise<RunResult> {
    const { workflow } = scenario.value
    const id = add({
      kind: 'activity',
      text: `Running “${workflow}”`,
      state: 'working',
    })
    const isRunning = ref(true)
    void running.then(() => (isRunning.value = false))
    const ticker = setInterval(() => {
      if (play !== playId || !isRunning.value) return clearInterval(ticker)
      const progress = comfy.runProgress()
      const entry = entries.value.find((candidate) => candidate.id === id)
      if (entry?.kind !== 'activity') return
      entry.text = progress?.step
        ? `Running “${workflow}”, step ${progress.step} of ${progress.steps}`
        : `Running “${workflow}”`
    }, 200)
    await wait(1200, play)
    for (let turn = 0; isRunning.value; turn++) {
      if (mode.value !== 'you' && turn >= whileRunning.length) break
      const asked = await askPerson(whileRunning, play, running, turn)
      if (!asked) break
      story(comfy).progress = comfy.runProgress()
      await playSteps(comfy, asked.next ?? [], play)
    }
    const result = await running
    await checkCurrent(play)
    story(comfy).run = result
    settle(
      id,
      result.outcome === 'finished'
        ? `Ran “${workflow}”`
        : `Did not finish “${workflow}”`,
      result.outcome === 'finished' ? 'done' : 'stopped',
    )
    return result
  }

  async function playRun(
    comfy: ComfyBridge,
    step: Extract<Step, { do: 'run' }>,
    play: number,
  ): Promise<boolean> {
    const { outcome } = await followUntilDone(
      comfy,
      comfy.run(scenario.value.workflow),
      step.whileRunning,
      play,
    )
    if (outcome === 'finished') return true
    await say(outcome === 'stopped' ? step.stopped : step.refused, play)
    return false
  }

  async function waitForPerson(
    comfy: ComfyBridge,
    task: PersonTask,
    play: number,
  ) {
    comfy.forgetCopied()
    personTask.value = task
    while (personTask.value === task && !task.isDone(comfy)) {
      await new Promise((resolve) => setTimeout(resolve, PERSON_POLL_MS))
      await checkCurrent(play)
    }
    if (personTask.value !== task) return false
    personTask.value = null
    return true
  }

  async function askOrWait(
    comfy: ComfyBridge,
    { replies: options, orTask }: Extract<Step, { do: 'user' }>,
    play: number,
  ): Promise<Reply | null> {
    if (!orTask) return askPerson(options, play)
    void waitForPerson(comfy, orTask, play).then((isDone) => {
      if (isDone) replies.value = options
    })
    const chosen = await askPerson(
      options.filter(({ pastes }) => !pastes),
      play,
    )
    personTask.value = null
    return chosen
  }

  async function reconnect(comfy: ComfyBridge, play: number) {
    serverStatus.value = 'failed'
    const pressed = new Promise<void>((resolve) => (resolveReconnect = resolve))
    if (mode.value !== 'you')
      void wait(REPLY_DELAY_MS, play).then(pressReconnect)
    await pressed
    await checkCurrent(play)
    serverStatus.value = 'connecting'
    await wait(CONNECT_MS, play)
    comfy.setConnected(['claude'])
    isConnected.value = true
    serverStatus.value = 'connected'
    await wait(CONNECT_MS, play)
    serverStatus.value = null
    add({ kind: 'activity', text: 'Reconnected to ComfyUI', state: 'done' })
  }

  function pressReconnect() {
    resolveReconnect?.()
    resolveReconnect = null
  }

  async function doPersonTask(task = personTask.value) {
    if (task && bridge && task === personTask.value) await task.act(bridge)
  }

  async function playSteps(comfy: ComfyBridge, steps: Step[], play: number) {
    for (const step of steps) {
      switch (step.do) {
        case 'user': {
          for (;;) {
            comfy.setWaitingForAnswer(entries.value.length > 0)
            prompt.value = step.prompt ?? null
            const chosen = await askOrWait(comfy, step, play)
            prompt.value = null
            comfy.setWaitingForAnswer(false)
            await playSteps(comfy, chosen?.next ?? [], play)
            if (!chosen?.asksAgain) break
          }
          break
        }
        case 'hideErrorNotice':
          comfy.hideErrorNotice(scenario.value.workflow)
          break
        case 'person':
          if (mode.value !== 'you')
            void wait(REPLY_DELAY_MS, play).then(() => doPersonTask(step))
          await waitForPerson(comfy, step, play)
          break
        case 'reconnect':
          await reconnect(comfy, play)
          break
        case 'say':
          await gate(play)
          await say(live(step.message, comfy), play)
          break
        case 'tool': {
          await gate(play)
          const id = add({
            kind: 'activity',
            text: step.doing,
            state: 'working',
          })
          await wait(step.ms, play)
          await step.act?.(comfy)
          await checkCurrent(play)
          settle(id, step.done, step.fails ? 'stopped' : 'done')
          break
        }
        case 'askToEdit':
          await gate(play)
          await getApproval(step, play)
          break
        case 'startEditing':
          hasChanged = false
          target = step.workflow ?? scenario.value.workflow
          await beginEditing(comfy, play)
          break
        case 'edit': {
          await gate(play)
          await resumeIfStopped(comfy, play)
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
          {
            const done = live(step.done, comfy)
            const ops = live(step.ops, comfy)
            comfy.edit(target, ops)
            hasChanged ||= ops.length > 0
            settle(id, done)
          }
          await wait(EDIT_MS, play)
          break
        }
        case 'doneEditing':
          isEditing = false
          stoppedByPerson = false
          caption.value = null
          comfy.endRequest()
          break
        case 'run':
          await gate(play)
          if (!(await playRun(comfy, step, play))) return
          break
        case 'followRun': {
          const { outcome } = await followUntilDone(
            comfy,
            comfy.followRun(),
            step.whileRunning,
            play,
          )
          if (outcome !== 'finished') await say(step.stopped, play)
          break
        }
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

  async function play(comfy: ComfyBridge) {
    stop()
    const current = playId
    bridge = comfy
    target = scenario.value.workflow
    isConnected.value = scenario.value.setup.connected?.length !== 0
    comfy.setSpeed(speed.value)
    comfy.on('editingAllowed', (allowed) => {
      if (current !== playId || allowed || !isEditing) return
      isEditing = false
      stoppedByPerson = true
    })
    await playSteps(comfy, scenario.value.steps, current)
  }

  function stop() {
    playId++
    bridge = null
    entries.value = []
    replies.value = []
    prompt.value = null
    caption.value = null
    isAskingToEdit.value = false
    isThinking.value = false
    isEditing = false
    alwaysAllowed = false
    stoppedByPerson = false
    personTask.value = null
    serverStatus.value = null
    resolveReconnect = null
    context = null
    resolveReply = null
    resolveApproval = null
    next()
  }

  function note(text: string) {
    add({ kind: 'activity', text, state: 'stopped' })
  }

  function closePrompt() {
    prompt.value = null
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
    prompt,
    isAskingToEdit,
    isThinking,
    caption,
    personTask,
    isConnected,
    serverStatus,
    isWaitingForNext,
    play,
    stop,
    next,
    reply,
    send,
    answerApproval,
    closePrompt,
    doPersonTask,
    pressReconnect,
    setScenario,
    setMode,
    setSpeed,
  }
}

export type StoryRunner = ReturnType<typeof useStoryRunner>
