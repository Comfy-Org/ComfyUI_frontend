import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { useIntervalFn } from '@vueuse/core'
import { computed, ref, watch } from 'vue'

import { i18n } from '@/i18n'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import type { RunCapacity } from '@/platform/queue/components/capacity/runCapacity'
import ComfyQueueButton from '@/platform/queue/components/run/ComfyQueueButton.vue'
import { useQueueSettingsStore } from '@/platform/queue/stores/queueSettingsStore'
import { useSettingStore } from '@/platform/settings/settingStore'
import workflowCanvas from '@/storybook/assets/workflow-canvas.webp'

import QueueStatus from './QueueStatus.vue'
import { formatRunningSubtitle } from './queueStatusFormat'
import type { QueueManagement, RunRow } from './queueStatusTypes'
import { repeatNumbers } from './repeatNumbers'

type Run = {
  id: string
  name: string
  state: 'running' | 'waiting' | 'notPutBack'
  progress: number
  runNumber?: number
  /** It was running when ComfyUI closed, so it starts over. */
  wasRunning?: boolean
  /** It comes from before the restart. */
  recovered?: boolean
}

type Args = {
  running: number
  waiting: string[]
  notPutBack: string[]
  canReorder: boolean
  canPause: boolean
  paused: boolean
  /** The queue comes from before a restart. */
  recovery: 'none' | 'restored' | 'offered'
  /** Cloud reports a plan limit, so waiting runs also say why they wait. */
  planLimit: number | null
  handle: 'grip' | 'number'
  notPutBackAs: 'row' | 'note'
  live: boolean
}

const CURRENT = 'Seedance intro clip'
const WAITING = [
  'Portrait with soft light',
  'Product shots',
  'Upscale to 4K',
  'Poster background',
]
const TICK_MS = 250

function useSimulatedQueue(args: Args) {
  const { t } = i18n.global
  const runs = ref<Run[]>([])
  const paused = ref(false)
  const recovery = ref<Args['recovery']>('none')
  const addedWhilePaused = ref(0)
  let count = 0

  const inState = (state: Run['state']) =>
    runs.value.filter((run) => run.state === state)
  const recoveredRuns = () => inState('waiting').filter((run) => run.recovered)
  const isOffered = (run: Run) =>
    recovery.value === 'offered' && run.state === 'waiting' && !!run.recovered
  const queuedRuns = () => inState('waiting').filter((run) => !isOffered(run))

  function createRuns(names: string[], state: Run['state']): Run[] {
    return names.map((name) => ({
      id: String(count++),
      name,
      state,
      progress: 0,
    }))
  }

  function numberRepeats() {
    const oldestFirst = [...runs.value].sort(
      (a, b) => Number(a.id) - Number(b.id),
    )
    const numbers = repeatNumbers(oldestFirst.map(({ name }) => name))
    oldestFirst.forEach((run, index) => (run.runNumber = numbers[index]))
  }

  function reset() {
    count = 0
    const isRecovered = args.recovery !== 'none'
    runs.value = [
      ...createRuns(args.notPutBack, 'notPutBack'),
      ...createRuns(Array(args.running).fill(CURRENT), 'running'),
      ...createRuns(args.waiting, 'waiting'),
    ]
    inState('running').forEach((run, index) => (run.progress = 34 + index * 21))
    inState('waiting').forEach((run) => (run.recovered = isRecovered))
    if (isRecovered && args.notPutBack.length === 0) {
      const [first] = inState('waiting')
      first.wasRunning = true
    }
    recovery.value = args.recovery
    paused.value = args.paused || isRecovered
    addedWhilePaused.value = 0
    numberRepeats()
  }

  function startNext() {
    if (paused.value) return
    const free = (args.planLimit ?? 1) - inState('running').length
    queuedRuns()
      .slice(0, Math.max(0, free))
      .forEach((run) => (run.state = 'running'))
  }

  function advance() {
    inState('running').forEach((run) => (run.progress += 1))
    runs.value = runs.value.filter((run) => run.progress < 100)
    startNext()
  }

  function add(name: string) {
    runs.value.push(...createRuns([name], 'waiting'))
    if (paused.value) addedWhilePaused.value++
    numberRepeats()
    startNext()
  }

  function reorder(id: string, index: number) {
    const moved = runs.value.find((run) => run.id === id)
    if (!moved) return
    const others = queuedRuns().filter((run) => run.id !== id)
    runs.value = [
      ...runs.value.filter((run) => run.state !== 'waiting' || isOffered(run)),
      ...others.slice(0, index),
      moved,
      ...others.slice(index),
    ]
  }

  function resume() {
    if (recovery.value === 'restored') recovery.value = 'none'
    paused.value = false
    addedWhilePaused.value = 0
    startNext()
  }

  function remove(shouldRemove: (run: Run) => boolean) {
    runs.value = runs.value.filter((run) => !shouldRemove(run))
    if (recoveredRuns().length === 0) recovery.value = 'none'
    startNext()
  }

  function recover() {
    recovery.value = 'restored'
    paused.value = true
  }

  function discard() {
    remove(isOffered)
    if (queuedRuns().length === 0) paused.value = false
  }

  function waitingReason(run: Run) {
    if (run.wasRunning) return t('queueStatus.wasRunning')
    return args.planLimit ? t('queue.capacity.waitingPlan') : undefined
  }

  function positionLabel(index: number, key: string) {
    return index === 0
      ? t('queueStatus.nextUp')
      : t(key, { position: index + 1 })
  }

  function waitingSubtitle(run: Run, index: number) {
    const reason = waitingReason(run)
    if (reason)
      return t('queueStatus.positionWithReason', {
        position: positionLabel(index, 'queueStatus.positionInQueue'),
        reason,
      })
    return positionLabel(
      index,
      args.handle === 'number'
        ? 'queueStatus.waiting'
        : 'queueStatus.queuedPosition',
    )
  }

  const rows = computed<RunRow[]>(() => {
    const base = (run: Run) => ({
      id: run.id,
      title: run.name,
      runNumber: run.runNumber,
      progress: run.progress,
    })
    return [
      ...inState('running').map((run): RunRow => ({
        ...base(run),
        status: 'running',
        subtitle: formatRunningSubtitle(run.progress, run.progress * 900),
      })),
      ...inState('notPutBack').map((run): RunRow => ({
        ...base(run),
        status: 'notPutBack',
        subtitle: t('queueStatus.notPutBackRow'),
      })),
      ...queuedRuns().map((run, index): RunRow => ({
        ...base(run),
        status: 'queued',
        held: args.planLimit !== null,
        subtitle: waitingSubtitle(run, index),
        subtitleAt: (place) => waitingSubtitle(run, place),
      })),
    ]
  })

  const management = computed<QueueManagement>(() => ({
    canReorder: args.canReorder,
    canPause: args.canPause,
    paused: paused.value,
    addedWhilePaused: addedWhilePaused.value,
    recovery:
      recovery.value === 'none'
        ? undefined
        : { kind: recovery.value, count: recoveredRuns().length },
    handle: args.handle,
    notPutBackAs: args.notPutBackAs,
  }))

  const capacity = computed<RunCapacity | null>(() =>
    args.planLimit
      ? {
          limit: args.planLimit,
          running: inState('running').length,
          waiting: queuedRuns().length,
          scope: 'plan',
          offer: { kind: 'none' },
        }
      : null,
  )

  return {
    add,
    advance,
    capacity,
    discard,
    isOffered,
    management,
    paused,
    recover,
    remove,
    reorder,
    reset,
    resume,
    rows,
  }
}

const meta: Meta<Args> = {
  title: 'Queue/Queue management',
  parameters: { layout: 'fullscreen' },
  argTypes: {
    recovery: {
      control: 'select',
      options: ['none', 'restored', 'offered'],
    },
    handle: { control: 'radio', options: ['grip', 'number'] },
    notPutBackAs: { control: 'radio', options: ['row', 'note'] },
    planLimit: { control: { type: 'number', min: 1, max: 25 } },
  },
  args: {
    running: 1,
    waiting: WAITING,
    notPutBack: [],
    canReorder: true,
    canPause: true,
    paused: false,
    recovery: 'none',
    planLimit: null,
    handle: 'grip',
    notPutBackAs: 'row',
    live: false,
  },
  render: (args) => ({
    components: { ComfyQueueButton, QueueStatus },
    setup() {
      useSettingStore().settingValues['Comfy.Queue.StatusToast'] = true
      const queue = useSimulatedQueue(args)
      const queueSettings = useQueueSettingsStore()
      watch(() => ({ ...args }), queue.reset, { immediate: true })

      function run() {
        for (let i = 0; i < queueSettings.batchCount; i++)
          queue.add('Character sheet')
      }
      useCommandStore().registerCommands([
        { id: 'Comfy.QueuePrompt', function: run },
        { id: 'Comfy.QueuePromptFront', function: run },
      ])
      useIntervalFn(() => {
        if (args.live) queue.advance()
      }, TICK_MS)

      return {
        ...queue,
        workflowCanvas,
        cancelAll: () =>
          queue.remove(
            (run) => run.state !== 'notPutBack' && !queue.isOffered(run),
          ),
        clearQueue: () =>
          queue.remove(
            (run) => run.state === 'waiting' && !queue.isOffered(run),
          ),
        removeOne: (id: string) => queue.remove((run) => run.id === id),
      }
    },
    template: `
      <div
        class="flex h-dvh flex-col items-end gap-1 bg-background bg-cover bg-top-right p-2"
        :style="{ backgroundImage: \`url(\${workflowCanvas})\` }"
      >
        <div class="floating-panel"><ComfyQueueButton /></div>
        <QueueStatus
          :rows
          :recents="[]"
          :capacity
          :management
          start-open
          @cancel="removeOne"
          @clear-queue="clearQueue"
          @cancel-all="cancelAll"
          @reorder="reorder"
          @pause="paused = true"
          @resume="resume"
          @recover="recover"
          @discard="discard"
          @dismiss-run="removeOne"
        />
      </div>
    `,
  }),
}

export default meta
type Story = StoryObj<Args>

/** Drag the grip, press Alt + arrow keys on it, or use Run next. */
export const Reorder: Story = {}

/** Option B: the position is the handle. It turns into the grip on hover. */
export const ReorderByNumber: Story = { args: { handle: 'number' } }

/** Everything moves: reorder, pause and resume while runs finish. */
export const Live: Story = { args: { live: true } }

/** Each waiting run shows its place and why it waits. */
export const ReorderWithPlanLimit: Story = {
  args: { planLimit: 3, running: 3, canPause: false },
}

/** The backend reports neither feature: the card stays as it is today. */
export const NotSupported: Story = {
  args: { canReorder: false, canPause: false },
}

/** The current run finishes. The rest waits for Resume queue. */
export const PausedWhileRunning: Story = { args: { paused: true } }

/** Nothing runs, so the chip says it is paused instead of spinning. */
export const Paused: Story = { args: { paused: true, running: 0 } }

/** The queue is already back, paused. One click starts it. */
export const RecoveredAfterRestart: Story = {
  args: { recovery: 'restored', running: 0 },
}

/** Option B: ask first. The runs come back paused, so it takes two clicks. */
export const RecoverAskFirst: Story = {
  args: { recovery: 'offered', running: 0 },
}

/** It was running both times ComfyUI closed, so it is not put back. */
export const RunNotPutBack: Story = {
  args: {
    recovery: 'restored',
    running: 0,
    notPutBack: ['Upscale to 4K'],
    waiting: ['Portrait with soft light', 'Product shots', 'Poster background'],
  },
}

/** Option B: the same message as a note on top of the card. */
export const RunNotPutBackAsNote: Story = {
  args: { ...RunNotPutBack.args, notPutBackAs: 'note' },
}

/** The run that was not put back was the only one. */
export const OnlyRunNotPutBack: Story = {
  args: { ...RunNotPutBack.args, recovery: 'none', waiting: [] },
}

/** Repeats, an unsaved workflow with and without a model, and a long name. */
export const RunNames: Story = {
  args: {
    waiting: [
      'Product shots',
      'Product shots',
      'Product shots',
      i18n.global.t('queueStatus.unsavedWithModel', { model: 'Flux 2 Dev' }),
      i18n.global.t('g.untitled'),
      'campaign_2026_autumn_hero_banner_with_soft_light_final_v12_approved',
      'campaign_2026_autumn_hero_banner_with_soft_light_final_v12_approved',
    ],
  },
}

export const ManyRuns: Story = {
  args: { waiting: Array.from({ length: 6 }, () => WAITING).flat() },
}
