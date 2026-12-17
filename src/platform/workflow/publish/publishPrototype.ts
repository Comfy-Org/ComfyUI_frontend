export const PUBLISH_PROTOTYPE_KEY = 'Comfy.PublishPrototype'
const PUBLISH_PROTOTYPE_QUERY = 'publishPrototype'

export const BUTTON_VARIANTS = ['white', 'quiet', 'avatar', 'icon'] as const
export const PROGRESS_STYLES = ['bar', 'ring', 'percent', 'spinner'] as const
export const POPOVER_STYLES = ['steps', 'compact'] as const
export const BUTTON_ICONS = ['users', 'cloudUpload', 'share', 'send'] as const
export const HANDOFFS = ['review', 'oneClick', 'platform'] as const

export type ButtonVariant = (typeof BUTTON_VARIANTS)[number]
export type ProgressStyle = (typeof PROGRESS_STYLES)[number]
export type PopoverStyle = (typeof POPOVER_STYLES)[number]
export type ButtonIcon = (typeof BUTTON_ICONS)[number]
export type Handoff = (typeof HANDOFFS)[number]

export const ICON_CLASS: Record<ButtonIcon, string> = {
  users: 'icon-[lucide--users]',
  cloudUpload: 'icon-[lucide--cloud-upload]',
  share: 'icon-[lucide--share-2]',
  send: 'icon-[comfy--send]'
}

export interface PublishPrototypeSettings {
  variant: ButtonVariant
  progress: ProgressStyle
  popover: PopoverStyle
  icon: ButtonIcon
  handoff: Handoff
  buildSeconds: number
  workspaceName: string
  freeWorkspace: boolean
  failBuild: boolean
  idleLabel: string
  busyLabel: string
  readyLabel: string
}

export const DEFAULT_SETTINGS: PublishPrototypeSettings = {
  variant: 'white',
  progress: 'bar',
  popover: 'steps',
  icon: 'users',
  handoff: 'review',
  buildSeconds: 45,
  workspaceName: 'Silverside',
  freeWorkspace: false,
  failBuild: false,
  idleLabel: '',
  busyLabel: '',
  readyLabel: ''
}

export type PublishPhase = 'idle' | 'building' | 'ready' | 'failed'

const STEP_IDS = ['nodes', 'models', 'upload', 'build', 'deploy'] as const
export type StepId = (typeof STEP_IDS)[number]
export type StepState = 'waiting' | 'running' | 'done' | 'failed'

const STEP_WEIGHTS: Record<StepId, number> = {
  nodes: 0.1,
  models: 0.2,
  upload: 0.3,
  build: 0.25,
  deploy: 0.15
}

export const FAIL_AT = 0.7

interface StepView {
  id: StepId
  state: StepState
  progress: number
}

export interface BuildView {
  progress: number
  steps: StepView[]
  currentStep: StepId
  secondsLeft: number
  finished: boolean
  failed: boolean
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

export function buildView({
  elapsedMs,
  buildSeconds,
  fails
}: {
  elapsedMs: number
  buildSeconds: number
  fails: boolean
}): BuildView {
  const totalMs = Math.max(1, buildSeconds * 1000)
  const raw = clamp01(elapsedMs / totalMs)
  const failed = fails && raw >= FAIL_AT
  const progress = failed ? FAIL_AT : raw
  let start = 0
  const steps = STEP_IDS.map((id): StepView => {
    const end = start + STEP_WEIGHTS[id]
    const stepProgress = clamp01((progress - start) / (end - start))
    const isRunning = progress >= start && progress < end
    const state: StepState =
      progress >= end || (progress === 1 && end >= 1)
        ? 'done'
        : isRunning
          ? failed
            ? 'failed'
            : 'running'
          : 'waiting'
    start = end
    return { id, state, progress: stepProgress }
  })
  const current =
    steps.find((step) => step.state === 'running' || step.state === 'failed') ??
    steps[steps.length - 1]
  return {
    progress,
    steps,
    currentStep: current.id,
    secondsLeft: Math.ceil(((1 - progress) * totalMs) / 1000),
    finished: !failed && raw >= 1,
    failed
  }
}

export function isValidEmail(value: string): boolean {
  const email = value.trim()
  return email.length <= 254 && /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(email)
}

export function parseEmails(value: string): string[] {
  return value
    .split(/[\s,;]+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
}

export function resolvePrototypeGate({
  search,
  stored,
  isDev
}: {
  search: string
  stored: string | null
  isDev: boolean
}): { enabled: boolean; persist: '1' | '0' | null } {
  const fromQuery = new URLSearchParams(search).get(PUBLISH_PROTOTYPE_QUERY)
  if (fromQuery === '1' || fromQuery === '0') {
    return { enabled: fromQuery === '1', persist: fromQuery }
  }
  if (stored === '1' || stored === '0') {
    return { enabled: stored === '1', persist: null }
  }
  return { enabled: isDev, persist: null }
}

export function oneOf<T extends string>(
  allowed: readonly T[],
  value: string,
  fallback: T
): T {
  return allowed.find((option) => option === value) ?? fallback
}
