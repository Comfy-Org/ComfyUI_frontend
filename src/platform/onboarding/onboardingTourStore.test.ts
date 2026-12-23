import type { AppMode } from '@comfyorg/graph-model/appMode'
import { useTelemetry } from '@comfyorg/telemetry'
import type {
  OnboardingTourStepStage,
  OnboardingTourStepMetadata,
} from '@comfyorg/telemetry/types'
import type { DetachedWindowAPI } from 'happy-dom'
import { assert, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { useAppMode } from '@/composables/useAppMode'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { ChangeTracker } from '@/scripts/changeTracker'
import { useAppModeStore } from '@/stores/appModeStore'
import { useSidebarTabStore } from '@/stores/workspace/sidebarTabStore'

import {
  clearCoachmarks,
  registerCoachmark,
  unregisterCoachmark,
} from './coachmarkRegistry'
import {
  FIRST_RUN_COACH_IDS,
  TOUR_SEEN_SETTING,
  registerTour,
  tourDefinition,
} from './onboardingTours'
import type { CoachId, CoachStep } from './onboardingTours'
import { useOnboardingTourStore } from './onboardingTourStore'

vi.mock(import('@comfyorg/telemetry'))

const dispatcher = useTelemetry()
assert.exists(dispatcher)
const trackOnboardingTour = vi.mocked<
  (stage: OnboardingTourStepStage, metadata: OnboardingTourStepMetadata) => void
>(dispatcher.trackOnboardingTour)

const APP_MODE_TARGETS: CoachId[] = [
  'inputs-list',
  'app-run-button',
  'outputs',
  'assets-panel',
]

function seenTours(): string[] {
  return useSettingStore().get(TOUR_SEEN_SETTING)
}

function setViewport(viewport: { width: number; height: number }) {
  const happyDOM = (window as unknown as { happyDOM?: DetachedWindowAPI })
    .happyDOM
  if (!happyDOM) {
    throw new Error('window.happyDOM is unavailable to set viewport')
  }
  happyDOM.setViewport(viewport)
}

function mountStore() {
  return useOnboardingTourStore()
}

function startedCount() {
  return trackOnboardingTour.mock.calls.filter(([stage]) => stage === 'started')
    .length
}

function shownCoachId(step: CoachStep | null | undefined) {
  return step?.kind === 'spotlight' ? step.coachId : undefined
}

function shownCount(coachId?: CoachId) {
  return trackOnboardingTour.mock.calls.filter(
    ([stage, meta]) =>
      stage === 'step_shown' && (!coachId || meta.coach_id === coachId),
  ).length
}

beforeEach(async () => {
  useWorkflowStore().provideChangeTracker(ChangeTracker)
  const workflow = await useWorkflowStore().createTemporary('test.json').load()
  assert(workflow)
  useWorkflowStore().activeWorkflow = workflow
  useSettingStore().settingValues[TOUR_SEEN_SETTING] = []
  vi.mocked(useSettingStore().set).mockImplementation(
    (key: string, value: unknown) => {
      Object.assign(useSettingStore().settingValues, { [key]: value })
      return Promise.resolve({ status: 'saved' })
    },
  )
})

beforeEach(() => {
  Object.assign(useAppModeStore(), { hasOutputs: false })
})

describe('onboardingTourStore', () => {
  // Removed in teardown even when a test throws before its own cleanup.
  const appendedTargets: HTMLElement[] = []
  const restoreOnEnter: (() => void)[] = []

  afterEach(() => {
    clearCoachmarks()
    restoreOnEnter.forEach((restore) => restore())
    restoreOnEnter.length = 0
    appendedTargets.forEach((el) => el.remove())
    appendedTargets.length = 0
    setViewport({ width: 1024, height: 768 })
  })

  /** Register one laid-out element for a coach id, so its step resolves at once. */
  function mountTarget(id: CoachId): HTMLElement {
    const el = document.createElement('div')
    el.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100)
    document.body.appendChild(el)
    appendedTargets.push(el)
    registerCoachmark(id, el)
    return el
  }

  function registerAppModeTargets(
    ids: CoachId[] = APP_MODE_TARGETS,
  ): Map<CoachId, HTMLElement> {
    return new Map(ids.map((id) => [id, mountTarget(id)]))
  }

  function enterApp(mode: AppMode, hasOutputs: boolean) {
    useAppMode().setMode(mode)
    Object.assign(useAppModeStore(), { hasOutputs })
  }

  beforeEach(() => enterApp('app', false))

  it('auto-opens when entering a populated app it has not seen', async () => {
    mountStore()
    enterApp('app', true)
    await nextTick()
    expect(startedCount()).toBe(1)
  })

  it('auto-opens when instantiated in an already-populated app', async () => {
    enterApp('app', true)
    mountStore()
    await nextTick()
    expect(startedCount()).toBe(1)
  })

  it('does not auto-open in an empty app with no linear controls', async () => {
    mountStore()
    enterApp('app', false)
    await nextTick()
    expect(startedCount()).toBe(0)
  })

  it('does not auto-open in arrange (builder) mode', async () => {
    mountStore()
    enterApp('builder:arrange', true)
    await nextTick()
    expect(startedCount()).toBe(0)
  })

  it('does not auto-open on a mobile-width viewport', async () => {
    setViewport({ width: 500, height: 800 })
    enterApp('app', true)
    mountStore()
    await nextTick()
    expect(startedCount()).toBe(0)
  })

  it('does not auto-open a populated app once the tour has been dismissed', async () => {
    useSettingStore().settingValues[TOUR_SEEN_SETTING] = ['appMode']
    mountStore()
    enterApp('app', true)
    await nextTick()
    expect(startedCount()).toBe(0)
  })

  it('replays a seen tour when explicitly requested', async () => {
    useSettingStore().settingValues[TOUR_SEEN_SETTING] = ['appMode']
    const store = mountStore()
    store.replayTour('appMode')
    await nextTick()
    expect(startedCount()).toBe(1)
  })

  it('dismisses a replayed tour without the seen-flag when the user leaves its mode', async () => {
    useSettingStore().settingValues[TOUR_SEEN_SETTING] = ['appMode']
    const store = mountStore()
    enterApp('app', false)
    await nextTick()
    store.replayTour('appMode')
    await nextTick()
    expect(store.step?.name).toBe('landing')

    enterApp('graph', false)
    await nextTick()

    expect(store.step).toBeNull()
    const skipped = trackOnboardingTour.mock.calls.find(
      ([stage]) => stage === 'skipped',
    )
    expect(skipped?.[1]).toMatchObject({ skip_reason: 'trigger_lost' })
  })

  it('keeps the tour running when outputs disappear but the mode still holds', async () => {
    registerAppModeTargets()
    const store = mountStore()
    enterApp('app', true)
    await nextTick()
    expect(startedCount()).toBe(1)

    enterApp('app', false)
    await nextTick()

    expect(store.step).not.toBeNull()
  })

  it('marks the tour seen when it ends normally', async () => {
    const store = mountStore()
    store.replayTour('appMode')
    await nextTick()
    store.skip()
    expect(seenTours()).toContain('appMode')

    // A deliberate dismissal reports the user as the skip reason.
    const skipped = trackOnboardingTour.mock.calls.find(
      ([stage]) => stage === 'skipped',
    )
    expect(skipped?.[1]).toMatchObject({ skip_reason: 'user' })
  })

  describe('a tour committed but not yet started', () => {
    it('is named by activeTour before any of it is on screen', () => {
      const store = mountStore()

      expect(store.commitTour('appMode')).toBe(true)

      expect(
        store.activeTour,
        'a reserved tour that reads as no tour is the gap this phase exists to close',
      ).toBe('appMode')
      expect(
        store.tourStarted,
        'nothing of it has run, so anything tearing a tour down has nothing to do',
      ).toBe(false)
      expect(store.step).toBeNull()
      expect(startedCount()).toBe(0)
    })

    it('starts the run it reserved rather than refusing its own reservation', async () => {
      const store = mountStore()
      store.commitTour('appMode')

      expect(await store.startTour('appMode')).toBe(true)

      expect(store.tourStarted).toBe(true)
      expect(startedCount()).toBe(1)
      expect(store.step?.name).toBe('landing')
    })

    it('gives a reservation back to idle', () => {
      const store = mountStore()
      store.commitTour('appMode')

      expect(store.releaseTour('appMode')).toBe(true)

      expect(store.activeTour).toBeNull()
      expect(store.tourStarted).toBe(false)
    })

    it('starts an automatic tour the reservation had blocked once it is released', async () => {
      const store = mountStore()
      store.commitTour('firstRun')
      enterApp('app', true)
      await nextTick()
      expect(startedCount()).toBe(0)

      store.releaseTour('firstRun')
      await nextTick()

      expect(store.activeTour).toBe('appMode')
      expect(startedCount()).toBe(1)
    })

    it('refuses to give back a reservation taken for another tour', () => {
      const store = mountStore()
      store.commitTour('appMode')

      expect(store.releaseTour('firstRun')).toBe(false)

      expect(store.activeTour).toBe('appMode')
    })

    it('refuses a second reservation while one is held', () => {
      const store = mountStore()
      store.commitTour('appMode')

      expect(store.commitTour('firstRun')).toBe(false)

      expect(store.activeTour).toBe('appMode')
    })

    it('refuses a reservation over a tour already running', async () => {
      const store = mountStore()
      store.replayTour('appMode')
      await nextTick()

      expect(store.commitTour('firstRun')).toBe(false)

      expect(store.activeTour).toBe('appMode')
    })

    it('reports no ending for a tour that never started', () => {
      const store = mountStore()
      store.commitTour('appMode')

      store.skip()

      expect(
        store.activeTour,
        'a reservation is not a tour the user can have skipped',
      ).toBe('appMode')
      expect(trackOnboardingTour).not.toHaveBeenCalled()
      expect(store.lastEnding).toBeNull()
      expect(
        seenTours(),
        'marking it seen would spend the tour the user never had',
      ).not.toContain('appMode')
    })

    it('keeps a reservation its tour refused, for the holder to release', async () => {
      useSettingStore().settingValues[TOUR_SEEN_SETTING] = ['appMode']
      const store = mountStore()
      store.commitTour('appMode')

      expect(await store.startTour('appMode')).toBe(false)

      expect(
        store.activeTour,
        'the engine cannot know whether the holder has more to undo, so it waits to be told',
      ).toBe('appMode')
      expect(store.releaseTour('appMode')).toBe(true)
      expect(store.activeTour).toBeNull()
    })
  })

  describe('the ending it hands on', () => {
    it('has none to report before a tour has ended', async () => {
      const store = mountStore()
      store.replayTour('appMode')
      await nextTick()

      expect(
        store.lastEnding,
        'a running tour has not ended, so nothing may act on how it did',
      ).toBeNull()
    })

    it('records a deliberate dismissal as the user’s own', async () => {
      const store = mountStore()
      store.replayTour('appMode')
      await nextTick()

      store.skip()

      expect(store.lastEnding).toEqual({
        tour: 'appMode',
        outcome: 'skipped',
        skipReason: 'user',
      })
    })

    it('records a tour torn down by a target that never mounted', async () => {
      const store = mountStore()
      store.replayTour('appMode')
      await vi.advanceTimersByTimeAsync(0)
      store.next()
      // The deferred target (inputs list) is never registered; exhaust the wait.
      await vi.advanceTimersByTimeAsync(8000)

      expect(
        store.lastEnding,
        'whatever follows the tour has to tell this apart from a finished one',
      ).toEqual({
        tour: 'appMode',
        outcome: 'skipped',
        skipReason: 'target_timeout',
      })
    })

    it('records a tour that lost the context its steps point at', async () => {
      useSettingStore().settingValues[TOUR_SEEN_SETTING] = ['appMode']
      const store = mountStore()
      enterApp('app', false)
      await nextTick()
      store.replayTour('appMode')
      await nextTick()

      enterApp('graph', false)
      await nextTick()

      expect(store.lastEnding).toEqual({
        tour: 'appMode',
        outcome: 'skipped',
        skipReason: 'trigger_lost',
      })
    })

    it('records a walked-to-the-end tour with no skip reason', async () => {
      registerAppModeTargets()
      const store = mountStore()
      store.replayTour('appMode')
      await nextTick()

      // Capped so a stuck tour fails instead of hanging.
      for (let i = 0; i < 12 && !seenTours().includes('appMode'); i++) {
        store.next()
        await nextTick()
      }

      expect(store.lastEnding).toEqual({
        tour: 'appMode',
        outcome: 'completed',
      })
    })

    it('drops the last ending as soon as a new run is requested', async () => {
      const store = mountStore()
      store.replayTour('appMode')
      await nextTick()
      store.skip()
      expect(store.lastEnding).not.toBeNull()

      store.replayTour('appMode')
      await nextTick()

      expect(
        store.lastEnding,
        'a run still going has no ending, and the last one does not speak for it',
      ).toBeNull()
    })
  })

  it('holds the card on its step while a deferred target is awaited', async () => {
    const store = mountStore()
    store.replayTour('appMode')
    await vi.advanceTimersByTimeAsync(0)
    expect(store.step?.name).toBe('landing')

    store.next()
    await vi.advanceTimersByTimeAsync(0)

    expect(store.waitingForTarget).toBe(true)
    expect(
      store.step?.name,
      'blanking the card while a target is awaited reads as the tour dying',
    ).toBe('landing')
  })

  it('skips without the seen-flag and toasts when a deferred target never appears', async () => {
    const store = mountStore()
    store.replayTour('appMode')
    await vi.advanceTimersByTimeAsync(0)
    store.next()
    expect(store.waitingForTarget).toBe(true)
    // The deferred target (inputs list) is never registered; exhaust the wait.
    await vi.advanceTimersByTimeAsync(8000)
    expect(seenTours()).not.toContain('appMode')

    // The skipped event reports the timed-out step, not the prior landing,
    // and attributes the skip to the timeout rather than the user.
    const skipped = trackOnboardingTour.mock.calls.find(
      ([stage]) => stage === 'skipped',
    )
    expect(skipped?.[1]).toMatchObject({
      step_number: 1,
      coach_id: 'inputs-list',
      skip_reason: 'target_timeout',
    })

    expect(useToast().toasts).toContainEqual(
      expect.objectContaining({
        kind: 'error',
        description: 'Something went wrong showing this tour',
      }),
    )
  })

  it('advances once a deferred target mounts during the wait', async () => {
    const store = mountStore()
    store.replayTour('appMode')
    await nextTick()
    store.next()
    expect(store.waitingForTarget).toBe(true)

    mountTarget('inputs-list')
    await nextTick()

    expect(store.waitingForTarget).toBe(false)
    expect(shownCoachId(store.step)).toBe('inputs-list')
  })

  it('keeps the original deadline when advance is requested again mid-wait', async () => {
    const store = mountStore()
    store.replayTour('appMode')
    await vi.advanceTimersByTimeAsync(0)
    store.next()
    expect(store.waitingForTarget).toBe(true)

    await vi.advanceTimersByTimeAsync(5000)
    store.next()
    await vi.advanceTimersByTimeAsync(3000)

    expect(useToast().toasts).toHaveLength(1)
  })

  it('does not toast or double-report when the user skips during a deferred wait', async () => {
    const store = mountStore()
    store.replayTour('appMode')
    await vi.advanceTimersByTimeAsync(0)
    store.next()
    expect(store.waitingForTarget).toBe(true)

    store.skip()
    await vi.advanceTimersByTimeAsync(8000)

    const skipped = trackOnboardingTour.mock.calls.filter(
      ([stage]) => stage === 'skipped',
    )
    expect(skipped).toHaveLength(1)
    expect(skipped[0]?.[1]).toMatchObject({ skip_reason: 'user' })
    expect(useToast().toasts).toHaveLength(0)
  })

  it('ends an active tour without the seen-flag when its trigger stops holding', async () => {
    registerAppModeTargets()
    const store = mountStore()
    enterApp('app', true)
    await nextTick()
    expect(startedCount()).toBe(1)

    enterApp('graph', true)
    await nextTick()

    expect(store.step).toBeNull()
    expect(seenTours()).not.toContain('appMode')
    const skipped = trackOnboardingTour.mock.calls.find(
      ([stage]) => stage === 'skipped',
    )
    expect(skipped?.[1]).toMatchObject({ skip_reason: 'trigger_lost' })

    enterApp('app', true)
    await nextTick()
    expect(startedCount()).toBe(2)
  })

  it('aborts a pending deferred wait without a toast when the trigger stops holding', async () => {
    const store = mountStore()
    enterApp('app', true)
    await vi.advanceTimersByTimeAsync(0)
    store.next()
    expect(store.waitingForTarget).toBe(true)

    enterApp('graph', true)
    await vi.advanceTimersByTimeAsync(8000)

    expect(useToast().toasts).toHaveLength(0)
    const skipReasons = trackOnboardingTour.mock.calls
      .filter(([stage]) => stage === 'skipped')
      .map(([, meta]) => meta.skip_reason)
    expect(skipReasons).toEqual(['trigger_lost'])
  })

  it('ignores a second concurrent request while the first tour is resolving', async () => {
    const store = mountStore()
    store.replayTour('appMode')
    store.replayTour('appMode')
    await nextTick()
    expect(startedCount()).toBe(1)
  })

  it('advances through every step to completion and marks the tour seen', async () => {
    registerAppModeTargets()
    const store = mountStore()
    store.replayTour('appMode')
    await nextTick()

    // Capped so a stuck tour fails instead of hanging.
    for (let i = 0; i < 12 && !seenTours().includes('appMode'); i++) {
      store.next()
      await nextTick()
    }

    expect(seenTours()).toContain('appMode')
    const completed = trackOnboardingTour.mock.calls.find(
      ([stage]) => stage === 'completed',
    )
    expect(completed).toBeTruthy()
    expect(completed?.[1]).not.toHaveProperty('skip_reason')
  })

  it('opens the assets sidebar tab and resolves its deferred panel on the assets step', async () => {
    registerAppModeTargets(
      APP_MODE_TARGETS.filter((id) => id !== 'assets-panel'),
    )
    const store = mountStore()
    store.replayTour('appMode')
    await nextTick()

    expect(store.countedStepsTotal).toBe(4)
    // Advance landing -> inputs -> run -> outputs, then onto the assets step.
    for (let i = 0; i < 4; i++) {
      store.next()
      await nextTick()
    }
    // The assets step defers on its panel; the tab auto-opens while it waits.
    expect(store.waitingForTarget).toBe(true)
    expect(useSidebarTabStore().activeSidebarTabId).toBe('assets')

    mountTarget('assets-panel')
    await nextTick()

    expect(store.waitingForTarget).toBe(false)
    expect(shownCoachId(store.step)).toBe('assets-panel')
  })

  it('leaves an already-open assets tab open when reaching the assets step', async () => {
    registerAppModeTargets()
    const store = mountStore()
    const sidebar = useSidebarTabStore()
    sidebar.toggleSidebarTab('assets')
    expect(sidebar.activeSidebarTabId).toBe('assets')

    store.replayTour('appMode')
    await nextTick()
    for (let i = 0; i < 4; i++) {
      store.next()
      await nextTick()
    }

    expect(shownCoachId(store.step)).toBe('assets-panel')
    expect(sidebar.activeSidebarTabId).toBe('assets')
  })

  it('steps back to the previous step', async () => {
    registerAppModeTargets()
    const store = mountStore()
    store.replayTour('appMode')
    await nextTick()

    store.next()
    await nextTick()
    store.next()
    await nextTick()
    expect(shownCoachId(store.step)).toBe('app-run-button')
    expect(store.canGoBack).toBe(true)

    store.back()
    await nextTick()
    expect(shownCoachId(store.step)).toBe('inputs-list')
  })

  it('offers no way back off the first step', async () => {
    registerAppModeTargets()
    const store = mountStore()
    store.replayTour('appMode')
    await nextTick()

    expect(
      store.canGoBack,
      'there is no step before this one, so Back would show step -1',
    ).toBe(false)
  })

  it('reports step index 0 while no tour is active', () => {
    const store = mountStore()
    expect(store.countedStepIdx).toBe(0)
  })

  it('labels the buttons from the step, falling back to Next then Done', async () => {
    registerAppModeTargets()
    const store = mountStore()
    store.replayTour('appMode')
    await nextTick()

    // The landing's `primary` entry overrides only the primary label.
    expect(store.step?.kind).toBe('landing')
    expect(store.primaryLabel).toBe('Start tutorial')
    expect(store.skipLabel).toBe('Skip')

    expect(store.countedStepsTotal).toBe(4)

    store.next()
    await nextTick()
    expect(store.primaryLabel).toBe('Next')
    expect(store.skipLabel).toBe('Skip')

    for (let i = 0; i < 3; i++) {
      store.next()
      await nextTick()
    }
    expect(store.isLast).toBe(true)
    expect(store.primaryLabel).toBe('Done')
  })

  it('reports the user-visible step numbering, omitting it for the landing', async () => {
    registerAppModeTargets()
    const store = mountStore()
    store.replayTour('appMode')
    await nextTick()

    // The landing isn't numbered, so the four spotlight steps carry the count.
    const started = trackOnboardingTour.mock.calls.find(
      ([stage]) => stage === 'started',
    )
    expect(started?.[1]).toEqual({ tour: 'appMode', step_count: 4 })

    const landingShown = trackOnboardingTour.mock.calls.find(
      ([stage]) => stage === 'step_shown',
    )
    expect(landingShown?.[1]).toEqual({ tour: 'appMode', step_count: 4 })

    store.next()
    await nextTick()
    const shown = trackOnboardingTour.mock.calls
      .filter(([stage]) => stage === 'step_shown')
      .at(-1)
    expect(shown?.[1]).toEqual({
      tour: 'appMode',
      step_count: 4,
      step_number: 1,
      coach_id: 'inputs-list',
    })
  })

  it('advancing off the landing does not mark the tour skipped', async () => {
    registerAppModeTargets()
    const store = mountStore()
    store.replayTour('appMode')
    await nextTick()
    expect(store.step?.kind).toBe('landing')

    store.next()
    await nextTick()

    expect(store.step?.kind).not.toBe('landing')
    const skipped = trackOnboardingTour.mock.calls.some(
      ([stage]) => stage === 'skipped',
    )
    expect(skipped).toBe(false)
  })

  it('ends the tour when the step it is pointing at leaves the page', async () => {
    const targets = registerAppModeTargets()
    const store = mountStore()
    store.replayTour('appMode')
    await nextTick()
    store.next()
    await nextTick()
    expect(shownCoachId(store.step)).toBe('inputs-list')

    const el = targets.get('inputs-list')
    assert.exists(el, 'no inputs target')
    unregisterCoachmark('inputs-list', el)
    await nextTick()

    expect(
      store.step,
      'a tour must not keep describing something that has gone',
    ).toBeNull()
    expect(
      seenTours(),
      'the user never got this tour, so it must be offered again',
    ).not.toContain('appMode')
  })

  it('ends quietly when losing the context also loses the target', async () => {
    const targets = registerAppModeTargets()
    const store = mountStore()
    enterApp('app', true)
    await nextTick()
    store.next()
    await nextTick()
    expect(shownCoachId(store.step)).toBe('inputs-list')

    const el = targets.get('inputs-list')
    assert.exists(el, 'no inputs target')
    enterApp('graph', false)
    unregisterCoachmark('inputs-list', el)
    await nextTick()

    expect(store.activeTour).toBeNull()
    expect(
      useToast().toasts,
      'leaving app mode is an ordinary thing to do, so it must not read as an error',
    ).toEqual([])
    const skipped = trackOnboardingTour.mock.calls.findLast(
      ([stage]) => stage === 'skipped',
    )
    expect(skipped?.[1]).toMatchObject({ skip_reason: 'trigger_lost' })
  })

  describe('a step whose onEnter is still running', () => {
    function suspendOnEnter(stepName: string) {
      const steps = tourDefinition('appMode')
      if (!Array.isArray(steps)) throw new Error('appMode tour is not a list')
      const target = steps.find((s) => s.name === stepName)
      if (!target) throw new Error(`no ${stepName} step to suspend`)

      const original = target.onEnter
      restoreOnEnter.push(() => {
        target.onEnter = original
      })

      const attempts: { settle: () => void; fail: (error: Error) => void }[] =
        []
      let settle = () => {}
      const entered = new Promise<AbortSignal>((resolveEntered) => {
        target.onEnter = (signal: AbortSignal) =>
          new Promise<void>((done, reject) => {
            settle = done
            attempts.push({ settle: done, fail: reject })
            resolveEntered(signal)
          })
      })
      return { entered, attempts, settle: () => settle() }
    }

    it('moves the card to the next step as soon as it starts entering', async () => {
      registerAppModeTargets()
      const { entered, settle } = suspendOnEnter('inputs')
      const store = mountStore()
      store.replayTour('appMode')
      await nextTick()
      expect(store.step?.name).toBe('landing')

      store.next()
      await entered

      expect(
        store.step?.name,
        'a card that waits out the camera flight jumps at the end of it',
      ).toBe('inputs')

      settle()
      await nextTick()

      expect(store.step?.name).toBe('inputs')
    })

    it('advances again from the step it is entering, not the one it left', async () => {
      registerAppModeTargets()
      const { entered, settle } = suspendOnEnter('inputs')
      const store = mountStore()
      store.replayTour('appMode')
      await nextTick()

      store.next()
      await entered
      store.next()
      settle()
      await nextTick()

      expect(
        store.step?.name,
        'a second Next during the camera flight must not be swallowed',
      ).toBe('run')
    })

    it('shows no step until the first one has entered', async () => {
      registerAppModeTargets()
      const { entered, settle } = suspendOnEnter('landing')
      const store = mountStore()
      store.replayTour('appMode')
      await entered

      expect(
        store.step,
        'a card placed before its step has framed itself reads as a glitch',
      ).toBeNull()

      settle()
      await nextTick()

      expect(store.step?.name).toBe('landing')
    })

    it('ends the tour when onEnter throws, rather than showing the step', async () => {
      registerAppModeTargets()
      const steps = tourDefinition('appMode')
      assert(Array.isArray(steps), 'appMode tour is not a list')
      const target = steps.find((s) => s.name === 'inputs')
      assert.exists(target, 'no inputs step')
      const original = target.onEnter
      restoreOnEnter.push(() => {
        target.onEnter = original
      })
      target.onEnter = () => Promise.reject(new Error('framing blew up'))

      const store = mountStore()
      store.replayTour('appMode')
      await nextTick()
      store.next()
      await nextTick()
      await nextTick()

      expect(
        shownCount('inputs-list'),
        'a step whose setup failed was never presented',
      ).toBe(0)
      expect(store.step).toBeNull()
      expect(
        seenTours(),
        'a tour cut short by a failure must be offered again',
      ).not.toContain('appMode')
      expect(useToast().toasts).toHaveLength(1)
    })

    it('reports no step_shown until onEnter settles', async () => {
      registerAppModeTargets()
      const { entered, settle } = suspendOnEnter('inputs')
      const store = mountStore()
      store.replayTour('appMode')
      await nextTick()
      store.next()
      await entered

      expect(
        shownCount('inputs-list'),
        'a step still framing itself has not been shown to anyone',
      ).toBe(0)

      settle()
      await nextTick()

      expect(shownCount('inputs-list')).toBe(1)
    })

    it('aborts the signal of the step it was superseded on', async () => {
      registerAppModeTargets()
      const { entered, settle } = suspendOnEnter('inputs')
      const store = mountStore()
      store.replayTour('appMode')
      await nextTick()
      store.next()
      const signal = await entered
      expect(signal.aborted).toBe(false)

      store.next()
      await nextTick()

      expect(
        signal.aborted,
        'a superseded step keeps working on a card the user has already left',
      ).toBe(true)
      settle()
      await nextTick()
    })

    it('ignores a rejection from an attempt the same run superseded', async () => {
      registerAppModeTargets()
      const { entered, attempts } = suspendOnEnter('inputs')
      const store = mountStore()
      store.replayTour('appMode')
      await nextTick()
      store.next()
      await entered

      store.next()
      await nextTick()
      const superseded = attempts[0]
      superseded.fail(new Error('the superseded attempt blew up'))
      await nextTick()
      await nextTick()

      expect(
        store.step,
        'a superseded attempt must not end the tour that replaced it',
      ).not.toBeNull()
      expect(useToast().toasts).toHaveLength(0)
      attempts.forEach((attempt) => attempt.settle())
      await nextTick()
    })

    it('keeps the tour on its step when Back lands during a deferred wait', async () => {
      registerAppModeTargets(['inputs-list', 'app-run-button'])
      const store = mountStore()
      store.replayTour('appMode')
      await nextTick()
      store.next()
      await nextTick()
      store.next()
      await nextTick()
      expect(store.step?.name).toBe('run')

      store.next()
      await nextTick()
      expect(store.waitingForTarget).toBe(true)
      expect(store.canGoBack).toBe(true)

      store.back()
      await nextTick()
      await nextTick()

      expect(
        store.step,
        'Back is a plain navigation, not a reason to end the tour',
      ).not.toBeNull()
      expect(useToast().toasts).toHaveLength(0)
      expect(
        trackOnboardingTour.mock.calls.filter(([stage]) => stage === 'skipped'),
      ).toHaveLength(0)
    })
  })

  describe('project queue permissions', () => {
    it('skips the appMode run step for a viewer so the tour completes without an error toast and is marked seen', async () => {
      try {
        vi.spyOn(projectsApi, 'list').mockResolvedValueOnce(
          listProjectsByRole.viewer,
        )
        const projectsStore = useProjectsStore()
        await projectsStore.load()
        projectsStore.select('proj-studio')

        registerAppModeTargets(['inputs-list', 'outputs', 'assets-panel'])
        const store = mountStore()
        expect(await store.startTour('appMode')).toBe(true)
        await nextTick()

        const visited: string[] = []
        while (store.step) {
          visited.push(store.step.name)
          store.next()
          await nextTick()
        }

        expect(visited).toEqual(['landing', 'inputs', 'outputs', 'assets'])
        expect(useToast().toasts).toHaveLength(0)
        expect(store.lastEnding).toEqual({
          tour: 'appMode',
          outcome: 'completed',
        })
        expect(seenTours()).toContain('appMode')
      } finally {
        setSelectedProjectId(undefined)
      }
    })

    it('does not start the firstRun tour for a viewer, emits not_started, and leaves it unseen', async () => {
      const previousFirstRun = tourDefinition('firstRun')
      try {
        vi.spyOn(projectsApi, 'list').mockResolvedValueOnce(
          listProjectsByRole.viewer,
        )
        const projectsStore = useProjectsStore()
        await projectsStore.load()
        projectsStore.select('proj-studio')

        mountTarget(FIRST_RUN_COACH_IDS.prompt)
        mountTarget(FIRST_RUN_COACH_IDS.sink)
        registerTour('firstRun', [
          {
            kind: 'spotlight',
            name: 'prompt.t2i',
            coachId: FIRST_RUN_COACH_IDS.prompt,
            placement: 'auto',
            deferTarget: true,
          },
          {
            kind: 'spotlight',
            name: 'run',
            coachId: FIRST_RUN_COACH_IDS.runButton,
            placement: 'bottom',
            deferTarget: true,
            selfAdvancing: true,
          },
          {
            kind: 'spotlight',
            name: 'result.image',
            coachId: FIRST_RUN_COACH_IDS.sink,
            placement: 'auto',
            deferTarget: true,
          },
        ])

        const store = mountStore()
        expect(await store.startTour('firstRun')).toBe(false)
        await nextTick()

        expect(store.step).toBeNull()
        expect(store.lastEnding).toBeNull()
        expect(useToast().toasts).toHaveLength(0)
        expect(seenTours()).not.toContain('firstRun')
        expect(
          trackOnboardingTour.mock.calls.filter(
            ([stage, meta]) =>
              stage === 'not_started' && meta.tour === 'firstRun',
          ),
        ).toHaveLength(1)
        expect(
          trackOnboardingTour.mock.calls.filter(
            ([stage, meta]) =>
              stage === 'completed' && meta.tour === 'firstRun',
          ),
        ).toHaveLength(0)
      } finally {
        if (previousFirstRun) registerTour('firstRun', previousFirstRun)
        setSelectedProjectId(undefined)
      }
    })

    it('advances past a deferred Run step in waiting when queue permission flips to denied without abandoning or toasting', async () => {
      try {
        registerAppModeTargets(['inputs-list', 'outputs', 'assets-panel'])
        const store = mountStore()
        expect(await store.startTour('appMode')).toBe(true)
        await nextTick()
        store.next()
        await nextTick()
        expect(store.step?.name).toBe('inputs')

        store.next()
        await nextTick()
        expect(store.waitingForTarget).toBe(true)

        vi.spyOn(projectsApi, 'list').mockResolvedValueOnce(
          listProjectsByRole.viewer,
        )
        const projectsStore = useProjectsStore()
        await projectsStore.load()
        projectsStore.select('proj-studio')
        await nextTick()
        await nextTick()

        expect(store.waitingForTarget).toBe(false)
        expect(store.step?.name).toBe('outputs')
        expect(store.countedStepsTotal).toBe(3)
        expect(useToast().toasts).toHaveLength(0)

        store.next()
        await nextTick()
        expect(store.step?.name).toBe('assets')
        store.next()
        await nextTick()
        expect(store.lastEnding).toEqual({
          tour: 'appMode',
          outcome: 'completed',
        })
        expect(seenTours()).toContain('appMode')
      } finally {
        setSelectedProjectId(undefined)
      }
    })

    it('prunes inapplicable Run steps mid-tour so counters update and Back skips backwards', async () => {
      try {
        registerAppModeTargets()
        const store = mountStore()
        expect(await store.startTour('appMode')).toBe(true)
        await nextTick()
        store.next()
        await nextTick()
        store.next()
        await nextTick()
        store.next()
        await nextTick()
        expect(store.step?.name).toBe('outputs')
        expect(store.countedStepsTotal).toBe(4)
        expect(store.countedStepIdx).toBe(2)

        vi.spyOn(projectsApi, 'list').mockResolvedValueOnce(
          listProjectsByRole.viewer,
        )
        const projectsStore = useProjectsStore()
        await projectsStore.load()
        projectsStore.select('proj-studio')
        await nextTick()

        expect(store.step?.name).toBe('outputs')
        expect(store.countedStepsTotal).toBe(3)
        expect(store.countedStepIdx).toBe(1)
        expect(store.canGoBack).toBe(true)
        expect(store.isLast).toBe(false)

        store.back()
        await nextTick()
        expect(store.step?.name).toBe('inputs')
      } finally {
        setSelectedProjectId(undefined)
      }
    })

    it('resolves the remapped index when queue permission is lost while waiting on outputs', async () => {
      try {
        registerAppModeTargets([
          'inputs-list',
          'app-run-button',
          'assets-panel',
        ])
        const store = mountStore()
        expect(await store.startTour('appMode')).toBe(true)
        await nextTick()
        store.next()
        await nextTick()
        store.next()
        await nextTick()
        expect(store.step?.name).toBe('run')

        store.next()
        await nextTick()
        expect(store.waitingForTarget).toBe(true)

        vi.spyOn(projectsApi, 'list').mockResolvedValueOnce(
          listProjectsByRole.viewer,
        )
        const projectsStore = useProjectsStore()
        await projectsStore.load()
        projectsStore.select('proj-studio')
        await nextTick()

        mountTarget('outputs')
        await nextTick()
        await nextTick()

        expect(store.waitingForTarget).toBe(false)
        expect(store.step?.name).toBe('outputs')
        expect(store.countedStepsTotal).toBe(3)
        expect(store.countedStepIdx).toBe(1)

        store.next()
        await nextTick()
        expect(store.step?.name).toBe('assets')
      } finally {
        setSelectedProjectId(undefined)
      }
    })

    it('remaps fromIdx and lands on assets without throwing when queue permission is lost while waiting on assets', async () => {
      try {
        registerAppModeTargets(['inputs-list', 'app-run-button', 'outputs'])
        const store = mountStore()
        expect(await store.startTour('appMode')).toBe(true)
        await nextTick()
        store.next()
        await nextTick()
        store.next()
        await nextTick()
        store.next()
        await nextTick()
        expect(store.step?.name).toBe('outputs')

        store.next()
        await nextTick()
        expect(store.waitingForTarget).toBe(true)
        expect(store.step?.name).toBe('outputs')

        vi.spyOn(projectsApi, 'list').mockResolvedValueOnce(
          listProjectsByRole.viewer,
        )
        const projectsStore = useProjectsStore()
        await projectsStore.load()
        projectsStore.select('proj-studio')
        await nextTick()

        expect(store.waitingForTarget).toBe(true)
        expect(store.step?.name).toBe('outputs')

        mountTarget('assets-panel')
        await nextTick()
        await nextTick()

        expect(store.waitingForTarget).toBe(false)
        expect(store.step?.name).toBe('assets')
        expect(store.isLast).toBe(true)

        store.next()
        await nextTick()
        expect(store.lastEnding).toEqual({
          tour: 'appMode',
          outcome: 'completed',
        })
        expect(seenTours()).toContain('appMode')
      } finally {
        setSelectedProjectId(undefined)
      }
    })

    it('keeps firstRun running when queue permission is lost after already passing the Run step', async () => {
      const previousFirstRun = tourDefinition('firstRun')
      try {
        mountTarget(FIRST_RUN_COACH_IDS.prompt)
        mountTarget(FIRST_RUN_COACH_IDS.runButton)
        mountTarget(FIRST_RUN_COACH_IDS.sink)
        registerTour('firstRun', [
          {
            kind: 'spotlight',
            name: 'prompt.t2i',
            coachId: FIRST_RUN_COACH_IDS.prompt,
            placement: 'auto',
            deferTarget: true,
          },
          {
            kind: 'spotlight',
            name: 'run',
            coachId: FIRST_RUN_COACH_IDS.runButton,
            placement: 'bottom',
            deferTarget: true,
            selfAdvancing: true,
          },
          {
            kind: 'spotlight',
            name: 'result.generating',
            coachId: FIRST_RUN_COACH_IDS.sink,
            placement: 'auto',
            deferTarget: true,
          },
        ])

        const store = mountStore()
        expect(await store.startTour('firstRun')).toBe(true)
        await nextTick()
        store.next()
        await nextTick()
        store.next()
        await nextTick()
        expect(store.step?.name).toBe('result.generating')
        expect(store.countedStepsTotal).toBe(3)

        vi.spyOn(projectsApi, 'list').mockResolvedValueOnce(
          listProjectsByRole.viewer,
        )
        const projectsStore = useProjectsStore()
        await projectsStore.load()
        projectsStore.select('proj-studio')
        await nextTick()

        expect(store.step?.name).toBe('result.generating')
        expect(store.countedStepsTotal).toBe(2)
        expect(store.countedStepIdx).toBe(1)
        expect(store.lastEnding).toBeNull()
      } finally {
        if (previousFirstRun) registerTour('firstRun', previousFirstRun)
        setSelectedProjectId(undefined)
      }
    })

    it('falls back forward instead of staying stuck in waiting when moving backwards hits a removed first step', async () => {
      const previousAppMode = tourDefinition('appMode')
      try {
        const runEl = mountTarget('app-run-button')
        mountTarget('outputs')
        registerTour('appMode', [
          {
            kind: 'spotlight',
            name: 'run',
            coachId: 'app-run-button',
            placement: 'auto',
            deferTarget: true,
          },
          {
            kind: 'spotlight',
            name: 'outputs',
            coachId: 'outputs',
            placement: 'auto',
            deferTarget: true,
          },
        ])

        const store = mountStore()
        expect(await store.startTour('appMode')).toBe(true)
        await nextTick()
        store.next()
        await nextTick()
        expect(store.step?.name).toBe('outputs')

        unregisterCoachmark('app-run-button', runEl)
        store.back()
        await nextTick()
        expect(store.waitingForTarget).toBe(true)

        vi.spyOn(projectsApi, 'list').mockResolvedValueOnce(
          listProjectsByRole.viewer,
        )
        const projectsStore = useProjectsStore()
        await projectsStore.load()
        projectsStore.select('proj-studio')
        await nextTick()
        await nextTick()

        expect(store.waitingForTarget).toBe(false)
        expect(store.step?.name).toBe('outputs')
      } finally {
        if (previousAppMode) registerTour('appMode', previousAppMode)
        setSelectedProjectId(undefined)
      }
    })

    it('remaps a removed fromIdx to the preceding step on a backward move', async () => {
      try {
        const inputsEl = mountTarget('inputs-list')
        mountTarget('app-run-button')
        mountTarget('outputs')
        mountTarget('assets-panel')

        const store = mountStore()
        expect(await store.startTour('appMode')).toBe(true)
        await nextTick()
        store.next()
        await nextTick()
        store.next()
        await nextTick()
        expect(store.step?.name).toBe('run')

        unregisterCoachmark('inputs-list', inputsEl)
        store.back()
        await nextTick()
        expect(store.waitingForTarget).toBe(true)

        vi.spyOn(projectsApi, 'list').mockResolvedValueOnce(
          listProjectsByRole.viewer,
        )
        const projectsStore = useProjectsStore()
        await projectsStore.load()
        projectsStore.select('proj-studio')
        await nextTick()

        expect(store.waitingForTarget).toBe(true)
        expect(store.step?.name).toBe('inputs')
      } finally {
        setSelectedProjectId(undefined)
      }
    })

    it('keeps the run step for a member who can queue', async () => {
      try {
        vi.spyOn(projectsApi, 'list').mockResolvedValueOnce(
          listProjectsByRole.editor,
        )
        const projectsStore = useProjectsStore()
        await projectsStore.load()
        projectsStore.select('proj-studio')

        registerAppModeTargets()
        const store = mountStore()
        expect(await store.startTour('appMode')).toBe(true)
        await nextTick()

        const visited: string[] = []
        while (store.step) {
          visited.push(store.step.name)
          store.next()
          await nextTick()
        }

        expect(visited).toEqual([
          'landing',
          'inputs',
          'run',
          'outputs',
          'assets',
        ])
        expect(useToast().toasts).toHaveLength(0)
        expect(seenTours()).toContain('appMode')
      } finally {
        setSelectedProjectId(undefined)
      }
    })
  })
})
