import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { OnboardingTourSkipReason } from '@comfyorg/telemetry/types'
import { fromPartial } from '@total-typescript/shoehorn'
import type { DetachedWindowAPI } from 'happy-dom'
import { assert, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref, computed } from 'vue'
import type { EffectScope, Ref } from 'vue'

import { createTestRootGraph } from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useSubscriptionPaywall } from '@/platform/billing/composables/useSubscriptionPaywall'
import type {
  CoachStep,
  EntryPath,
  SpotlightStep,
} from '@/platform/onboarding/onboardingTours'
import { useOnboardingTourStore } from '@/platform/onboarding/onboardingTourStore'
import type { TourEnding } from '@/platform/onboarding/onboardingTourStore'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { useExecutionStore } from '@/stores/executionStore'
import type { WorkflowExecutionStatus } from '@/stores/executionStore'
import { nodeError, validationError } from '@/utils/__tests__/nodeErrorHelpers'

const TOUR_WORKFLOW = fromPartial<
  NonNullable<ReturnType<typeof useWorkflowStore>['activeWorkflow']>
>({ path: 'tour.json' })
const OTHER_WORKFLOW = fromPartial<
  NonNullable<ReturnType<typeof useWorkflowStore>['activeWorkflow']>
>({ path: 'other.json' })
const INTRO_PREVIEW_MS = 500
const OFFLINE_GRACE_MS = 20_000
const ACCEPT_DEADLINE_MS = 15_000

const promptRefusal = {
  type: 'prompt_outputs_failed_validation',
  message: 'Prompt outputs failed validation',
  details: '',
}

function viewNewRootGraph(): RootGraphId {
  const graph = createTestRootGraph()
  useCanvasStore().currentGraph = graph
  return toRootGraphId(graph.id)
}

const mocks = vi.hoisted(() => {
  return {
    canRunWorkflows: { value: true },
    workflowStatus: { value: new Map<unknown, WorkflowExecutionStatus>() },

    steps: [] as CoachStep[],
    runState: { value: 'idle' } as Ref<string>,
    releaseFirstRunTargets: vi.fn(),
  }
})

vi.mock(import('@/platform/billing/composables/useBillingContext'))

vi.mock(import('@/platform/billing/composables/useSubscriptionPaywall'))

vi.mock<unknown>(import('./firstRunTourDefinition'), () => ({
  firstRunTourSteps: (_templateId: string, runState: Ref<string>) => {
    mocks.runState = runState
    return Promise.resolve(mocks.steps)
  },
  releaseFirstRunTargets: mocks.releaseFirstRunTargets,
}))

function runStep(): SpotlightStep {
  return {
    kind: 'spotlight',
    name: 'run',
    placement: 'bottom',
    selfAdvancing: true,
  }
}

let controllerScope: EffectScope | undefined
let resolveRegisteredTour: () => Promise<unknown>
let registeredTourHolds: () => boolean

/** Scoped so each controller's document listener dies with its test. */
async function freshController() {
  controllerScope?.stop()
  controllerScope = effectScope()
  const tours = await import('@/platform/onboarding/onboardingTours')
  resolveRegisteredTour = async () => {
    const definition = tours.tourDefinition('firstRun')
    return Array.isArray(definition) ? definition : definition?.()
  }
  registeredTourHolds = () => tours.tourHolds('firstRun')
  const { useFirstRunTourController } =
    await import('./useFirstRunTourController')
  return controllerScope.run(() => useFirstRunTourController())!
}

function tourStarts(tour: EntryPath) {
  const engine = useOnboardingTourStore()
  engine.activeTour = tour
  engine.tourStarted = true
}

function tourIsOver() {
  const engine = useOnboardingTourStore()
  engine.activeTour = null
  engine.tourStarted = false
}

/** A started tour sitting on its Run step, the state every run outcome acts on. */
async function tourOnRunStep() {
  mocks.steps = [runStep()]
  useWorkflowStore().activeWorkflow = TOUR_WORKFLOW
  vi.mocked(useOnboardingTourStore().startTour).mockImplementation(async () => {
    await resolveRegisteredTour()
    tourStarts('firstRun')
    Object.assign(useOnboardingTourStore(), { step: runStep() })
    return true
  })
  const controller = await freshController()

  const starting = controller.beginTour('image_z_image_turbo')
  await vi.advanceTimersByTimeAsync(INTRO_PREVIEW_MS)

  return { controller, started: await starting }
}

function endTour(ending: TourEnding) {
  tourIsOver()
  Object.assign(useOnboardingTourStore(), { step: null })
  useOnboardingTourStore().lastEnding = ending
  return nextTick()
}

const COMPLETED: TourEnding = { tour: 'firstRun', outcome: 'completed' }

function skippedBecause(skipReason: OnboardingTourSkipReason): TourEnding {
  return { tour: 'firstRun', outcome: 'skipped', skipReason }
}

/** Every ending short of walking the tour to the end. */
const UNFINISHED_ENDINGS: { named: string; ending: TourEnding }[] = [
  { named: 'the user waved away on step 1', ending: skippedBecause('user') },
  {
    named: 'a missing target tore down',
    ending: skippedBecause('target_timeout'),
  },
  { named: 'the paywall parked', ending: skippedBecause('postponed') },
  { named: 'a lost context ended', ending: skippedBecause('trigger_lost') },
]

const EVERY_ENDING: { named: string; ending: TourEnding }[] = [
  { named: 'the user walked to the end', ending: COMPLETED },
  ...UNFINISHED_ENDINGS,
]

/** The queue storing a job, which is what acceptance actually looks like. */
function acceptRun(workflow: typeof TOUR_WORKFLOW) {
  useExecutionStore().queuedJobs = { 'job-1': { workflow, nodes: {} } }
  return nextTick()
}

/** The queue letting a job go, which `resetExecutionState` does silently. */
function removeRun() {
  useExecutionStore().queuedJobs = {}
  return nextTick()
}

function finishRun(
  workflow: typeof TOUR_WORKFLOW,
  status: WorkflowExecutionStatus,
) {
  mocks.workflowStatus.value.set(workflow, status)
  return nextTick()
}

/** A user stop, which drops the status instead of reporting an outcome. */
function dropRun(workflow: unknown) {
  mocks.workflowStatus.value.delete(workflow)
  return nextTick()
}

function setViewportWidth(width: number) {
  const happyDOM = (window as unknown as { happyDOM?: DetachedWindowAPI })
    .happyDOM
  if (!happyDOM)
    throw new Error('window.happyDOM is unavailable to set viewport')
  happyDOM.setViewport({ width })
  window.dispatchEvent(new Event('resize'))
}

function mountRunButton(
  testId: 'queue-button' | 'subscribe-to-run-button',
  onClick: () => void,
): HTMLButtonElement {
  const button = document.createElement('button')
  button.dataset.testid = testId
  button.addEventListener('click', onClick)
  document.body.appendChild(button)
  return button
}

function deferRendererEnable(): () => void {
  let finishRendererSetup: (() => void) | undefined
  vi.mocked(useSettingStore().set).mockImplementation(async (key, value) => {
    Object.assign(useSettingStore().settingValues, { [key]: value })
    if (value === true)
      await new Promise<void>((resolve) => {
        finishRendererSetup = resolve
      })
    return { status: 'saved' }
  })
  return () => {
    assert.exists(finishRendererSetup)
    finishRendererSetup()
  }
}

beforeEach(() => {
  // These tests assert one millisecond either side of the preview and grace
  // deadlines. The global clock also advances with wall time, so a slow runner
  // crosses the deadline between the advance and the assertion.
  vi.useFakeTimers({ shouldAdvanceTime: false })
  const billing = useBillingContext()
  billing.canRunWorkflows = computed(() => mocks.canRunWorkflows.value)
  vi.mocked(useBillingContext).mockReturnValue(billing)

  Object.assign(useOnboardingTourStore(), {
    activeTour:
      ref<ReturnType<typeof useOnboardingTourStore>['activeTour']>(null),
    tourStarted: ref(false),
    lastEnding: ref<TourEnding | null>(null),
  })
  vi.mocked(useOnboardingTourStore().commitTour).mockImplementation((tour) => {
    const engine = useOnboardingTourStore()
    if (engine.activeTour !== null) return false
    engine.activeTour = tour
    return true
  })
  vi.mocked(useOnboardingTourStore().releaseTour).mockImplementation((tour) => {
    const engine = useOnboardingTourStore()
    if (engine.activeTour !== tour || engine.tourStarted) return false
    engine.activeTour = null
    return true
  })
  vi.mocked(useOnboardingTourStore().startTour).mockImplementation(async () => {
    tourStarts('firstRun')
    return true
  })
  mocks.workflowStatus = ref(new Map())
  vi.mocked(useExecutionStore().getWorkflowStatus).mockImplementation(
    (workflow) => mocks.workflowStatus.value.get(workflow),
  )
  vi.mocked(useOnboardingTourStore().next).mockImplementation(() => undefined)
  vi.mocked(useOnboardingTourStore().skip).mockImplementation(() => undefined)
  vi.mocked(useOnboardingTourStore().postpone).mockImplementation(
    () => undefined,
  )
})

describe('useFirstRunTourController', () => {
  beforeEach(() => {
    mocks.canRunWorkflows = ref(true)
    mocks.workflowStatus.value = new Map()
    useExecutionStore().queuedJobs = {}
    useWorkflowStore().activeWorkflow = null
    useCanvasStore().linearMode = false
    useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = true
    vi.mocked(useSettingStore().set).mockImplementation(async (key, value) => {
      Object.assign(useSettingStore().settingValues, { [key]: value })
      return { status: 'saved' }
    })
    mocks.steps = []
    tourIsOver()
    useOnboardingTourStore().lastEnding = null
    Object.assign(useOnboardingTourStore(), { step: null })
    Object.assign(useOnboardingTourStore(), { isLast: false })
  })

  afterEach(() => {
    controllerScope?.stop()
    controllerScope = undefined
    setViewportWidth(1280)
  })

  describe('starting', () => {
    it('turns on the renderer whose nodes it spotlights', async () => {
      useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = false
      mocks.steps = [runStep()]
      vi.mocked(useOnboardingTourStore().startTour).mockResolvedValue(true)
      const controller = await freshController()

      const starting = controller.beginTour('image_z_image_turbo')
      await vi.advanceTimersByTimeAsync(INTRO_PREVIEW_MS)
      await starting

      expect(
        useSettingStore().settingValues['Comfy.VueNodes.Enabled'],
        'a new user has no installed version, so Nodes 2.0 reads off and every step is blind',
      ).toBe(true)
    })

    it('hands back the renderer when the engine turns the start down', async () => {
      useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = false
      mocks.steps = [runStep()]
      vi.mocked(useOnboardingTourStore().startTour).mockResolvedValue(false)
      const controller = await freshController()

      const starting = controller.beginTour('image_z_image_turbo')
      await vi.advanceTimersByTimeAsync(INTRO_PREVIEW_MS)
      await starting

      expect(
        useSettingStore().settingValues['Comfy.VueNodes.Enabled'],
        'a user who got no tour must not be left migrated by the one that never ran',
      ).toBe(false)
      expect(useOnboardingTourStore().activeTour).toBeNull()
    })

    it('leaves a renderer the user already had switched on', async () => {
      useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = true
      mocks.steps = [runStep()]
      vi.mocked(useOnboardingTourStore().startTour).mockResolvedValue(false)
      const controller = await freshController()

      const starting = controller.beginTour('image_z_image_turbo')
      await vi.advanceTimersByTimeAsync(INTRO_PREVIEW_MS)
      await starting

      expect(
        useSettingStore().settingValues['Comfy.VueNodes.Enabled'],
        'the tour only undoes the switch it threw itself',
      ).toBe(true)
    })

    it('leaves a tour that took the screen while the start was being claimed', async () => {
      mocks.steps = [runStep()]
      const controller = await freshController()

      const starting = controller.beginTour('image_z_image_turbo')
      tourStarts('appMode')

      await expect(starting).resolves.toBe(false)
      expect(useOnboardingTourStore().activeTour).toBe('appMode')
    })

    it('starts nothing over a tour that is already running', async () => {
      tourStarts('appMode')
      mocks.steps = [runStep()]
      const controller = await freshController()

      const starting = controller.beginTour('image_z_image_turbo')
      await vi.advanceTimersByTimeAsync(INTRO_PREVIEW_MS)

      expect(
        await starting,
        'the engine would refuse it anyway, so the side effects must not fire either',
      ).toBe(false)
      expect(useOnboardingTourStore().startTour).not.toHaveBeenCalled()
      expect(useSettingStore().settingValues['Comfy.VueNodes.Enabled']).toBe(
        true,
      )
    })

    // Holds only ever end a tour that is already running, and only when they
    // change, so a context that is lost before the tour opens has to be
    // refused at the door. Asserted as "nothing opened" rather than as the
    // holds value: with no tour registered there is nothing to hold.
    it('refuses to open over the linear view, which hides the canvas', async () => {
      useCanvasStore().linearMode = true
      useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = false
      mocks.steps = [runStep()]
      const controller = await freshController()

      const starting = controller.beginTour('image_z_image_turbo')
      await vi.advanceTimersByTimeAsync(INTRO_PREVIEW_MS)

      expect(
        await starting,
        '?template=X&mode=linear display:none-s the canvas, so every card would point at a node nobody can see',
      ).toBe(false)
      expect(
        useOnboardingTourStore().startTour,
        'the cards would sit over a hidden canvas until their targets timed out',
      ).not.toHaveBeenCalled()
      expect(
        useSettingStore().set,
        'a tour that never opened must not touch the renderer setting at all',
      ).not.toHaveBeenCalledWith('Comfy.VueNodes.Enabled', true)
    })

    it('refuses to open on a viewport below the desktop layout', async () => {
      setViewportWidth(500)
      useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = false
      mocks.steps = [runStep()]
      const controller = await freshController()

      const starting = controller.beginTour('image_z_image_turbo')
      await vi.advanceTimersByTimeAsync(INTRO_PREVIEW_MS)

      expect(
        await starting,
        'the spotlights are placed against a desktop layout, so below md they point nowhere',
      ).toBe(false)
      expect(useOnboardingTourStore().startTour).not.toHaveBeenCalled()
      expect(useSettingStore().set).not.toHaveBeenCalledWith(
        'Comfy.VueNodes.Enabled',
        true,
      )
    })

    it('refuses to open when the canvas goes away during the intro preview', async () => {
      useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = false
      mocks.steps = [runStep()]
      const controller = await freshController()

      const starting = controller.beginTour('image_z_image_turbo')
      // Flush the renderer switch first, so the canvas is lost inside the
      // preview delay rather than while beginTour is still setting up. Only
      // the post-delay re-check can catch it from there.
      await vi.advanceTimersByTimeAsync(0)
      useCanvasStore().linearMode = true
      await vi.advanceTimersByTimeAsync(INTRO_PREVIEW_MS)

      expect(
        await starting,
        'the holds watcher cannot catch this — there is no active tour to end yet',
      ).toBe(false)
      expect(useOnboardingTourStore().startTour).not.toHaveBeenCalled()
      expect(
        useSettingStore().settingValues['Comfy.VueNodes.Enabled'],
        'the renderer switch thrown for a tour that never opened is handed back',
      ).toBe(false)
      expect(useOnboardingTourStore().activeTour).toBeNull()
    })

    it('cancels before starting when its caller becomes ineligible', async () => {
      useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = false
      let canceled = false
      const controller = await freshController()

      const starting = controller.beginTour(
        'image_z_image_turbo',
        () => canceled,
      )
      await vi.advanceTimersByTimeAsync(0)
      canceled = true
      await vi.advanceTimersByTimeAsync(INTRO_PREVIEW_MS)

      await expect(starting).resolves.toBe(false)
      expect(useOnboardingTourStore().startTour).not.toHaveBeenCalled()
      expect(useSettingStore().set).not.toHaveBeenCalledWith(
        'Comfy.VueNodes.Enabled',
        false,
      )
    })

    it('starts only the latest overlapping preview', async () => {
      const controller = await freshController()

      const firstStart = controller.beginTour('image_z_image_turbo')
      const secondStart = controller.beginTour('image_z_image_turbo')
      await vi.advanceTimersByTimeAsync(INTRO_PREVIEW_MS)

      await expect(firstStart).resolves.toBe(false)
      await expect(secondStart).resolves.toBe(true)
      expect(useOnboardingTourStore().startTour).toHaveBeenCalledOnce()
    })

    it('keeps a later preview reserved when the earlier preview expires', async () => {
      const controller = await freshController()

      const firstStart = controller.beginTour('image_z_image_turbo')
      await vi.advanceTimersByTimeAsync(INTRO_PREVIEW_MS / 2)
      const secondStart = controller.beginTour('image_z_image_turbo')
      await vi.advanceTimersByTimeAsync(INTRO_PREVIEW_MS / 2)

      await expect(firstStart).resolves.toBe(false)
      expect(useOnboardingTourStore().activeTour).toBe('firstRun')

      await vi.advanceTimersByTimeAsync(INTRO_PREVIEW_MS / 2)
      await expect(secondStart).resolves.toBe(true)
      expect(useOnboardingTourStore().startTour).toHaveBeenCalledOnce()
    })

    it('preserves an armed nudge when renderer setup is cancelled', async () => {
      const controller = await freshController()
      const initialStart = controller.beginTour('image_z_image_turbo')
      await vi.advanceTimersByTimeAsync(INTRO_PREVIEW_MS)
      await initialStart
      tourStarts('firstRun')
      await nextTick()
      await endTour(COMPLETED)
      expect(controller.nudgeArmed.value).toBe(true)
      vi.mocked(useOnboardingTourStore().startTour).mockClear()

      useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = false
      let finishRendererSetup: (() => void) | undefined
      vi.mocked(useSettingStore().set).mockImplementation(
        () =>
          new Promise((resolve) => {
            finishRendererSetup = () => resolve({ status: 'saved' })
          }),
      )
      let canceled = false

      const starting = controller.beginTour(
        'image_z_image_turbo',
        () => canceled,
      )
      await vi.advanceTimersByTimeAsync(0)
      canceled = true
      assert.exists(finishRendererSetup)
      finishRendererSetup()

      await expect(starting).resolves.toBe(false)
      expect(useOnboardingTourStore().startTour).not.toHaveBeenCalled()
      expect(controller.nudgeArmed.value).toBe(true)
      expect(useSettingStore().set).toHaveBeenCalledExactlyOnceWith(
        'Comfy.VueNodes.Enabled',
        true,
      )
    })

    it('cleans up a cancelled renderer enable when no next handoff arrives', async () => {
      useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = false
      const finishRendererSetup = deferRendererEnable()
      let accountAIsStale = false
      const controller = await freshController()

      const accountAStart = controller.beginTour(
        'image_z_image_turbo',
        () => accountAIsStale,
      )
      await vi.advanceTimersByTimeAsync(0)
      accountAIsStale = true
      const canceling = controller.cancelPendingStart()
      finishRendererSetup()
      await expect(accountAStart).resolves.toBe(false)
      await canceling

      expect(useSettingStore().settingValues['Comfy.VueNodes.Enabled']).toBe(
        false,
      )
    })

    it('releases a cancelled reservation while the renderer write is pending', async () => {
      useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = false
      const finishRendererSetup = deferRendererEnable()
      let accountAIsStale = false
      const controller = await freshController()

      const accountAStart = controller.beginTour(
        'image_z_image_turbo',
        () => accountAIsStale,
      )
      await vi.advanceTimersByTimeAsync(0)
      accountAIsStale = true
      const canceling = controller.cancelPendingStart()

      expect(useOnboardingTourStore().activeTour).toBeNull()
      finishRendererSetup()
      await expect(accountAStart).resolves.toBe(false)
      await canceling
    })

    it('transfers a pending renderer enable to the next handoff for cleanup', async () => {
      useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = false
      const finishRendererSetup = deferRendererEnable()
      let accountAIsStale = false
      const controller = await freshController()

      const accountAStart = controller.beginTour(
        'image_z_image_turbo',
        () => accountAIsStale,
      )
      await vi.advanceTimersByTimeAsync(0)
      accountAIsStale = true
      vi.mocked(useOnboardingTourStore().startTour).mockResolvedValue(false)
      const accountBStart = controller.beginTour('image_z_image_turbo')
      finishRendererSetup()
      await expect(accountAStart).resolves.toBe(false)

      await vi.advanceTimersByTimeAsync(INTRO_PREVIEW_MS)
      await expect(accountBStart).resolves.toBe(false)

      expect(useSettingStore().set).toHaveBeenCalledTimes(2)
      expect(useSettingStore().set).toHaveBeenNthCalledWith(
        1,
        'Comfy.VueNodes.Enabled',
        true,
      )
      expect(useSettingStore().settingValues['Comfy.VueNodes.Enabled']).toBe(
        false,
      )
    })

    it('keeps the renderer enabled when the next handoff starts its tour', async () => {
      useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = false
      const finishRendererSetup = deferRendererEnable()
      let accountAIsStale = false
      const controller = await freshController()

      const accountAStart = controller.beginTour(
        'image_z_image_turbo',
        () => accountAIsStale,
      )
      await vi.advanceTimersByTimeAsync(0)
      accountAIsStale = true
      const canceling = controller.cancelPendingStart()
      const accountBStart = controller.beginTour('image_z_image_turbo')
      finishRendererSetup()
      await expect(accountAStart).resolves.toBe(false)
      await canceling

      await vi.advanceTimersByTimeAsync(INTRO_PREVIEW_MS)
      await expect(accountBStart).resolves.toBe(true)

      expect(useSettingStore().settingValues['Comfy.VueNodes.Enabled']).toBe(
        true,
      )
      expect(useSettingStore().set).toHaveBeenCalledOnce()
    })

    it('cleans up when the successor adopting a pending enable is cancelled', async () => {
      useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = false
      const finishRendererSetup = deferRendererEnable()
      let accountAIsStale = false
      let accountBIsStale = false
      const controller = await freshController()

      const accountAStart = controller.beginTour(
        'image_z_image_turbo',
        () => accountAIsStale,
      )
      await vi.advanceTimersByTimeAsync(0)
      accountAIsStale = true
      const accountBStart = controller.beginTour(
        'image_z_image_turbo',
        () => accountBIsStale,
      )
      accountBIsStale = true
      const canceling = controller.cancelPendingStart()
      finishRendererSetup()

      await expect(accountAStart).resolves.toBe(false)
      await expect(accountBStart).resolves.toBe(false)
      await canceling
      expect(useSettingStore().settingValues['Comfy.VueNodes.Enabled']).toBe(
        false,
      )
    })

    it('restores the renderer after its enable fails to persist', async () => {
      useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = false
      vi.mocked(useSettingStore().set).mockImplementationOnce(
        async (key, value) => {
          Object.assign(useSettingStore().settingValues, { [key]: value })
          throw new Error('failed to persist renderer setting')
        },
      )
      const controller = await freshController()

      await expect(controller.beginTour('image_z_image_turbo')).rejects.toThrow(
        'failed to persist renderer setting',
      )
      expect(useSettingStore().settingValues['Comfy.VueNodes.Enabled']).toBe(
        false,
      )
      expect(useOnboardingTourStore().activeTour).toBeNull()
      vi.mocked(useOnboardingTourStore().startTour).mockResolvedValue(false)
      const retrying = controller.beginTour('image_z_image_turbo')
      await vi.advanceTimersByTimeAsync(INTRO_PREVIEW_MS)

      await expect(retrying).resolves.toBe(false)
      expect(useOnboardingTourStore().startTour).toHaveBeenCalledWith(
        'firstRun',
      )
      expect(useSettingStore().settingValues['Comfy.VueNodes.Enabled']).toBe(
        false,
      )
    })

    it('frees the screen while the renderer rollback is still persisting', async () => {
      useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = false
      vi.mocked(useSettingStore().set).mockImplementation((key, value) => {
        Object.assign(useSettingStore().settingValues, { [key]: value })
        return value
          ? Promise.resolve({ status: 'saved' })
          : new Promise(() => {})
      })
      vi.mocked(useOnboardingTourStore().startTour).mockResolvedValue(false)
      const controller = await freshController()

      void controller.beginTour('image_z_image_turbo')
      await vi.advanceTimersByTimeAsync(INTRO_PREVIEW_MS)

      expect(useOnboardingTourStore().activeTour).toBeNull()
    })

    it('leaves the workflow undimmed before taking the screen over', async () => {
      mocks.steps = [runStep()]
      const controller = await freshController()
      void controller.beginTour('image_z_image_turbo')

      await vi.advanceTimersByTimeAsync(INTRO_PREVIEW_MS - 1)
      expect(
        useOnboardingTourStore().startTour,
        'a user who just picked a template deserves a look at it before the scrim',
      ).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(1)
      expect(useOnboardingTourStore().startTour).toHaveBeenCalledWith(
        'firstRun',
      )
    })

    it('owns the screen for the whole preview, not only once the tour opens', async () => {
      mocks.steps = [runStep()]
      const controller = await freshController()
      const engine = useOnboardingTourStore()

      const starting = controller.beginTour('image_z_image_turbo')
      await vi.advanceTimersByTimeAsync(0)
      expect(
        engine.activeTour,
        'the preview is the tour’s: a canvas reading as free here is one the card lands on',
      ).toBe('firstRun')
      expect(
        engine.tourStarted,
        'nothing of the tour has run yet, so nothing may act on it as a live tour',
      ).toBe(false)

      await vi.advanceTimersByTimeAsync(INTRO_PREVIEW_MS - 1)
      expect(engine.activeTour).toBe('firstRun')

      await vi.advanceTimersByTimeAsync(1)
      await starting
      expect(
        engine.startTour,
        'the reservation must not change when the tour actually starts',
      ).toHaveBeenCalledWith('firstRun')
    })

    it('owns the screen before an async renderer switch can expose another layer', async () => {
      useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = false
      const finishRendererSetup = deferRendererEnable()
      mocks.steps = [runStep()]
      const controller = await freshController()
      const engine = useOnboardingTourStore()

      const starting = controller.beginTour('image_z_image_turbo')
      await vi.advanceTimersByTimeAsync(0)

      expect(engine.activeTour).toBe('firstRun')
      expect(engine.tourStarted).toBe(false)

      finishRendererSetup()
      await vi.advanceTimersByTimeAsync(INTRO_PREVIEW_MS)
      await starting
    })

    it('gives the reservation back when starting the tour throws', async () => {
      mocks.steps = [runStep()]
      vi.mocked(useOnboardingTourStore().startTour).mockRejectedValue(
        new Error('engine unavailable'),
      )
      const controller = await freshController()

      const settled = controller
        .beginTour('image_z_image_turbo')
        .catch((error: unknown) => error)
      await vi.advanceTimersByTimeAsync(INTRO_PREVIEW_MS)

      expect(await settled).toMatchObject({ message: 'engine unavailable' })
      expect(
        useOnboardingTourStore().activeTour,
        'a throw is the one path that leaks a reservation, and it leaks it forever',
      ).toBeNull()
    })

    it('hands back the canvas targets when the engine turns the start down', async () => {
      mocks.steps = [runStep()]
      vi.mocked(useOnboardingTourStore().startTour).mockImplementation(
        async () => {
          await resolveRegisteredTour()
          return false
        },
      )
      const controller = await freshController()

      const starting = controller.beginTour('image_z_image_turbo')
      await vi.advanceTimersByTimeAsync(INTRO_PREVIEW_MS)
      await starting

      expect(
        mocks.releaseFirstRunTargets,
        'resolving the steps registered them, and no tour will end to release them',
      ).toHaveBeenCalled()
    })
  })

  describe('a run behind a dropped socket', () => {
    /**
     * A run the queue accepted: the click reports `generating`, then the
     * backend answers with a status. The acknowledgement matters — an
     * unacknowledged submission is a refusal, and is covered separately below.
     */
    async function generatingRun() {
      await tourOnRunStep()
      mountRunButton('queue-button', () => {}).click()
      expect(mocks.runState.value).toBe('generating')
      await finishRun(TOUR_WORKFLOW, 'running')
      const { api } = await import('@/scripts/api')
      return api
    }

    it('stops promising a result the queue never accepted', async () => {
      await tourOnRunStep()
      mountRunButton('queue-button', () => {}).click()
      expect(mocks.runState.value).toBe('generating')

      // No status ever arrives. A refused submission gets no prompt_id, and
      // account preconditions - sign-in, subscription, credits - are kept out
      // of the error stores on purpose, so nothing else can report this.
      await vi.advanceTimersByTimeAsync(ACCEPT_DEADLINE_MS)

      expect(
        mocks.runState.value,
        'a paid user out of credits is refused silently; the card must not promise a result forever',
      ).toBe('failed')
    })

    it('leaves a run accepted but still waiting for a machine alone', async () => {
      // Cloud accepts the job and reports "Waiting for a machine" — it is in
      // `initializingJobIds` with NO workflow status until a worker picks it
      // up, which routinely outlasts the deadline. Keying on status instead of
      // acceptance would fail this healthy run and tell the user to run again,
      // prompting a duplicate paid submission.
      await tourOnRunStep()
      mountRunButton('queue-button', () => {}).click()
      await acceptRun(TOUR_WORKFLOW)

      await vi.advanceTimersByTimeAsync(ACCEPT_DEADLINE_MS * 4)

      expect(
        mocks.runState.value,
        'an accepted job with no status yet is queued, not refused',
      ).toBe('generating')
    })

    it('lets the offline grace outlive the acceptance deadline', async () => {
      // The grace is 20s and the acceptance deadline 15s. A drop before the
      // first status must still get the full grace: acceptance arrives on the
      // queuePrompt response, not the socket, so it disarms this deadline even
      // while the connection is down.
      const { api } = await import('@/scripts/api')
      await tourOnRunStep()
      mountRunButton('queue-button', () => {}).click()
      await acceptRun(TOUR_WORKFLOW)

      api.dispatchCustomEvent('reconnecting')
      await vi.advanceTimersByTimeAsync(OFFLINE_GRACE_MS - 1)

      expect(
        mocks.runState.value,
        'the 15s acceptance deadline must not cut the 20s grace short',
      ).toBe('generating')
    })

    it('leaves an accepted run past the acceptance deadline alone', async () => {
      await generatingRun()

      await vi.advanceTimersByTimeAsync(ACCEPT_DEADLINE_MS * 4)

      expect(
        mocks.runState.value,
        'the deadline is on acceptance, not on the run: a job that answered must never be cut short',
      ).toBe('generating')
    })

    it('stops promising a result once the socket stays gone', async () => {
      const api = await generatingRun()

      api.dispatchCustomEvent('reconnecting')
      await vi.advanceTimersByTimeAsync(OFFLINE_GRACE_MS)

      expect(
        mocks.runState.value,
        'nothing reports a run whose socket never came back, so the card waits forever',
      ).toBe('failed')
    })

    it('keeps waiting when the socket comes back', async () => {
      const api = await generatingRun()

      api.dispatchCustomEvent('reconnecting')
      await vi.advanceTimersByTimeAsync(OFFLINE_GRACE_MS / 2)
      api.dispatchCustomEvent('reconnected')
      await vi.advanceTimersByTimeAsync(OFFLINE_GRACE_MS)

      expect(
        mocks.runState.value,
        'a blink of connection loss must not fail a run that is still going',
      ).toBe('generating')
    })

    it('leaves a run that is still reporting alone', async () => {
      await generatingRun()

      await vi.advanceTimersByTimeAsync(OFFLINE_GRACE_MS * 3)

      expect(
        mocks.runState.value,
        'video takes minutes; a timer that does not need the socket to drop fails healthy runs',
      ).toBe('generating')
    })

    it('lets a recovered socket cancel every retry that preceded it', async () => {
      const api = await generatingRun()

      // Only the first retry may own the deadline, or reconnecting leaves
      // timers behind that no single `reconnected` can clear.
      for (let attempt = 0; attempt < 3; attempt++) {
        api.dispatchCustomEvent('reconnecting')
        await vi.advanceTimersByTimeAsync(OFFLINE_GRACE_MS / 4)
      }
      api.dispatchCustomEvent('reconnected')
      await vi.advanceTimersByTimeAsync(OFFLINE_GRACE_MS * 2)

      expect(
        mocks.runState.value,
        'a run that came back must not be failed by a timer an earlier retry armed',
      ).toBe('generating')
    })

    it('keeps a run that landed while the socket was gone', async () => {
      const api = await generatingRun()

      api.dispatchCustomEvent('reconnecting')
      await finishRun(TOUR_WORKFLOW, 'completed')
      await vi.advanceTimersByTimeAsync(OFFLINE_GRACE_MS)

      expect(
        mocks.runState.value,
        'the grace timer must not clobber an outcome that arrived before it fired',
      ).toBe('succeeded')
    })

    it('stops promising a result once the queue lets go of its job', async () => {
      await tourOnRunStep()
      mountRunButton('queue-button', () => {}).click()
      await acceptRun(TOUR_WORKFLOW)

      await removeRun()

      expect(
        mocks.runState.value,
        'an accepted job that leaves without an outcome leaves the card waiting on a result nobody will send',
      ).toBe('failed')
    })

    it('stops promising a result when a running job is dropped mid-run', async () => {
      // `handleServiceLevelError` ("Job has stagnated") is the live path: it
      // drops the job and records a prompt error but never touches
      // `workflowStatus`, so the `running` from `handleExecutionStart`
      // outlives the run and no status change reports the end.
      //
      // Deliberately not the mid-run credits path — #15161 made
      // `handleAccountPreconditionError` clear the status, so that one ends
      // via the `undefined`-after-`running` branch without this watcher.
      await tourOnRunStep()
      mountRunButton('queue-button', () => {}).click()
      await acceptRun(TOUR_WORKFLOW)
      await finishRun(TOUR_WORKFLOW, 'running')

      await removeRun()

      expect(
        mocks.runState.value,
        'a stagnated run keeps its running status, so losing the job is the only signal left',
      ).toBe('failed')
    })

    it('keeps a completed run that drops out of the queue as it finishes', async () => {
      await tourOnRunStep()
      mountRunButton('queue-button', () => {}).click()
      await acceptRun(TOUR_WORKFLOW)

      // `handleExecutionSuccess` reports the outcome and drops the job in one
      // tick, so both land before either watcher runs.
      void finishRun(TOUR_WORKFLOW, 'completed')
      await removeRun()

      expect(
        mocks.runState.value,
        'every healthy run leaves the queue when it finishes; failing those would fail every run',
      ).toBe('succeeded')
    })

    it('keeps a failed run that leaves the queue after reporting', async () => {
      await tourOnRunStep()
      mountRunButton('queue-button', () => {}).click()
      await acceptRun(TOUR_WORKFLOW)
      await finishRun(TOUR_WORKFLOW, 'failed')

      await removeRun()

      expect(
        mocks.runState.value,
        'a reported outcome is the last word; losing the job afterwards says nothing new',
      ).toBe('failed')
    })

    // Pins the transition gate on the status watcher. The stagnation path
    // leaves `running` in `workflowStatus` forever, and that source
    // re-evaluates whenever the map is replaced for *any* workflow. Without
    // the gate the stale `running` is re-read and the card goes back to
    // promising a result it has already given up on.
    it('stays failed when an unrelated workflow churns the status map', async () => {
      await tourOnRunStep()
      mountRunButton('queue-button', () => {}).click()
      await acceptRun(TOUR_WORKFLOW)
      await finishRun(TOUR_WORKFLOW, 'running')

      await removeRun()
      expect(mocks.runState.value).toBe('failed')

      await finishRun(OTHER_WORKFLOW, 'running')

      expect(
        mocks.runState.value,
        'another workflow starting is not this run coming back from the dead',
      ).toBe('failed')
    })

    // The other half of the stagnation path: the prompt error it records must
    // still be able to end the run while the stale `running` sits there.
    it('gives up on a stagnated job that leaves an error and a stale status', async () => {
      await tourOnRunStep()
      const rootGraphId = viewNewRootGraph()
      mountRunButton('queue-button', () => {}).click()
      await acceptRun(TOUR_WORKFLOW)
      await finishRun(TOUR_WORKFLOW, 'running')

      useExecutionErrorStore().recordPromptError(rootGraphId, promptRefusal)
      await removeRun()

      expect(
        mocks.runState.value,
        'a stagnated run reports an error and abandons the job; the status it leaves behind is not news',
      ).toBe('failed')
    })
  })

  describe('run outcome', () => {
    it('moves on with the Run click rather than waiting out the run', async () => {
      await tourOnRunStep()

      mountRunButton('queue-button', () => {}).click()

      expect(
        useOnboardingTourStore().next,
        'a run takes minutes; a tour parked on a button the user already pressed reads as broken',
      ).toHaveBeenCalled()
      expect(mocks.runState.value).toBe('generating')
    })

    it('hands the last step to the engine like any other', async () => {
      await tourOnRunStep()
      Object.assign(useOnboardingTourStore(), { isLast: true })

      mountRunButton('queue-button', () => {}).click()

      expect(
        useOnboardingTourStore().next,
        'ending a tour is the engine’s call; the button only reports the click',
      ).toHaveBeenCalled()
    })

    it('ends the tour when the user swaps to a workflow its ids do not describe', async () => {
      await tourOnRunStep()
      expect(registeredTourHolds()).toBe(true)

      useWorkflowStore().activeWorkflow = OTHER_WORKFLOW
      await nextTick()

      expect(
        registeredTourHolds(),
        'node ids are graph-local, so the tour points at strangers now',
      ).toBe(false)
    })

    it('keeps the tour running while its own workflow stays active', async () => {
      await tourOnRunStep()

      await finishRun(TOUR_WORKFLOW, 'running')

      expect(
        registeredTourHolds(),
        'a tour must not end just because its run progressed',
      ).toBe(true)
    })

    it('ends the tour when the user switches into the linear view mid-walk', async () => {
      await tourOnRunStep()
      expect(registeredTourHolds()).toBe(true)

      useCanvasStore().linearMode = true
      await nextTick()

      expect(
        registeredTourHolds(),
        'the canvas the tour is pointing at goes away the moment linear mode takes over',
      ).toBe(false)
    })

    it('ignores a run that finished for another workflow', async () => {
      await tourOnRunStep()
      useWorkflowStore().activeWorkflow = OTHER_WORKFLOW

      await finishRun(OTHER_WORKFLOW, 'failed')

      expect(
        mocks.runState.value,
        'a job the tour did not start must not speak for the tour',
      ).toBe('idle')
    })

    it('stops promising a result once the user stops the run', async () => {
      await tourOnRunStep()
      await finishRun(TOUR_WORKFLOW, 'running')

      await dropRun(TOUR_WORKFLOW)

      expect(
        mocks.runState.value,
        'a stop drops the status, so the card would promise a result forever',
      ).toBe('failed')
    })

    it('leaves a run it never saw start alone', async () => {
      await tourOnRunStep()

      await dropRun(TOUR_WORKFLOW)

      expect(
        mocks.runState.value,
        'a status that was never running has no outcome to report',
      ).toBe('idle')
    })

    it('says so when the run produced nothing', async () => {
      await tourOnRunStep()

      await finishRun(TOUR_WORKFLOW, 'failed')

      expect(
        mocks.runState.value,
        'announcing a result that does not exist is the bug D2 filed',
      ).toBe('failed')
    })

    it('reports a run still in flight', async () => {
      await tourOnRunStep()

      await finishRun(TOUR_WORKFLOW, 'running')

      expect(mocks.runState.value).toBe('generating')
    })

    it('hands the next tour a run state of its own', async () => {
      await tourOnRunStep()
      await finishRun(TOUR_WORKFLOW, 'completed')
      expect(mocks.runState.value).toBe('succeeded')

      await endTour(COMPLETED)

      expect(
        mocks.runState.value,
        'inheriting the last outcome opens the next Result step already reporting',
      ).toBe('idle')
    })

    it('remembers a run that landed after the queue drops its status', async () => {
      await tourOnRunStep()
      await finishRun(TOUR_WORKFLOW, 'running')
      await finishRun(TOUR_WORKFLOW, 'completed')

      mocks.workflowStatus.value = new Map()
      await nextTick()

      expect(
        mocks.runState.value,
        'the tab clears a terminal status, and the Result step still has to report it',
      ).toBe('succeeded')
    })

    it('tells a run that landed apart from one that never started', async () => {
      await tourOnRunStep()
      await finishRun(TOUR_WORKFLOW, 'running')

      await finishRun(TOUR_WORKFLOW, 'completed')

      expect(
        mocks.runState.value,
        'sharing a state with never-ran leaves the Result step unable to tell them apart',
      ).toBe('succeeded')
    })

    it('gives up on a run the queue refused', async () => {
      await tourOnRunStep()
      const rootGraphId = viewNewRootGraph()
      mountRunButton('queue-button', () => {}).click()

      useExecutionErrorStore().recordNodeErrors(rootGraphId, {
        '1': nodeError([validationError('required_input_missing', 'model')]),
      })
      await nextTick()

      expect(
        mocks.runState.value,
        'a refused prompt never executes, so no status will ever end the wait',
      ).toBe('failed')
    })

    it('gives up on a run the validator refused before it reached a node', async () => {
      await tourOnRunStep()
      const rootGraphId = viewNewRootGraph()
      mountRunButton('queue-button', () => {}).click()

      useExecutionErrorStore().recordPromptError(rootGraphId, promptRefusal)
      await nextTick()

      expect(
        mocks.runState.value,
        'a prompt refused whole never reaches a node, so no node error and no status will ever end the wait',
      ).toBe('failed')
    })

    it('leaves errors alone until the tour has run something', async () => {
      await tourOnRunStep()
      const rootGraphId = viewNewRootGraph()

      useExecutionErrorStore().recordPromptError(rootGraphId, promptRefusal)
      await nextTick()

      expect(
        mocks.runState.value,
        'errors already on screen when the tour reaches Run are not its run',
      ).toBe('idle')
    })
  })

  describe('the nudge', () => {
    it('arms only once the tour is over', async () => {
      const { controller } = await tourOnRunStep()
      expect(
        controller.nudgeArmed.value,
        'a nudge fighting a live tour for the screen helps nobody',
      ).toBe(false)

      await endTour(COMPLETED)

      expect(controller.nudgeArmed.value).toBe(true)
    })

    it('arms whatever the run did', async () => {
      const { controller } = await tourOnRunStep()
      mountRunButton('queue-button', () => {}).click()
      await finishRun(TOUR_WORKFLOW, 'failed')

      await endTour(COMPLETED)

      expect(
        controller.nudgeArmed.value,
        'the user who most needs somewhere to go next is the one whose first run failed',
      ).toBe(true)
    })

    it('takes an armed nudge off the screen when a second tour starts', async () => {
      const { controller } = await tourOnRunStep()
      await endTour(COMPLETED)
      expect(controller.nudgeArmed.value).toBe(true)

      const starting = controller.beginTour('image_z_image_turbo')
      await vi.advanceTimersByTimeAsync(INTRO_PREVIEW_MS)
      await starting

      expect(
        controller.nudgeArmed.value,
        'a nudge left over from the last tour would sit on top of this one',
      ).toBe(false)
    })

    it('congratulates a tour the user walked to the end', async () => {
      const { controller } = await tourOnRunStep()

      await endTour(COMPLETED)

      expect(controller.tourWasCompleted.value).toBe(true)
    })

    it.for(UNFINISHED_ENDINGS)(
      'congratulates nobody for a tour $named',
      async ({ ending }) => {
        const { controller } = await tourOnRunStep()

        await endTour(ending)

        expect(
          controller.tourWasCompleted.value,
          'a tour the user never walked to the end made no first result to congratulate',
        ).toBe(false)
      },
    )

    it.for(EVERY_ENDING)(
      'still offers the nudge after a tour $named',
      async ({ ending }) => {
        const { controller } = await tourOnRunStep()

        await endTour(ending)

        expect(
          controller.nudgeArmed.value,
          'suppressing the nudge takes the way forward from the user who most needs it (#14144)',
        ).toBe(true)
      },
    )

    it('congratulates nobody when the tour never appeared', async () => {
      mocks.steps = []
      useWorkflowStore().activeWorkflow = TOUR_WORKFLOW
      vi.mocked(useOnboardingTourStore().startTour).mockImplementation(
        async () => {
          await resolveRegisteredTour()
          tourStarts('firstRun')
          await nextTick()
          tourIsOver()
          return false
        },
      )
      const controller = await freshController()

      const starting = controller.beginTour('image_z_image_turbo')
      await vi.advanceTimersByTimeAsync(INTRO_PREVIEW_MS)
      await starting
      await nextTick()

      expect(
        controller.tourWasCompleted.value,
        'a tour that resolved no steps made nothing for the nudge to celebrate',
      ).toBe(false)
      expect(
        controller.nudgeArmed.value,
        'a user who saw no tour is the one who most needs somewhere to go next',
      ).toBe(true)
    })

    it('offers nothing after a reservation that was given back', async () => {
      mocks.steps = [runStep()]
      vi.mocked(useOnboardingTourStore().startTour).mockResolvedValue(false)
      const controller = await freshController()

      const starting = controller.beginTour('image_z_image_turbo')
      await vi.advanceTimersByTimeAsync(INTRO_PREVIEW_MS)
      await starting
      await nextTick()

      expect(
        controller.nudgeArmed.value,
        'a reservation given back before the run began is not a tour the user has been through',
      ).toBe(false)
    })

    it('stops offering the nudge once it is waved away', async () => {
      const { controller } = await tourOnRunStep()
      tourIsOver()
      await nextTick()

      controller.dismissNudge()

      expect(
        controller.nudgeArmed.value,
        'nothing re-arms it, so dismissal has to be the end of it',
      ).toBe(false)
    })
  })

  describe('the paywall', () => {
    it('parks the tour on a Run click it cannot fund', async () => {
      await tourOnRunStep()
      mocks.canRunWorkflows.value = false
      const underlyingHandler = vi.fn()
      const click = new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
      })
      mountRunButton(
        'subscribe-to-run-button',
        underlyingHandler,
      ).dispatchEvent(click)

      expect(
        underlyingHandler,
        'the subscribe button opens the paywall itself, with its own reason and telemetry',
      ).toHaveBeenCalled()
      expect(
        useSubscriptionPaywall().showSubscriptionDialog,
        'opening it here too would replace the button reason with the tour own',
      ).not.toHaveBeenCalled()
      expect(
        useOnboardingTourStore().postpone,
        'whoever subscribes off the back of this still has their first run ahead of them',
      ).toHaveBeenCalled()
      expect(useOnboardingTourStore().skip).not.toHaveBeenCalled()
      expect(
        useOnboardingTourStore().next,
        'nothing was queued, so there is no result to send the user to',
      ).not.toHaveBeenCalled()
    })

    it('keeps parking after the step renames its copy', async () => {
      await tourOnRunStep()
      Object.assign(useOnboardingTourStore(), {
        step: { ...runStep(), name: 'run.cloud' },
      })
      mocks.canRunWorkflows.value = false
      await nextTick()
      const underlyingHandler = vi.fn()

      mountRunButton('subscribe-to-run-button', underlyingHandler).click()

      expect(
        useOnboardingTourStore().next,
        'a translation key is copy, so renaming it must not walk the tour onto a run that never queued',
      ).not.toHaveBeenCalled()
      expect(useOnboardingTourStore().postpone).toHaveBeenCalled()
    })

    it('leaves the Run button alone on a step the user can walk past', async () => {
      await tourOnRunStep()
      Object.assign(useOnboardingTourStore(), {
        step: {
          kind: 'spotlight',
          name: 'result.image',
          placement: 'auto',
        },
      })
      await nextTick()
      const underlyingHandler = vi.fn()

      mountRunButton('queue-button', underlyingHandler).click()

      expect(
        underlyingHandler,
        'only the step whose sole way forward is running may intercept the run',
      ).toHaveBeenCalled()
      expect(useOnboardingTourStore().next).not.toHaveBeenCalled()
    })

    it('lets a funded run through untouched', async () => {
      await tourOnRunStep()
      const underlyingHandler = vi.fn()

      mountRunButton('queue-button', underlyingHandler).click()

      expect(underlyingHandler).toHaveBeenCalled()
      expect(useOnboardingTourStore().postpone).not.toHaveBeenCalled()
    })

    it('does not walk the tour on for a run it just refused', async () => {
      await tourOnRunStep()
      mocks.canRunWorkflows.value = false

      mountRunButton('subscribe-to-run-button', () => {}).click()

      expect(
        useOnboardingTourStore().next,
        'nothing was queued, so there is no result to send the user to',
      ).not.toHaveBeenCalled()
    })

    it('does not end a running tour when funds run out mid-step', async () => {
      await tourOnRunStep()

      mocks.canRunWorkflows.value = false
      await nextTick()

      expect(
        useOnboardingTourStore().postpone,
        'the paywall is keyed to the click, so an active tour survives losing eligibility',
      ).not.toHaveBeenCalled()
    })
  })
})
