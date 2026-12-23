import type { Ref } from 'vue'

import type { RectTarget } from '@/platform/onboarding/coachmarkRegistry'
import {
  registerCoachmark,
  unregisterCoachmark,
} from '@/platform/onboarding/coachmarkRegistry'
import { FIRST_RUN_COACH_IDS } from '@/platform/onboarding/onboardingTours'
import type {
  CoachId,
  CoachStep,
  TourResolution,
} from '@/platform/onboarding/onboardingTours'
import { resolveTourRoles } from '@/renderer/extensions/firstRunTour/roles/resolveTourRoles'
import type { ResolvedRoles } from '@/renderer/extensions/firstRunTour/roles/resolveTourRoles'
import { sequenceBuilder } from '@/renderer/extensions/firstRunTour/roles/tourSequence'
import type { TourStep } from '@/renderer/extensions/firstRunTour/roles/tourSequence'
import { useApp } from '@/scripts/appInstance'

import { frameNode } from './cameraFraming'
import { canvasNodeTarget } from './canvasCoachTarget'

export type RunState = 'idle' | 'generating' | 'succeeded' | 'failed'

type TourShape = 't2i' | 'i2v' | 'image-edit' | 'other'

const COACH_ID: Record<TourStep['kind'], CoachId> = {
  upload: FIRST_RUN_COACH_IDS.source,
  prompt: FIRST_RUN_COACH_IDS.prompt,
  run: FIRST_RUN_COACH_IDS.runButton,
  result: FIRST_RUN_COACH_IDS.sink,
}

let releaseRegistered = () => {}

export function releaseFirstRunTargets() {
  releaseRegistered()
  releaseRegistered = () => {}
}

function registerCanvasTargets(sequence: TourStep[]) {
  const registered: [CoachId, RectTarget][] = []
  for (const step of sequence) {
    if (step.kind === 'run') continue
    const id = COACH_ID[step.kind]
    const target = canvasNodeTarget(step.nodeId)
    registerCoachmark(id, target)
    registered.push([id, target])
  }
  releaseRegistered = () => {
    for (const [id, target] of registered) {
      unregisterCoachmark(id, target)
      target.dispose?.()
    }
  }
}

function tourShape({
  source,
  promptHost,
  sink,
  mediaKind,
}: ResolvedRoles): TourShape {
  if (!promptHost || !sink) return 'other'
  if (!source) return 't2i'
  return mediaKind === 'video' ? 'i2v' : 'image-edit'
}

interface StepContext {
  shape: TourShape
  runState: Readonly<Ref<RunState>>
}

function toCoachStep(
  step: TourStep,
  index: number,
  { shape, runState }: StepContext,
): CoachStep {
  const common = {
    kind: 'spotlight' as const,
    coachId: COACH_ID[step.kind],
    deferTarget: true,
    cursor: true,
    interactive: step.kind !== 'result',
  }

  if (step.kind === 'run')
    return { ...common, name: 'run', placement: 'bottom', selfAdvancing: true }

  const framed = {
    ...common,
    placement: 'auto' as const,
    onEnter: (signal: AbortSignal) =>
      frameNode(step.nodeId, signal, { glide: index > 0 }),
  }

  if (step.kind === 'result')
    return {
      ...framed,
      get name() {
        if (runState.value === 'generating') return 'result.generating'
        if (runState.value === 'failed') return 'result.failed'
        return `result.${step.mediaKind}`
      },
    }

  return { ...framed, name: `${step.kind}.${shape}` }
}

export async function firstRunTourSteps(
  templateId: string | undefined,
  runState: Readonly<Ref<RunState>>,
): Promise<TourResolution> {
  releaseFirstRunTargets()
  const graph = useApp().rootGraphOrUndefined
  if (!graph) return { steps: [], reason: 'no_roles' }
  const roles = resolveTourRoles(graph, templateId)
  if (!roles) return { steps: [], reason: 'no_roles' }

  const sequence = sequenceBuilder(roles)
  if (sequence.every((step) => step.kind === 'run'))
    return { steps: [], reason: 'run_only' }

  registerCanvasTargets(sequence)
  const context: StepContext = { shape: tourShape(roles), runState }
  return {
    steps: sequence.map((step, index) => toCoachStep(step, index, context)),
  }
}
