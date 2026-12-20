import { shallowReactive } from 'vue'
import type { Ref } from 'vue'

import type { OnboardingTourNotStartedReason } from '@comfyorg/telemetry/types'

export const ENTRY_PATHS = ['appMode', 'firstRun'] as const

export type EntryPath = (typeof ENTRY_PATHS)[number]

export const TOUR_SEEN_SETTING = 'Comfy.OnboardingCoachmarks.Seen'

export type CoachPlacement =
  | 'left'
  | 'right'
  | 'center'
  | 'bottom'
  | 'leftCenter'
  | 'rightCenter'
  | 'auto'

export const COACH_IDS = {
  appRunButton: 'app-run-button',
  inputsList: 'inputs-list',
  outputs: 'outputs',
  assetsPanel: 'assets-panel',
} as const

export const FIRST_RUN_COACH_IDS = {
  runButton: 'first-run-run-button',
  source: 'first-run-source',
  prompt: 'first-run-prompt',
  sink: 'first-run-sink',
  templatesButton: 'first-run-templates-button',
} as const

export type CoachId =
  | (typeof COACH_IDS)[keyof typeof COACH_IDS]
  | (typeof FIRST_RUN_COACH_IDS)[keyof typeof FIRST_RUN_COACH_IDS]

const RUN_COACH_IDS = new Set<CoachId>([
  COACH_IDS.appRunButton,
  FIRST_RUN_COACH_IDS.runButton,
])

export function isRunCoachStep(step: CoachStep): boolean {
  return (
    step.kind === 'spotlight' &&
    step.coachId !== undefined &&
    RUN_COACH_IDS.has(step.coachId)
  )
}

interface StepBase {
  name: string
  onEnter?: (signal: AbortSignal) => void | Promise<void>
}

interface LandingStep extends StepBase {
  kind: 'landing'
  image?: string
}

export interface SpotlightStep extends StepBase {
  kind: 'spotlight'
  coachId?: CoachId
  placement: CoachPlacement
  openSidebarTab?: string
  deferTarget?: boolean
  interactive?: boolean
  cursor?: boolean
  selfAdvancing?: boolean
}

export type CoachStep = LandingStep | SpotlightStep

export interface TourResolution {
  steps: CoachStep[]
  reason?: OnboardingTourNotStartedReason
}

export type TourDefinition =
  | CoachStep[]
  | (() => Promise<CoachStep[] | TourResolution>)

export function resolveSteps(
  steps: CoachStep[],
  isMounted: (id: CoachId) => boolean,
): CoachStep[] {
  return steps.filter(
    (s) =>
      s.kind === 'landing' ||
      !s.coachId ||
      s.deferTarget ||
      isMounted(s.coachId),
  )
}

const TOURS: Partial<Record<EntryPath, TourDefinition>> = {
  appMode: [
    {
      kind: 'landing',
      name: 'landing',
      image: '/assets/images/app-mode-landing.png',
    },
    {
      kind: 'spotlight',
      name: 'inputs',
      coachId: COACH_IDS.inputsList,
      placement: 'auto',
      deferTarget: true,
    },
    {
      kind: 'spotlight',
      name: 'run',
      coachId: COACH_IDS.appRunButton,
      placement: 'auto',
      deferTarget: true,
    },
    {
      kind: 'spotlight',
      name: 'outputs',
      coachId: COACH_IDS.outputs,
      placement: 'leftCenter',
      deferTarget: true,
    },
    {
      kind: 'spotlight',
      name: 'assets',
      coachId: COACH_IDS.assetsPanel,
      placement: 'auto',
      deferTarget: true,
      openSidebarTab: 'assets',
    },
  ],
}

const HOLDS = shallowReactive(new Map<EntryPath, Readonly<Ref<boolean>>>())

export function registerTourHolds(
  entry: EntryPath,
  holds?: Readonly<Ref<boolean>>,
) {
  if (holds) HOLDS.set(entry, holds)
  else HOLDS.delete(entry)
}

export function registerTour(
  entry: EntryPath,
  definition: TourDefinition,
  holds?: Readonly<Ref<boolean>>,
) {
  TOURS[entry] = definition
  registerTourHolds(entry, holds)
}

export function tourDefinition(entry: EntryPath): TourDefinition | undefined {
  return TOURS[entry]
}

export function tourHolds(entry: EntryPath): boolean {
  return HOLDS.get(entry)?.value ?? true
}
