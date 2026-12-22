import Dialog from '@comfyorg/design-system/dialog/Dialog'
import DialogContent from '@comfyorg/design-system/dialog/DialogContent'
import DialogOverlay from '@comfyorg/design-system/dialog/DialogOverlay'
import DialogPortal from '@comfyorg/design-system/dialog/DialogPortal'
import DialogTitle from '@comfyorg/design-system/dialog/DialogTitle'
import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { useIntervalFn } from '@vueuse/core'
import { computed, onScopeDispose, ref, watch, watchEffect } from 'vue'

import { i18n } from '@/i18n'
import UnifiedPricingTable from '@/platform/billing/components/UnifiedPricingTable.vue'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import type {
  RunCapacity,
  WaitReason,
} from '@/platform/queue/components/capacity/runCapacity'
import { waitReasonKey } from '@/platform/queue/components/capacity/runCapacity'
import ComfyQueueButton from '@/platform/queue/components/run/ComfyQueueButton.vue'
import { useQueueSettingsStore } from '@/platform/queue/stores/queueSettingsStore'
import { setMockRunCapacity } from '@/platform/queue/testing/useRunCapacity'
import { useSettingStore } from '@/platform/settings/settingStore'
import workflowCanvas from '@/storybook/assets/workflow-canvas.webp'
import { personalPlans } from '@/storybook/mocks/personalPlans'
import { setBillingCapabilitiesMock } from '@/storybook/mocks/useBillingCapabilities'
import { setBillingContextMock } from '@/storybook/mocks/useBillingContext'
import { setPaywallMock } from '@/storybook/mocks/useSubscriptionPaywall'

import QueueStatus from './QueueStatus.vue'
import { formatRunningSubtitle } from './queueStatusFormat'
import type { BatchOutcome, RecentResult, RunRow } from './queueStatusTypes'

type Plan = Pick<RunCapacity, 'limit' | 'scope' | 'offer'>

const PLANS = {
  Free: {
    limit: 1,
    scope: 'plan',
    offer: { kind: 'upgrade', planName: 'Creator', limit: 3 },
  },
  Creator: {
    limit: 3,
    scope: 'plan',
    offer: { kind: 'upgrade', planName: 'Pro', limit: 5 },
  },
  Pro: {
    limit: 5,
    scope: 'plan',
    offer: { kind: 'upgrade', planName: 'Team', limit: 25 },
  },
  'Team member': {
    limit: 25,
    scope: 'workspace',
    offer: { kind: 'askOwner' },
  },
  'Team owner': {
    limit: 25,
    scope: 'workspace',
    offer: { kind: 'contactSales' },
  },
  Enterprise: {
    limit: 40,
    scope: 'workspace',
    offer: { kind: 'contactSales' },
  },
  'Partner nodes': { limit: 5, scope: 'partner', offer: { kind: 'none' } },
} satisfies Record<string, Plan>

type PlanName = keyof typeof PLANS

type Args = {
  plan: PlanName
  running: number
  /** Slots that other members of the workspace use. */
  teammates: number
  waiting: number
  /** Runs that wait on something a bigger plan does not fix. */
  waitingElsewhere: ('provider' | 'machine')[]
  failed: number
  /** Off is what production shows until Cloud reports a limit. */
  limitReported: boolean
  /** Runs move forward and finish on their own. */
  live: boolean
}

type Run = {
  id: string
  title: string
  state: 'running' | 'waiting' | 'failed' | 'completed'
  progress: number
  elapsedMs: number
  elsewhere?: 'provider' | 'machine'
}

const WORKFLOWS = [
  'Portrait with soft light',
  'Product shots',
  'Upscale to 4K',
  'Seedance intro clip',
  'Poster background',
  'Character sheet',
]
const PREVIEWS = [
  '/assets/images/fennec-daisies.png',
  '/assets/images/morning-class.webp',
  '/assets/images/default-template.png',
]
/** The two finished runs come first, so names restart from the third. */
const SEEDED_BEFORE = WORKFLOWS.length - 2
const TICK_MS = 250
const OUTCOME_LINGER_MS = 3000

function useSimulatedRuns(args: Args) {
  const { t } = i18n.global
  const plan = ref<PlanName>(args.plan)
  const runs = ref<Run[]>([])
  const outcome = ref<BatchOutcome | null>(null)
  const limits = computed<Plan>(() => PLANS[plan.value])
  const pickedId = ref<string>()
  let count = 0

  const inState = (state: Run['state']) =>
    runs.value.filter((run) => run.state === state)

  function addRun(overrides: Partial<Run> = {}) {
    outcome.value = null
    runs.value.push({
      id: String(count),
      title: WORKFLOWS[(count + SEEDED_BEFORE) % WORKFLOWS.length],
      state: 'waiting',
      progress: 0,
      elapsedMs: 0,
      ...overrides,
    })
    count += 1
  }

  function addRuns(total: number, overrides?: Partial<Run>) {
    for (let i = 0; i < total; i++) addRun(overrides)
  }

  const slotsInUse = () => inState('running').length + args.teammates

  function startNext() {
    const free = limits.value.limit - slotsInUse()
    const held = inState('waiting').filter((run) => !run.elsewhere)
    for (const run of held.slice(0, Math.max(0, free))) run.state = 'running'
  }

  function settle(end: BatchOutcome) {
    if (inState('running').length + inState('waiting').length > 0) return
    outcome.value = inState('failed').length > 0 ? 'failed' : end
    runs.value = inState('completed')
    setTimeout(() => (outcome.value = null), OUTCOME_LINGER_MS)
  }

  function reset() {
    plan.value = args.plan
    runs.value = []
    count = 0
    addRun({ title: 'Fennec in daisies', state: 'completed' })
    addRun({ title: 'Morning class', state: 'completed' })
    for (let i = 0; i < args.running; i++) {
      const progress = 8 + ((i * 27) % 80)
      addRun({ state: 'running', progress, elapsedMs: progress * 600 })
    }
    addRuns(args.failed, { state: 'failed' })
    addRuns(args.waiting)
    args.waitingElsewhere.forEach((elsewhere) => addRun({ elsewhere }))
  }

  function advance() {
    if (inState('running').length === 0) return
    for (const run of inState('running')) {
      run.progress += 1
      run.elapsedMs += TICK_MS
      if (run.progress >= 100) run.state = 'completed'
    }
    startNext()
    settle('completed')
  }

  function cancel(shouldCancel: (run: Run) => boolean) {
    runs.value = runs.value.filter((run) => !shouldCancel(run))
    startNext()
    settle('cancelled')
  }

  function heldSubtitle(run: Run, position: number) {
    const reason: WaitReason = run.elsewhere ?? limits.value.scope
    const label = t(waitReasonKey(reason))
    return reason === 'plan'
      ? t('queueStatus.heldPosition', { reason: label, position })
      : label
  }

  function waitingSubtitle(run: Run, position: number) {
    if (args.limitReported) return heldSubtitle(run, position)
    return position === 1
      ? t('queueStatus.nextUp')
      : t('queueStatus.queuedPosition', { position })
  }

  function subtitle(run: Run, position: number) {
    if (run.state === 'running')
      return formatRunningSubtitle(run.progress, run.elapsedMs)
    if (run.state === 'failed') return t('queueStatus.failedRow')
    return waitingSubtitle(run, position)
  }

  /** The run the canvas shows: the picked one, or the first while it runs. */
  const shownId = computed(() => {
    const running = inState('running')
    return (running.find(({ id }) => id === pickedId.value) ?? running.at(0))
      ?.id
  })
  function canvasState(run: Run): RunRow['canvas'] {
    if (run.state !== 'running' || inState('running').length < 2)
      return undefined
    return run.id === shownId.value ? 'shown' : 'available'
  }

  function toRow(run: Run, status: RunRow['status'], index = 0): RunRow {
    return {
      id: run.id,
      title: run.title,
      status,
      progress: run.progress,
      canCancel: true,
      canvas: canvasState(run),
      held: status === 'queued' && args.limitReported,
      subtitle: subtitle(run, index + 1),
    }
  }

  const rows = computed<RunRow[]>(() => {
    const running = inState('running').map((run) => toRow(run, 'running'))
    const failed = inState('failed').map((run) => toRow(run, 'failed'))
    const queued = inState('waiting').map((run, i) => toRow(run, 'queued', i))
    return [...running, ...failed, ...queued]
  })

  const recents = computed<RecentResult[]>(() =>
    inState('completed')
      .reverse()
      .slice(0, 4)
      .map((run) => ({
        id: run.id,
        job: { id: run.id, title: run.title, meta: '', state: 'completed' },
        name: run.title,
        meta: '2:43 PM',
        thumbSrc: PREVIEWS[Number(run.id) % PREVIEWS.length],
        isVideo: false,
      })),
  )

  return {
    plan,
    limits,
    pickedId,
    outcome,
    rows,
    recents,
    inState,
    slotsInUse,
    addRun,
    startNext,
    reset,
    advance,
    cancel,
  }
}

const meta: Meta<Args> = {
  title: 'Queue/Active generations',
  parameters: { layout: 'fullscreen' },
  argTypes: {
    plan: { control: 'select', options: Object.keys(PLANS) },
    running: { control: { type: 'number', min: 0, max: 40 } },
    teammates: { control: { type: 'number', min: 0, max: 40 } },
    waiting: { control: { type: 'number', min: 0, max: 20 } },
    waitingElsewhere: { control: 'check', options: ['provider', 'machine'] },
  },
  args: {
    plan: 'Creator',
    running: 3,
    teammates: 0,
    waiting: 2,
    waitingElsewhere: [],
    failed: 0,
    limitReported: true,
    live: false,
  },
  render: (args) => ({
    components: {
      ComfyQueueButton,
      Dialog,
      DialogContent,
      DialogOverlay,
      DialogPortal,
      DialogTitle,
      QueueStatus,
      UnifiedPricingTable,
    },
    setup() {
      sessionStorage.removeItem('Comfy.Queue.RunCapacityNoteDismissed')
      sessionStorage.removeItem('Comfy.Queue.RunCapacityUpgradeFrom')
      setBillingCapabilitiesMock({ canSubscribeSelfServe: true })
      useSettingStore().settingValues['Comfy.Queue.StatusToast'] = true
      useSettingStore().settingValues['Comfy.QueueButton.BatchCountLimit'] = 100
      const sim = useSimulatedRuns(args)
      const plansOpen = ref(false)
      const queueSettings = useQueueSettingsStore()

      watchEffect(() =>
        setBillingContextMock({
          plans: personalPlans(sim.plan.value.toUpperCase()),
        }),
      )
      watch(() => ({ ...args }), sim.reset, { immediate: true })
      const capacity = computed<RunCapacity | null>(() =>
        args.limitReported
          ? {
              ...sim.limits.value,
              running: sim.slotsInUse(),
              waiting: sim.inState('waiting').filter((run) => !run.elsewhere)
                .length,
            }
          : null,
      )
      watchEffect(() => setMockRunCapacity(capacity.value))
      setPaywallMock(() => {
        plansOpen.value = true
      })
      onScopeDispose(() => setMockRunCapacity(null))

      function run() {
        for (let i = 0; i < queueSettings.batchCount; i++) sim.addRun()
        sim.startNext()
      }
      useCommandStore().registerCommands([
        { id: 'Comfy.QueuePrompt', function: run },
        { id: 'Comfy.QueuePromptFront', function: run },
      ])

      useIntervalFn(() => {
        if (args.live && !plansOpen.value) sim.advance()
      }, TICK_MS)

      function subscribe({ tierKey }: { tierKey: string }) {
        if (tierKey === 'creator') sim.plan.value = 'Creator'
        if (tierKey === 'pro') sim.plan.value = 'Pro'
        plansOpen.value = false
        sim.startNext()
      }

      function subscribeTeam() {
        sim.plan.value = 'Team owner'
        plansOpen.value = false
        sim.startNext()
      }

      return {
        workflowCanvas,
        capacity,
        cancelAll: () => sim.cancel(({ state }) => state !== 'completed'),
        cancelOne: (id: string) => sim.cancel((run) => run.id === id),
        showOnCanvas: (id: string) => (sim.pickedId.value = id),
        clearQueue: () => sim.cancel(({ state }) => state === 'waiting'),
        outcome: sim.outcome,
        plansOpen,
        recents: sim.recents,
        rows: sim.rows,
        subscribe,
        subscribeTeam,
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
          :recents
          :capacity
          :outcome
          @cancel="cancelOne"
          @show-on-canvas="showOnCanvas"
          @clear-queue="clearQueue"
          @cancel-all="cancelAll"
          @dismiss-outcome="outcome = null"
        />
        <Dialog v-model:open="plansOpen">
          <DialogPortal>
            <DialogOverlay />
            <DialogContent size="fit" surface="none" :aria-describedby="undefined">
              <div class="flex max-h-[90vh] w-[min(1280px,95vw)] flex-col gap-4 overflow-y-auto rounded-2xl border bg-secondary p-4 pt-6 shadow-2xl">
                <DialogTitle class="m-0 text-center text-2xl">{{ $t('subscription.descriptionWorkspace') }}</DialogTitle>
                <UnifiedPricingTable @subscribe="subscribe" @subscribe-team="subscribeTeam" />
              </div>
            </DialogContent>
          </DialogPortal>
        </Dialog>
      </div>
    `,
  }),
}

export default meta
type Story = StoryObj<Args>

/** Two runs wait on the plan. Upgrade opens the plans; picking Pro starts them. */
export const RunsWaiting: Story = {}

/** Everything moves: press Run, watch runs finish and the next ones start. */
export const Live: Story = { args: { live: true } }

/** Below the limit: the chip shows the free slot and nothing is sold. */
export const RoomToSpare: Story = { args: { running: 2, waiting: 0 } }

/** Full, but nothing waits: still no note. */
export const FullNothingWaiting: Story = { args: { waiting: 0 } }

export const OneAtATime: Story = {
  args: { plan: 'Free', running: 1, waiting: 3 },
}

export const ProLimit: Story = { args: { plan: 'Pro', running: 5, waiting: 4 } }

/** Teammates use most slots. A member cannot raise the limit, so the note says who can. */
export const TeamMember: Story = {
  args: { plan: 'Team member', running: 3, teammates: 22, waiting: 2 },
}

export const TeamOwner: Story = {
  args: { plan: 'Team owner', running: 3, teammates: 22, waiting: 2 },
}

/** No bigger plan to offer, so the note leads to sales. */
export const Enterprise: Story = {
  args: { plan: 'Enterprise', running: 4, teammates: 36, waiting: 2 },
}

/** Teammates hold every slot: the chip still says why nothing starts. */
export const TeammatesUseAll: Story = {
  args: { plan: 'Team member', running: 0, teammates: 25, waiting: 1 },
}

export const PartnerNodeLimit: Story = {
  args: { plan: 'Partner nodes', running: 5, waiting: 2 },
}

/** Waits a bigger plan does not fix never show Upgrade. */
export const WaitingElsewhere: Story = {
  args: { running: 1, waiting: 0, waitingElsewhere: ['provider', 'machine'] },
}

/** One run waits on the plan, one on the provider: the note counts only the first. */
export const MixedWaits: Story = {
  args: { waiting: 1, waitingElsewhere: ['provider'] },
}

/** One run breaks and says so; the others keep going. */
export const OneFails: Story = { args: { running: 2, failed: 1, waiting: 0 } }

/** Nothing runs: the chip opens the recent results. */
export const NothingRunning: Story = { args: { running: 0, waiting: 0 } }

/** Until Cloud reports a limit, the card only counts and orders the runs. */
export const NoLimitReported: Story = { args: { limitReported: false } }
