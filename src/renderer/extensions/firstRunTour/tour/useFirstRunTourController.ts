import {
  breakpointsTailwind,
  createSharedComposable,
  useBreakpoints,
  useEventListener,
} from '@vueuse/core'
import { delay } from 'es-toolkit'
import { computed, readonly, ref, shallowRef, watch } from 'vue'

import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { registerTour } from '@/platform/onboarding/onboardingTours'
import { useOnboardingTourStore } from '@/platform/onboarding/onboardingTourStore'
import { useSettingStore } from '@/platform/settings/settingStore'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { api } from '@/scripts/api'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { useExecutionStore } from '@/stores/executionStore'

import {
  firstRunTourSteps,
  releaseFirstRunTargets,
} from './firstRunTourDefinition'
import type { RunState } from './firstRunTourDefinition'

const RUN_BUTTON_SELECTOR =
  '[data-testid="queue-button"], [data-testid="subscribe-to-run-button"]'

const UNDIMMED_WORKFLOW_PREVIEW_MS = 500

const OFFLINE_GRACE_MS = 20_000

const ACCEPT_DEADLINE_MS = 15_000

type TourStartState =
  | { phase: 'idle' }
  | {
      phase: 'claimed'
      ownership: symbol
      restoreRenderer: boolean
    }
  | {
      phase: 'writingRenderer'
      ownership: symbol
      restoreRenderer: boolean
      write: Promise<unknown>
    }
  | {
      phase: 'previewing'
      ownership: symbol
      restoreRenderer: boolean
    }

function useFirstRunTourControllerInternal() {
  const engine = useOnboardingTourStore()
  const billing = useBillingContext()
  const executionStore = useExecutionStore()
  const executionErrorStore = useExecutionErrorStore()
  const workflowStore = useWorkflowStore()
  const canvasStore = useCanvasStore()
  const settingStore = useSettingStore()
  const desktopLayout = useBreakpoints(breakpointsTailwind).greaterOrEqual('md')
  const tourWorkflow = shallowRef<ComfyWorkflow | null>(null)
  const nudgeArmed = ref(false)
  let tourStart: TourStartState = { phase: 'idle' }
  const tourWasCompleted = ref(false)

  const canvasContextHolds = computed(
    () => desktopLayout.value && !canvasStore.linearMode,
  )

  const tourContextHolds = computed(
    () =>
      canvasContextHolds.value &&
      workflowStore.activeWorkflow === tourWorkflow.value,
  )

  const onRunStep = computed(
    () =>
      engine.activeTour === 'firstRun' &&
      engine.step?.kind === 'spotlight' &&
      engine.step.selfAdvancing === true,
  )

  function runWasRefused() {
    const diagnostics = executionErrorStore.viewedDiagnostics
    return (
      !!diagnostics &&
      (diagnostics.nodeErrors !== null ||
        executionErrorStore.promptErrorFor(diagnostics.rootGraphId) !== null)
    )
  }

  const runState = ref<RunState>('idle')
  watch(
    () => [
      executionStore.getWorkflowStatus(tourWorkflow.value),
      runWasRefused(),
    ],
    ([status, refused], previous) => {
      if (status !== undefined) stopAcceptDeadline()
      if (status === 'running' && previous[0] !== 'running')
        runState.value = 'generating'
      else if (status === 'completed') runState.value = 'succeeded'
      else if (status === 'failed') runState.value = 'failed'
      else if (refused && runState.value === 'generating')
        runState.value = 'failed'
      else if (status === undefined && previous[0] === 'running')
        runState.value = 'failed'
    },
  )

  const tourRunAccepted = computed(() =>
    Object.values(executionStore.queuedJobs).some(
      (job) => job.workflow === tourWorkflow.value,
    ),
  )

  watch(tourRunAccepted, (accepted) => {
    if (accepted) stopAcceptDeadline()
    else if (runState.value === 'generating') runState.value = 'failed'
  })

  let acceptTimer: ReturnType<typeof setTimeout> | undefined
  function stopAcceptDeadline() {
    clearTimeout(acceptTimer)
    acceptTimer = undefined
  }
  function startAcceptDeadline() {
    stopAcceptDeadline()
    if (tourRunAccepted.value) return
    acceptTimer = setTimeout(() => {
      stopAcceptDeadline()
      if (runState.value === 'generating') runState.value = 'failed'
    }, ACCEPT_DEADLINE_MS)
  }

  let offlineTimer: ReturnType<typeof setTimeout> | undefined
  function stopOfflineGrace() {
    clearTimeout(offlineTimer)
    offlineTimer = undefined
  }
  useEventListener(api, 'reconnecting', () => {
    if (runState.value !== 'generating' || offlineTimer) return
    offlineTimer = setTimeout(() => {
      stopOfflineGrace()
      if (runState.value === 'generating') runState.value = 'failed'
    }, OFFLINE_GRACE_MS)
  })
  useEventListener(api, 'reconnected', stopOfflineGrace)

  useEventListener(
    document,
    'click',
    (event: MouseEvent) => {
      if (!onRunStep.value) return
      if (!(event.target instanceof Element)) return
      if (!event.target.closest(RUN_BUTTON_SELECTOR)) return

      if (billing.type.value !== 'unknown' && !billing.canRunWorkflows.value) {
        engine.postpone()
        return
      }

      runState.value = 'generating'
      startAcceptDeadline()
      engine.next()
    },
    { capture: true },
  )

  watch(
    () => engine.activeTour === 'firstRun' && engine.tourStarted,
    (active) => {
      if (active) return
      const ending = engine.lastEnding
      tourWasCompleted.value =
        ending?.tour === 'firstRun' && ending.outcome === 'completed'
      nudgeArmed.value = true
      stopOfflineGrace()
      stopAcceptDeadline()
      releaseFirstRunTargets()
      tourWorkflow.value = null
      runState.value = 'idle'
    },
  )

  function dismissNudge() {
    nudgeArmed.value = false
  }

  function ownsTourStart(ownership: symbol): boolean {
    return tourStart.phase !== 'idle' && tourStart.ownership === ownership
  }

  function releaseTourStart(ownership: symbol): void {
    if (!ownsTourStart(ownership)) return
    engine.releaseTour('firstRun')
    tourStart = { phase: 'idle' }
  }

  async function writeRenderer(
    ownership: symbol,
    enabled: boolean,
    restoreRenderer: boolean,
  ): Promise<void> {
    const write = settingStore.set('Comfy.VueNodes.Enabled', enabled)
    const writingState: TourStartState = {
      phase: 'writingRenderer',
      ownership,
      restoreRenderer,
      write,
    }
    tourStart = writingState
    try {
      await write
    } finally {
      if (tourStart === writingState) {
        tourStart = { phase: 'claimed', ownership, restoreRenderer }
      }
    }
  }

  async function cleanUpFailedTourStart(
    ownership: symbol,
    shouldCancel: () => boolean,
  ) {
    const currentStart = tourStart
    if (currentStart.phase === 'idle' || currentStart.ownership !== ownership)
      return
    releaseFirstRunTargets()
    tourWorkflow.value = null
    engine.releaseTour('firstRun')
    const { restoreRenderer } = currentStart
    if (restoreRenderer && shouldCancel()) return
    try {
      if (restoreRenderer)
        await writeRenderer(ownership, false, restoreRenderer)
    } finally {
      releaseTourStart(ownership)
    }
  }

  async function enableRendererForTourStart(
    ownership: symbol,
    restoreRenderer: boolean,
    shouldCancel: () => boolean,
  ): Promise<void> {
    let enabled = false
    try {
      if (restoreRenderer && !settingStore.get('Comfy.VueNodes.Enabled'))
        await writeRenderer(ownership, true, restoreRenderer)
      enabled = true
    } finally {
      if (!enabled) await cleanUpFailedTourStart(ownership, shouldCancel)
    }
  }

  function canBeginTour(shouldCancel: () => boolean): boolean {
    const available =
      !engine.activeTour ||
      (engine.activeTour === 'firstRun' &&
        !engine.tourStarted &&
        tourStart.phase !== 'idle')
    return !shouldCancel() && available && canvasContextHolds.value
  }

  async function claimTourStart(ownership: symbol): Promise<boolean> {
    const previousStart = tourStart
    const restoreRenderer =
      previousStart.phase === 'idle'
        ? !settingStore.get('Comfy.VueNodes.Enabled')
        : previousStart.restoreRenderer

    if (previousStart.phase === 'writingRenderer') {
      tourStart = { ...previousStart, ownership }
      await previousStart.write.catch(() => undefined)
      if (ownsTourStart(ownership))
        tourStart = { phase: 'claimed', ownership, restoreRenderer }
    } else {
      tourStart = { phase: 'claimed', ownership, restoreRenderer }
    }
    return restoreRenderer
  }

  async function cancelPendingStart(): Promise<void> {
    const previousStart = tourStart
    if (previousStart.phase === 'idle') return
    const ownership = Symbol('cancelled-first-run-tour-start')
    engine.releaseTour('firstRun')
    try {
      const restoreRenderer = await claimTourStart(ownership)
      if (
        ownsTourStart(ownership) &&
        restoreRenderer &&
        settingStore.get('Comfy.VueNodes.Enabled')
      )
        await writeRenderer(ownership, false, restoreRenderer)
    } finally {
      releaseTourStart(ownership)
    }
  }

  async function beginTour(
    templateId?: string,
    shouldCancel: () => boolean = () => false,
  ): Promise<boolean> {
    const ownership = Symbol('first-run-tour-start')
    if (!canBeginTour(shouldCancel)) return false

    const restoreRenderer = await claimTourStart(ownership)
    if (!ownsTourStart(ownership) || shouldCancel()) {
      await cleanUpFailedTourStart(ownership, shouldCancel)
      return false
    }

    const alreadyCommitted =
      engine.activeTour === 'firstRun' && !engine.tourStarted
    if (!alreadyCommitted && !engine.commitTour('firstRun')) {
      await cleanUpFailedTourStart(ownership, shouldCancel)
      return false
    }

    await enableRendererForTourStart(ownership, restoreRenderer, shouldCancel)
    if (!ownsTourStart(ownership) || shouldCancel()) {
      await cleanUpFailedTourStart(ownership, shouldCancel)
      return false
    }

    tourStart = { phase: 'previewing', ownership, restoreRenderer }
    tourWorkflow.value = workflowStore.activeWorkflow ?? null
    runState.value = 'idle'
    nudgeArmed.value = false
    registerTour(
      'firstRun',
      () => firstRunTourSteps(templateId, runState),
      tourContextHolds,
    )
    let settled = false
    try {
      await delay(UNDIMMED_WORKFLOW_PREVIEW_MS)
      const started =
        ownsTourStart(ownership) &&
        canvasContextHolds.value &&
        !shouldCancel() &&
        (await engine.startTour('firstRun'))
      if (!started) {
        await cleanUpFailedTourStart(ownership, shouldCancel)
      } else {
        releaseTourStart(ownership)
      }
      settled = true
      return started
    } finally {
      if (!settled) await cleanUpFailedTourStart(ownership, shouldCancel)
    }
  }

  return {
    beginTour,
    cancelPendingStart,
    nudgeArmed: readonly(nudgeArmed),
    tourWasCompleted: readonly(tourWasCompleted),
    dismissNudge,
  }
}

export const useFirstRunTourController = createSharedComposable(
  useFirstRunTourControllerInternal,
)
