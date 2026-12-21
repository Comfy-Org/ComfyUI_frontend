import Button from '@comfyorg/design-system/button/Button'
import TextTooltip from '@comfyorg/design-system/tooltip/TextTooltip'
import { cn } from '@comfyorg/tailwind-utils'
import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { computed, onBeforeUnmount, ref } from 'vue'

import { i18n } from '@/i18n'

import type {
  CapacityOffer,
  CapacityScope,
  RunCapacity,
  WaitReason,
} from './runCapacity'
import {
  METER_SEGMENT_LIMIT,
  capacityNoteKind,
  isAtCapacity,
  isUpgradeableWait,
  runButtonHint,
  waitReasonKey,
} from './runCapacity'
import RunCapacityMeter from './RunCapacityMeter.vue'
import RunCapacityNote from './RunCapacityNote.vue'

const t = i18n.global.t

type AccountId =
  | 'free'
  | 'standard'
  | 'creator'
  | 'pro'
  | 'teamOwner'
  | 'teamMember'
  | 'enterprise'
  | 'desktop'

type Account = {
  label: string
  limit: number
  scope: CapacityScope
  offer: CapacityOffer
  upgradesTo?: AccountId
}

const ACCOUNTS: Record<AccountId, Account> = {
  free: {
    label: 'Free',
    limit: 1,
    scope: 'plan',
    offer: { kind: 'upgrade', planName: 'Creator', limit: 3 },
    upgradesTo: 'creator',
  },
  standard: {
    label: 'Standard',
    limit: 1,
    scope: 'plan',
    offer: { kind: 'upgrade', planName: 'Creator', limit: 3 },
    upgradesTo: 'creator',
  },
  creator: {
    label: 'Creator',
    limit: 3,
    scope: 'plan',
    offer: { kind: 'upgrade', planName: 'Pro', limit: 5 },
    upgradesTo: 'pro',
  },
  pro: {
    label: 'Pro',
    limit: 5,
    scope: 'plan',
    offer: { kind: 'upgrade', planName: 'Team', limit: 25 },
    upgradesTo: 'teamOwner',
  },
  teamOwner: {
    label: 'Team, owner',
    limit: 25,
    scope: 'workspace',
    offer: { kind: 'contactSales' },
  },
  teamMember: {
    label: 'Team, member',
    limit: 25,
    scope: 'workspace',
    offer: { kind: 'askOwner' },
  },
  enterprise: {
    label: 'Enterprise',
    limit: 50,
    scope: 'workspace',
    offer: { kind: 'none' },
  },
  desktop: {
    label: 'Desktop, partner nodes',
    limit: 5,
    scope: 'partner',
    offer: { kind: 'none' },
  },
}

type Surface = 'card' | 'panel'
type UpsellLevel = 'full' | 'quiet' | 'off'

const SURFACES: { id: Surface; label: string }[] = [
  { id: 'card', label: 'Active generations card (#17679)' },
  { id: 'panel', label: 'Queue panel (in production)' },
]

const UPSELL_LEVELS: { id: UpsellLevel; label: string }[] = [
  { id: 'full', label: 'Full: meter, note, Run hint' },
  { id: 'quiet', label: 'Quiet: meter and Run hint only' },
  { id: 'off', label: 'Off: what ships today' },
]

const SPEEDS = [
  { id: 0.5, label: 'Slow' },
  { id: 1, label: 'Normal' },
  { id: 2.5, label: 'Fast' },
]

const TITLES = [
  'Seedance shot',
  'Flux portrait',
  'Kling clip',
  'Upscale batch',
  'Product shot',
  'Video loop',
  'Depth pass',
  'Inpaint test',
]

const TEAMMATES = ['Maya', 'Jonas', 'Ines', 'Theo']

const GRADIENTS = [
  'linear-gradient(135deg,#5b4bc4,#d36b8f)',
  'linear-gradient(135deg,#2b6f6a,#9fd0a8)',
  'linear-gradient(135deg,#7a4a1f,#e2b06a)',
  'linear-gradient(135deg,#2a3a6b,#7fa3e0)',
]

type Status = 'running' | 'waiting' | 'failed'

type SimJob = {
  id: number
  title: string
  status: Status
  progress: number
  elapsed: number
  speed: number
  reason: WaitReason
  by?: string
  art: string
}

type Seed = {
  status: Status
  progress: number
  reason: WaitReason
  team: boolean
  count: number
}

const run = (progress: number, count = 1): Seed => ({
  status: 'running',
  progress,
  reason: 'plan',
  team: false,
  count,
})

const teamRun = (progress: number, count: number): Seed => ({
  ...run(progress, count),
  team: true,
})

const wait = (reason: WaitReason, count = 1): Seed => ({
  status: 'waiting',
  progress: 0,
  reason,
  team: false,
  count,
})

const spreadProgress = (progress: number, index: number) =>
  progress === 0 ? 0 : Math.max(2, (progress + index * 17) % 95)

type Case = {
  id: string
  group: string
  title: string
  account: AccountId
  check: string[]
  jobs: Seed[]
  surface?: Surface
  dialog?: boolean
  dismissed?: boolean
}

const CASES: Case[] = [
  {
    id: 'spare',
    group: 'Room to spare',
    title: '1. Below the limit',
    account: 'creator',
    check: [
      'The card header shows "2 of 3 running" with one empty slot.',
      'Hover Run: "Adds one more run · 2 of 3 running".',
      'No note: nothing is held back, so there is nothing to sell.',
    ],
    jobs: [run(40), run(15)],
  },
  {
    id: 'full',
    group: 'Room to spare',
    title: '2. Full, nothing waiting',
    account: 'creator',
    check: [
      'The chip says "3 of 3 running" and every slot is filled.',
      'Hover Run: "Adds one more run · it waits until one finishes".',
      'Still no note. It shows only when a run actually waits.',
      'Try "Add a run": the note appears with the run it holds.',
    ],
    jobs: [run(60, 3)],
  },
  {
    id: 'creator-held',
    group: 'Held by the plan',
    title: '3. Creator, runs waiting',
    account: 'creator',
    check: [
      '"Your plan runs 3 at a time": the limit, said once.',
      '"Pro runs 5 at once. 2 waiting runs would start now.": the gain in this batch, not a feature list.',
      'Waiting rows say "Waiting · plan limit is full", not a 0% that looks stuck.',
      'Upgrade opens the plans dialog; Not now hides the note for this session, the meter stays.',
    ],
    jobs: [run(70), run(35), run(10), wait('plan', 2)],
  },
  {
    id: 'standard-held',
    group: 'Held by the plan',
    title: '4. Standard, one at a time',
    account: 'standard',
    check: [
      'The largest group: they never saw a run in parallel.',
      'The meter reads "One run at a time" instead of "1 of 1".',
      'The note names Creator and how many of these runs it starts now (2 of 3).',
    ],
    jobs: [run(45), wait('plan', 3)],
  },
  {
    id: 'free-held',
    group: 'Held by the plan',
    title: '5. Free, one waiting',
    account: 'free',
    check: [
      'Singular copy: "1 waiting run would start now".',
      'Same note as Standard; the server picks the plan it offers.',
    ],
    jobs: [run(25), wait('plan')],
  },
  {
    id: 'pro-held',
    group: 'Held by the plan',
    title: '6. Pro, at 5',
    account: 'pro',
    check: [
      'Past 5 the next step is Team. This is a product call, see the open questions.',
      'The meter still draws one segment per slot up to 10.',
    ],
    jobs: [run(50, 5), wait('plan', 4)],
  },
  {
    id: 'team-member',
    group: 'Teams',
    title: '7. Member, workspace full',
    account: 'teamMember',
    check: [
      '"Your workspace runs 25 at a time": the limit is shared, not personal.',
      "Teammates' runs fill it, so rows name who runs them.",
      'No Upgrade: only an owner can change the plan. The copy says who can.',
      'Past 10 slots the meter is one bar.',
    ],
    jobs: [run(30, 3), teamRun(55, 22), wait('workspace', 3)],
  },
  {
    id: 'team-owner',
    group: 'Teams',
    title: '8. Owner, top of Team',
    account: 'teamOwner',
    check: [
      'Contact sales instead of Upgrade: there is no bigger self-serve plan.',
      'Open question: buy extra slots in-app (July idea, $50 per slot) instead.',
    ],
    jobs: [run(40, 6), teamRun(65, 19), wait('workspace', 4)],
  },
  {
    id: 'enterprise',
    group: 'Teams',
    title: '9. Enterprise',
    account: 'enterprise',
    check: [
      'Meter only. The server offers nothing, so nothing is drawn.',
      'Waiting rows still name the limit.',
    ],
    jobs: [teamRun(35, 50), wait('workspace', 2)],
  },
  {
    id: 'partner',
    group: 'Waits a plan does not fix',
    title: '10. Desktop, partner limit',
    account: 'desktop',
    check: [
      'Desktop and local count partner node runs by total credit use, not by plan.',
      'The note explains the limit and links to how it grows. No Upgrade.',
      'Waiting rows say "partner node limit is full".',
    ],
    jobs: [run(45, 5), wait('partner', 2)],
  },
  {
    id: 'provider',
    group: 'Waits a plan does not fix',
    title: '11. Provider busy, no free machine',
    account: 'creator',
    check: [
      'Below the limit, but two runs wait on things outside the plan.',
      'No note and no Upgrade: a bigger plan would not start them.',
      'Each row says what it waits for. Cloud sends this as queue_reason.',
    ],
    jobs: [run(30), wait('provider'), wait('machine')],
  },
  {
    id: 'mixed',
    group: 'Waits a plan does not fix',
    title: '12. Mixed waits',
    account: 'creator',
    check: [
      'One run waits on the plan, one on the provider.',
      'The note counts only the plan wait: "1 waiting run would start now".',
    ],
    jobs: [run(60, 3), wait('plan'), wait('provider')],
  },
  {
    id: 'upgrade',
    group: 'Upgrade',
    title: '13. Upgrade, then runs start',
    account: 'creator',
    check: [
      'The plans dialog opens with the strip for this reason: now 3, Pro 5.',
      '"Runs you already started keep going" answers the first worry.',
      'Upgrade: the limit becomes 5, the waiting runs start, the note confirms it once.',
    ],
    jobs: [run(70), run(35), run(10), wait('plan', 2)],
    dialog: true,
  },
  {
    id: 'dismissed',
    group: 'Upgrade',
    title: '14. Not now',
    account: 'creator',
    check: [
      'The note stays hidden for the session; the meter and the waiting rows stay.',
      'The Run hint still says the next run waits.',
      'Use "Show the note again" to reset.',
    ],
    jobs: [run(70, 3), wait('plan', 2)],
    dismissed: true,
  },
  {
    id: 'production',
    group: 'Upgrade',
    title: '15. Same case in the queue panel',
    account: 'creator',
    check: [
      'The queue panel that ships today gets the same meter under its header and the same note above its rows.',
      'Switch Upsell to "Off" to compare with production.',
    ],
    jobs: [run(70), run(35), run(10), wait('plan', 2)],
    surface: 'panel',
  },
]

function formatElapsed(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

function playground() {
  return {
    components: {
      Button,
      TextTooltip,
      RunCapacityMeter,
      RunCapacityNote,
    },
    setup() {
      const caseId = ref(CASES[0].id)
      const accountId = ref<AccountId>('creator')
      const surface = ref<Surface>('card')
      const upsell = ref<UpsellLevel>('full')
      const speed = ref(1)
      const paused = ref(false)
      const jobs = ref<SimJob[]>([])
      const dismissed = ref(false)
      const dialogOpen = ref(false)
      const upgradedTo = ref<number | undefined>()
      const cardOpen = ref(true)
      const log = ref<string[]>([])
      let seq = 0

      const account = computed(() => ACCOUNTS[accountId.value])
      const current = computed(
        () => CASES.find((c) => c.id === caseId.value) ?? CASES[0],
      )
      const groups = computed(() =>
        [...new Set(CASES.map((c) => c.group))].map((group) => ({
          group,
          cases: CASES.filter((c) => c.group === group),
        })),
      )

      function note(message: string) {
        log.value = [message, ...log.value].slice(0, 6)
      }

      function makeJob(seed: Seed, index: number): SimJob {
        seq += 1
        return {
          id: seq,
          title: `${TITLES[index % TITLES.length]} ${seq}`,
          status: seed.status,
          progress: seed.progress,
          elapsed: seed.progress * 450,
          speed: 0.6 + ((seq * 7) % 10) / 8,
          reason: seed.reason,
          by: seed.team ? TEAMMATES[seq % TEAMMATES.length] : undefined,
          art: GRADIENTS[seq % GRADIENTS.length],
        }
      }

      function load(c: Case) {
        const full = {
          surface: 'card' as Surface,
          dialog: false,
          dismissed: false,
          ...c,
        }
        caseId.value = full.id
        accountId.value = full.account
        surface.value = full.surface
        seq = 0
        jobs.value = full.jobs.flatMap((seed, seedIndex) =>
          Array.from({ length: seed.count }, (_, i) =>
            makeJob(
              { ...seed, progress: spreadProgress(seed.progress, i) },
              seedIndex + i,
            ),
          ),
        )
        dismissed.value = full.dismissed
        dialogOpen.value = full.dialog
        upgradedTo.value = undefined
        cardOpen.value = true
        paused.value = full.dialog
        log.value = []
      }

      const running = computed(() =>
        jobs.value.filter((j) => j.status === 'running'),
      )
      const waiting = computed(() =>
        jobs.value.filter((j) => j.status === 'waiting'),
      )
      const failed = computed(() =>
        jobs.value.filter((j) => j.status === 'failed'),
      )

      function limitedWait(reason: WaitReason) {
        return account.value.scope === 'partner'
          ? reason === 'partner'
          : isUpgradeableWait(reason)
      }

      const capacity = computed<RunCapacity>(() => ({
        limit: account.value.limit,
        running: running.value.length,
        waiting: waiting.value.filter((j) => limitedWait(j.reason)).length,
        scope: account.value.scope,
        offer: account.value.offer,
      }))

      function canStart(job: SimJob) {
        return limitedWait(job.reason) || Math.random() < 0.03
      }

      function startNext() {
        for (const job of waiting.value) {
          if (running.value.length >= account.value.limit) return
          if (!canStart(job)) continue
          job.status = 'running'
          job.elapsed = 0
          note(`${job.title} started`)
        }
      }

      const timer = setInterval(() => {
        if (paused.value) return
        for (const job of running.value) {
          job.progress = Math.min(100, job.progress + job.speed * speed.value)
          job.elapsed += 400 * speed.value
          if (job.progress >= 100) {
            note(`${job.title} finished`)
            jobs.value = jobs.value.filter((j) => j.id !== job.id)
          }
        }
        startNext()
      }, 400)
      onBeforeUnmount(() => clearInterval(timer))

      function waitReasonFor(job: SimJob): WaitReason {
        if (job.reason === 'plan' && account.value.scope === 'workspace')
          return 'workspace'
        return job.reason
      }

      function ownerPrefix(job: SimJob) {
        return job.by ? `${job.by} · ` : ''
      }

      function subtitle(job: SimJob) {
        const owner = ownerPrefix(job)
        if (job.status === 'running')
          return `${owner}${formatElapsed(job.elapsed)} · ${Math.round(job.progress)}%`
        if (job.status === 'failed') return 'Failed · other runs keep going'
        return `${owner}${t(waitReasonKey(waitReasonFor(job)))}`
      }

      const rows = computed(() =>
        [...running.value, ...failed.value, ...waiting.value].map((job) => ({
          job,
          subtitle: subtitle(job),
        })),
      )

      const showMeter = computed(() => upsell.value !== 'off')
      const noteVisible = computed(
        () =>
          upsell.value === 'full' &&
          !dismissed.value &&
          (upgradedTo.value !== undefined ||
            capacityNoteKind(capacity.value) !== null),
      )

      const runHint = computed(() => {
        if (upsell.value === 'off') return 'Run'
        switch (runButtonHint(capacity.value)) {
          case 'addsRun':
            return t('queue.capacity.runAddsRun', {
              running: capacity.value.running,
              limit: capacity.value.limit,
            })
          case 'willWait':
            return t('queue.capacity.runWillWait')
          default:
            return 'Run'
        }
      })

      const showsLimitInPill = computed(
        () =>
          upsell.value !== 'off' &&
          capacity.value.limit > 1 &&
          isAtCapacity(capacity.value),
      )
      const PILL_LABELS = [
        () => 'Queued',
        () => `Running ${Math.round(running.value[0].progress)}%`,
        () => `${running.value.length} running`,
      ]
      const pillLabel = computed(() =>
        showsLimitInPill.value
          ? t('queue.capacity.pillAtLimit', {
              running: running.value.length,
              limit: capacity.value.limit,
            })
          : PILL_LABELS[Math.min(running.value.length, 2)](),
      )
      const pillBadge = computed(() =>
        waiting.value.length ? `${waiting.value.length} waiting` : '',
      )

      const offerPlan = computed(() => {
        const { offer } = account.value
        return offer.kind === 'upgrade' ? offer : null
      })

      const stripColumns = computed(() =>
        offerPlan.value
          ? [
              {
                label: 'Now',
                limit: account.value.limit,
                dots: Math.min(account.value.limit, METER_SEGMENT_LIMIT),
                next: false,
              },
              {
                label: offerPlan.value.planName,
                limit: offerPlan.value.limit,
                dots: Math.min(offerPlan.value.limit, METER_SEGMENT_LIMIT),
                next: true,
              },
            ]
          : [],
      )

      function addRuns(count: number) {
        for (let i = 0; i < count; i++) {
          jobs.value.push(makeJob(wait(account.value.scope), jobs.value.length))
        }
        note(count === 1 ? 'Added a run' : `Added ${count} runs`)
        startNext()
      }

      function finishOne() {
        const job = running.value.at(0)
        if (!job) return
        jobs.value = jobs.value.filter((j) => j.id !== job.id)
        note(`${job.title} finished`)
        startNext()
      }

      function failOne() {
        const job = running.value.at(-1)
        if (!job) return
        job.status = 'failed'
        note(`${job.title} failed`)
        startNext()
      }

      function cancelJob(job: SimJob) {
        jobs.value = jobs.value.filter((j) => j.id !== job.id)
        note(`Stopped ${job.title}`)
        startNext()
      }

      function clearQueue() {
        jobs.value = jobs.value.filter((j) => j.status !== 'waiting')
        note('Cleared the queue')
      }

      function cancelAll() {
        jobs.value = []
        note('Cancelled all')
      }

      function openUpgrade() {
        if (!offerPlan.value) return
        dialogOpen.value = true
        paused.value = true
        note('Opened the plans dialog, reason parallel_runs')
      }

      function confirmUpgrade() {
        const next = account.value.upgradesTo
        dialogOpen.value = false
        paused.value = false
        if (!next) return
        accountId.value = next
        upgradedTo.value = ACCOUNTS[next].limit
        dismissed.value = false
        note(`Upgraded to ${ACCOUNTS[next].label}`)
        startNext()
      }

      function closeDialog() {
        dialogOpen.value = false
        paused.value = false
        note('Closed the plans dialog')
      }

      function isAccountId(value: string): value is AccountId {
        return value in ACCOUNTS
      }

      function selectAccount(event: Event) {
        const { value } = event.target as HTMLSelectElement
        if (!isAccountId(value)) return
        accountId.value = value
        upgradedTo.value = undefined
        startNext()
      }

      function dismissNote() {
        dismissed.value = true
        upgradedTo.value = undefined
        note('Hid the note for this session')
      }

      function resetNote() {
        dismissed.value = false
        note('Showed the note again')
      }

      load(CASES[0])

      return {
        CASES,
        ACCOUNTS,
        SURFACES,
        UPSELL_LEVELS,
        SPEEDS,
        cn,
        groups,
        current,
        load,
        accountId,
        account,
        surface,
        upsell,
        speed,
        paused,
        capacity,
        rows,
        running,
        waiting,
        showMeter,
        noteVisible,
        upgradedTo,
        dismissed,
        dialogOpen,
        cardOpen,
        runHint,
        pillLabel,
        pillBadge,
        offerPlan,
        stripColumns,
        log,
        addRuns,
        finishOne,
        failOne,
        cancelJob,
        clearQueue,
        cancelAll,
        openUpgrade,
        confirmUpgrade,
        closeDialog,
        dismissNote,
        selectAccount,
        resetNote,
        note,
      }
    },
    template: `
      <div class="flex min-h-[720px] gap-6 text-sm text-base-foreground">
        <nav class="flex w-64 shrink-0 flex-col gap-4" aria-label="Cases">
          <div v-for="g in groups" :key="g.group" class="flex flex-col gap-1">
            <div class="text-[11px] font-medium tracking-wider text-muted-foreground uppercase">{{ g.group }}</div>
            <button
              v-for="c in g.cases"
              :key="c.id"
              type="button"
              :class="cn('rounded-lg px-3 py-2 text-left transition-colors hover:bg-foreground/10', c.id === current.id ? 'bg-foreground/10 font-medium' : 'text-muted-foreground')"
              :data-testid="'case-' + c.id"
              @click="load(c)"
            >{{ c.title }}</button>
          </div>
        </nav>

        <main class="flex min-w-0 flex-1 flex-col gap-4">
          <section class="rounded-xl bg-foreground/5 p-4">
            <div class="text-[11px] font-medium tracking-wider text-muted-foreground uppercase">What to check</div>
            <div class="mt-1 text-base font-semibold">{{ current.title }}</div>
            <ul class="mt-2 flex list-disc flex-col gap-1 pl-5 text-muted-foreground">
              <li v-for="line in current.check" :key="line">{{ line }}</li>
            </ul>
          </section>

          <section class="flex flex-wrap items-center gap-x-4 gap-y-2" aria-label="Tweaks">
            <div class="text-[11px] font-medium tracking-wider text-muted-foreground uppercase">Tweaks</div>
            <label class="flex items-center gap-2 text-muted-foreground">Account
              <select :value="accountId" class="h-7 rounded-md bg-foreground/10 px-2 text-base-foreground" data-testid="tweak-account" @change="selectAccount">
                <option v-for="(a, id) in ACCOUNTS" :key="id" :value="id">{{ a.label }} · {{ a.limit }}</option>
              </select>
            </label>
            <label class="flex items-center gap-2 text-muted-foreground">Surface
              <select v-model="surface" class="h-7 rounded-md bg-foreground/10 px-2 text-base-foreground" data-testid="tweak-surface">
                <option v-for="s in SURFACES" :key="s.id" :value="s.id">{{ s.label }}</option>
              </select>
            </label>
            <label class="flex items-center gap-2 text-muted-foreground">Upsell
              <select v-model="upsell" class="h-7 rounded-md bg-foreground/10 px-2 text-base-foreground" data-testid="tweak-upsell">
                <option v-for="u in UPSELL_LEVELS" :key="u.id" :value="u.id">{{ u.label }}</option>
              </select>
            </label>
            <label class="flex items-center gap-2 text-muted-foreground">Speed
              <select v-model.number="speed" class="h-7 rounded-md bg-foreground/10 px-2 text-base-foreground">
                <option v-for="s in SPEEDS" :key="s.id" :value="s.id">{{ s.label }}</option>
              </select>
            </label>
          </section>

          <section class="flex flex-wrap items-center gap-2" aria-label="Try">
            <div class="mr-1 text-[11px] font-medium tracking-wider text-muted-foreground uppercase">Try</div>
            <button type="button" class="rounded-md bg-foreground/10 px-2.5 py-1 hover:bg-foreground/15" @click="addRuns(1)">Add a run</button>
            <button type="button" class="rounded-md bg-foreground/10 px-2.5 py-1 hover:bg-foreground/15" @click="addRuns(4)">Add 4 runs</button>
            <button type="button" class="rounded-md bg-foreground/10 px-2.5 py-1 hover:bg-foreground/15" @click="finishOne">Finish one</button>
            <button type="button" class="rounded-md bg-foreground/10 px-2.5 py-1 hover:bg-foreground/15" @click="failOne">Make one fail</button>
            <button type="button" class="rounded-md bg-foreground/10 px-2.5 py-1 hover:bg-foreground/15" @click="openUpgrade">Open the plans dialog</button>
            <button type="button" class="rounded-md bg-foreground/10 px-2.5 py-1 hover:bg-foreground/15" @click="resetNote">Show the note again</button>
            <button type="button" class="rounded-md bg-foreground/10 px-2.5 py-1 hover:bg-foreground/15" @click="paused = !paused">{{ paused ? 'Resume' : 'Pause' }}</button>
          </section>

          <section class="relative flex min-h-[520px] flex-col items-end gap-2 overflow-hidden rounded-xl bg-base-background p-6" data-testid="stage">
            <div class="flex items-center gap-1.5 rounded-xl border border-foreground/10 bg-background p-1 shadow-sm">
              <div class="flex h-8 items-center rounded-lg bg-secondary px-3 text-sm tabular-nums">1</div>
              <TextTooltip :text="runHint" side="bottom">
                <Button variant="inverted" size="md" class="h-8 gap-1.5 px-4 text-sm" data-testid="run-button" @click="addRuns(1)">
                  <i class="icon-[lucide--play] size-3.5" />Run
                </Button>
              </TextTooltip>
            </div>
            <div class="text-xs text-muted-foreground" data-testid="run-hint">Run hint: {{ runHint }}</div>

            <div v-if="surface === 'card'" class="flex flex-col items-end gap-1.5">
              <button
                v-if="rows.length"
                type="button"
                class="relative flex h-9 items-center gap-2 overflow-hidden rounded-lg border border-foreground/10 bg-background pr-2.5 pl-2.5 shadow-md hover:bg-secondary"
                :aria-expanded="cardOpen"
                data-testid="pill"
                @click="cardOpen = !cardOpen"
              >
                <span class="inline-block size-[15px] animate-spin rounded-full border-2 border-foreground/20 border-t-foreground/80" />
                <span class="text-sm tabular-nums">{{ pillLabel }}</span>
                <span v-if="pillBadge" class="rounded-full bg-foreground/8 px-2 py-0.5 text-xs font-medium text-muted-foreground">{{ pillBadge }}</span>
                <i :class="cn('icon-[lucide--chevron-down] size-3.5 text-muted-foreground transition-transform', cardOpen && 'rotate-180')" />
              </button>

              <div v-if="cardOpen && rows.length" class="flex w-[22rem] flex-col rounded-xl border border-foreground/10 bg-background p-1.5 shadow-lg" data-testid="card">
                <div class="flex h-8 items-center justify-between gap-3 pr-1.5 pl-3">
                  <span class="text-[11px] font-medium tracking-wider whitespace-nowrap text-muted-foreground uppercase">Active generations</span>
                  <RunCapacityMeter v-if="showMeter" compact :capacity="capacity" />
                </div>
                <div class="flex max-h-[26rem] flex-col gap-1.5 overflow-y-auto">
                  <RunCapacityNote
                    v-if="noteVisible"
                    :capacity="capacity"
                    :upgraded-to="upgradedTo"
                    @upgrade="openUpgrade"
                    @contact-sales="note('Opened contact sales')"
                    @learn-more="note('Opened How limits work')"
                    @dismiss="dismissNote"
                  />
                  <div
                    v-for="row in rows"
                    :key="row.job.id"
                    class="group relative flex h-12 shrink-0 items-center gap-3 overflow-hidden rounded-lg bg-secondary/60 pr-1.5 pl-3 hover:bg-secondary"
                    :data-status="row.job.status"
                  >
                    <span class="flex size-4 shrink-0 items-center justify-center">
                      <i v-if="row.job.status === 'running'" class="icon-[lucide--circle] size-3.5 text-muted-foreground" />
                      <i v-else-if="row.job.status === 'failed'" class="icon-[lucide--circle-alert] text-destructive" />
                      <i v-else class="icon-[lucide--hourglass] size-3.5 text-muted-foreground" />
                    </span>
                    <span class="flex min-w-0 flex-1 flex-col">
                      <span class="truncate text-[13px]/4">{{ row.job.title }}</span>
                      <span :class="cn('truncate text-xs/4 tabular-nums', row.job.status === 'failed' ? 'text-destructive' : 'text-muted-foreground')">{{ row.subtitle }}</span>
                    </span>
                    <button
                      type="button"
                      class="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:bg-background hover:text-foreground focus-visible:opacity-100"
                      :aria-label="row.job.status === 'running' ? 'Stop ' + row.job.title : 'Remove ' + row.job.title"
                      @click="cancelJob(row.job)"
                    >
                      <span v-if="row.job.status === 'running'" class="size-2.5 rounded-[2px] bg-current" />
                      <i v-else class="icon-[lucide--x]" />
                    </button>
                    <span v-if="row.job.status === 'running'" class="pointer-events-none absolute bottom-0 left-0 h-0.5 bg-foreground/70 transition-[width] duration-300" :style="{ width: row.job.progress + '%' }" />
                  </div>
                </div>
                <div class="mt-1 flex h-9 items-center justify-between px-1">
                  <button type="button" class="flex h-7 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground hover:text-foreground" @click="note('Opened the job history')">
                    <i class="icon-[lucide--history] size-3.5" />History
                  </button>
                  <div class="flex gap-0.5">
                    <button v-if="waiting.length" type="button" class="h-7 rounded-md px-2 text-xs text-muted-foreground hover:text-foreground" @click="clearQueue">Clear queue</button>
                    <button type="button" class="h-7 rounded-md px-2 text-xs text-muted-foreground hover:text-foreground" @click="cancelAll">Cancel all</button>
                  </div>
                </div>
              </div>
            </div>

            <div v-else class="flex h-[30rem] w-[22rem] flex-col overflow-hidden rounded-lg border border-foreground/10 bg-background shadow-lg" data-testid="queue-panel">
              <div class="flex h-12 shrink-0 items-center gap-2 border-b border-foreground/10 px-2">
                <span class="min-w-0 flex-1 px-2 text-[14px]">Job Queue</span>
                <span class="text-[12px] text-muted-foreground">Clear queue</span>
                <span class="grid size-8 place-items-center rounded-lg bg-destructive/15 text-destructive"><i class="icon-[lucide--list-x] size-4" /></span>
              </div>
              <div v-if="showMeter" class="flex h-9 shrink-0 items-center border-b border-foreground/10 px-4">
                <RunCapacityMeter :capacity="capacity" />
              </div>
              <div class="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-3 py-2">
                <RunCapacityNote
                  v-if="noteVisible"
                  class="mb-1"
                  :capacity="capacity"
                  :upgraded-to="upgradedTo"
                  @upgrade="openUpgrade"
                  @contact-sales="note('Opened contact sales')"
                  @learn-more="note('Opened How limits work')"
                  @dismiss="dismissNote"
                />
                <div class="px-1 pb-1 text-xs text-muted-foreground">Today</div>
                <div
                  v-for="row in rows"
                  :key="row.job.id"
                  :class="cn('relative flex h-12 shrink-0 items-center gap-2.5 overflow-hidden rounded-lg px-2', row.job.status === 'running' ? 'bg-secondary' : 'hover:bg-accent')"
                >
                  <span :class="cn('size-8 shrink-0 rounded-md', row.job.status === 'waiting' && 'opacity-40')" :style="{ background: row.job.art }" />
                  <span class="flex min-w-0 flex-1 flex-col">
                    <span class="truncate text-[13px]/4">{{ row.job.title }}</span>
                    <span :class="cn('truncate text-xs/4 tabular-nums', row.job.status === 'failed' ? 'text-destructive' : 'text-muted-foreground')">{{ row.subtitle }}</span>
                  </span>
                  <span v-if="row.job.status === 'running'" class="pointer-events-none absolute bottom-0 left-0 h-0.5 bg-primary transition-[width] duration-300" :style="{ width: row.job.progress + '%' }" />
                </div>
              </div>
            </div>

            <div v-if="!rows.length" class="text-xs text-muted-foreground">Nothing running. Press Run or pick a case.</div>

            <div v-if="dialogOpen && offerPlan" class="absolute inset-0 z-10 grid place-items-center bg-black/55 p-6" data-testid="plans-dialog">
              <div role="dialog" aria-label="Upgrade" class="flex w-[26rem] max-w-full flex-col gap-4 rounded-2xl border border-foreground/10 bg-background p-5 shadow-2xl">
                <div class="flex items-start justify-between gap-3">
                  <div class="flex flex-col gap-1">
                    <div class="text-base font-semibold">Upgrade to {{ offerPlan.planName }}</div>
                    <div class="text-xs text-muted-foreground">Stand-in for the plans dialog. The strip goes in the existing dialog once parallel_runs is a billing source.</div>
                  </div>
                  <button type="button" class="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground" aria-label="Close" @click="closeDialog"><i class="icon-[lucide--x]" /></button>
                </div>
                <section class="flex flex-col gap-3 rounded-xl border border-credit/30 bg-credit/8 p-3" aria-label="Run more at once" data-testid="plan-strip">
                  <div class="flex items-center gap-2 text-sm font-medium"><i class="icon-[lucide--gauge] text-credit" />Run more at once</div>
                  <div class="flex items-center gap-2">
                    <div v-for="column in stripColumns" :key="column.label" :class="cn('flex min-w-0 flex-1 flex-col gap-1.5 rounded-lg p-2.5', column.next && 'bg-background')">
                      <span class="truncate text-xs text-muted-foreground">{{ column.label }}</span>
                      <span class="flex flex-wrap gap-0.5"><span v-for="dot in column.dots" :key="dot" :class="cn('h-1.5 w-2.5 rounded-full', column.next && dot > account.limit ? 'bg-credit' : 'bg-foreground/60')" /></span>
                      <span class="text-[13px] font-medium tabular-nums">{{ column.limit }} at a time</span>
                    </div>
                  </div>
                  <p class="m-0 text-xs text-muted-foreground">Runs you already started keep going.</p>
                </section>
                <div class="flex flex-col gap-2 rounded-xl border border-foreground/10 p-3 text-xs text-muted-foreground">
                  <div class="flex justify-between"><span>{{ offerPlan.planName }}</span><span class="text-base-foreground">Plan card from the existing dialog</span></div>
                  <div class="h-2 w-2/3 rounded-full bg-foreground/10" />
                  <div class="h-2 w-1/2 rounded-full bg-foreground/10" />
                </div>
                <div class="flex justify-end gap-2">
                  <Button variant="secondary" size="md" @click="closeDialog">Cancel</Button>
                  <Button variant="subscribe" size="md" data-testid="confirm-upgrade" @click="confirmUpgrade">Upgrade to {{ offerPlan.planName }}</Button>
                </div>
              </div>
            </div>
          </section>

          <section v-if="log.length" class="text-xs text-muted-foreground">
            <span class="font-medium tracking-wider uppercase">Last actions · </span>{{ log.join(' · ') }}
          </section>
        </main>
      </div>
    `,
  }
}

const meta: Meta = {
  title: 'Queue/Parallel runs/Capacity and upgrade playground',
  parameters: { layout: 'padded' },
}

export default meta

export const AllCases: StoryObj = { name: 'All cases', render: playground }
