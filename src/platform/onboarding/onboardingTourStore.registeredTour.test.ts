import { useTelemetry } from '@comfyorg/telemetry'
import type {
  OnboardingTourStepStage,
  OnboardingTourStepMetadata,
} from '@comfyorg/telemetry/types'
import { assert, beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'

import { useAppMode } from '@/composables/useAppMode'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { ChangeTracker } from '@/scripts/changeTracker'
import { useAppModeStore } from '@/stores/appModeStore'

import { clearCoachmarks } from './coachmarkRegistry'
import { TOUR_SEEN_SETTING, registerTour } from './onboardingTours'
import type { SpotlightStep } from './onboardingTours'
import { useOnboardingTourStore } from './onboardingTourStore'

vi.mock(import('@comfyorg/telemetry'))

const dispatcher = useTelemetry()
assert.exists(dispatcher)
const trackOnboardingTour = vi.mocked<
  (stage: OnboardingTourStepStage, metadata: OnboardingTourStepMetadata) => void
>(dispatcher.trackOnboardingTour)

function step(
  name: string,
  overrides: Partial<SpotlightStep> = {},
): SpotlightStep {
  return { kind: 'spotlight', name, placement: 'center', ...overrides }
}

function stages(): string[] {
  return trackOnboardingTour.mock.calls.map(([stage]) => stage)
}

function mountStore() {
  return useOnboardingTourStore()
}

beforeEach(() => {
  useSettingStore().settingValues[TOUR_SEEN_SETTING] = []
  vi.mocked(useSettingStore().set).mockImplementation(
    (key: string, value: unknown) => {
      Object.assign(useSettingStore().settingValues, { [key]: value })
      return Promise.resolve({ status: 'saved' })
    },
  )
  Object.assign(useAppModeStore(), { hasOutputs: false })
})

describe('onboardingTourStore — runtime-resolved tours', () => {
  afterEach(() => {
    clearCoachmarks()
  })

  it('reports no start for an entry no one registered', async () => {
    vi.resetModules()
    const { useOnboardingTourStore: freshStore } =
      await import('./onboardingTourStore')
    const store = freshStore()

    await expect(store.startTour('firstRun')).resolves.toBe(false)
    expect(store.activeTour).toBeNull()
  })

  it('reports no start when the resolver produces no steps', async () => {
    registerTour('firstRun', () => Promise.resolve([]))
    const store = mountStore()

    await expect(store.startTour('firstRun')).resolves.toBe(false)
    expect(store.activeTour, 'an empty resolution must not open a tour').toBe(
      null,
    )
    expect(stages()).not.toContain('started')
    expect(
      stages(),
      'a pin set covering no real traffic has to be tellable apart from nobody qualifying',
    ).toContain('not_started')
  })

  it('tells a repeat user apart from a coverage failure', async () => {
    useSettingStore().settingValues[TOUR_SEEN_SETTING] = ['firstRun']
    registerTour('firstRun', () => Promise.resolve([]))
    const store = mountStore()

    await expect(store.startTour('firstRun')).resolves.toBe(false)
    expect(
      trackOnboardingTour,
      'counted as a plain no-start, a repeat user reads as a tour that failed to open',
    ).toHaveBeenCalledWith(
      'not_started',
      expect.objectContaining({ not_started_reason: 'already_seen' }),
    )
  })

  it('says nothing about a tour that did start', async () => {
    registerTour('firstRun', () => Promise.resolve([step('run')]))
    const store = mountStore()

    await expect(store.startTour('firstRun')).resolves.toBe(true)
    expect(stages()).not.toContain('not_started')
  })

  it('stays startable after a resolver rejects', async () => {
    registerTour('firstRun', () =>
      Promise.reject(new Error('unreadable graph')),
    )
    const store = mountStore()

    await expect(store.startTour('firstRun')).resolves.toBe(false)

    registerTour('firstRun', () => Promise.resolve([step('run')]))
    await expect(
      store.startTour('firstRun'),
      'one unreadable graph must not cost the user every tour after it',
    ).resolves.toBe(true)
  })

  it('tells a resolver that crashed apart from one with nothing to show', async () => {
    registerTour('firstRun', () =>
      Promise.reject(new Error('unreadable graph')),
    )
    const store = mountStore()

    await expect(store.startTour('firstRun')).resolves.toBe(false)

    expect(
      trackOnboardingTour,
      'sharing a reason with an empty pin set reports the tour crash rate as zero',
    ).toHaveBeenCalledWith(
      'not_started',
      expect.objectContaining({ not_started_reason: 'resolver_failed' }),
    )
  })

  it('counts a user once however often the trigger re-fires', async () => {
    useSettingStore().settingValues[TOUR_SEEN_SETTING] = ['firstRun']
    const store = mountStore()

    await store.startTour('firstRun')
    await store.startTour('firstRun')
    await store.startTour('firstRun')

    expect(
      trackOnboardingTour.mock.calls.filter(
        ([stage]) => stage === 'not_started',
      ),
      'the trigger re-fires on every mode change, so the funnel would count edges not users',
    ).toHaveLength(1)
  })

  it('runs the steps its resolver builds', async () => {
    registerTour('firstRun', () =>
      Promise.resolve([step('upload'), step('run')]),
    )
    const store = mountStore()

    await expect(store.startTour('firstRun')).resolves.toBe(true)
    expect(store.activeTour).toBe('firstRun')
    expect(store.countedStepsTotal).toBe(2)
    expect(store.step?.name).toBe('upload')
  })

  it('ends a running tour once the context it registered with goes', async () => {
    const holds = ref(true)
    registerTour('firstRun', () => Promise.resolve([step('run')]), holds)
    const store = mountStore()
    await store.startTour('firstRun')

    holds.value = false
    await nextTick()

    expect(
      store.activeTour,
      'a tour whose targets are no longer laid out points at nothing',
    ).toBeNull()
    expect(trackOnboardingTour).toHaveBeenCalledWith(
      'skipped',
      expect.objectContaining({ skip_reason: 'trigger_lost' }),
    )
    holds.value = true
    await expect(
      store.startTour('firstRun'),
      'the context went, not the user, so the tour is still owed',
    ).resolves.toBe(true)
  })

  it('refuses to start a tour whose context is already unmet', async () => {
    const holds = ref(false)
    registerTour('firstRun', () => Promise.resolve([step('run')]), holds)
    const store = mountStore()

    await expect(store.startTour('firstRun')).resolves.toBe(false)
    expect(store.activeTour).toBeNull()
    expect(stages()).not.toContain('started')
  })

  it('ends the tour as completed once its last step is advanced past', async () => {
    registerTour('firstRun', () => Promise.resolve([step('run')]))
    const store = mountStore()
    await store.startTour('firstRun')
    await nextTick()

    store.next()

    expect(stages()).toContain('completed')
    expect(stages()).not.toContain('skipped')
    expect(store.activeTour).toBeNull()
  })

  it('holds the step until its onEnter settles, so framing precedes the copy', async () => {
    let release = () => {}
    const entered = new Promise<void>((resolve) => {
      release = resolve
    })
    registerTour('firstRun', () =>
      Promise.resolve([step('upload', { onEnter: () => entered })]),
    )
    const store = mountStore()

    await store.startTour('firstRun')
    await nextTick()
    expect(stages()).not.toContain('step_shown')

    release()
    await entered
    await nextTick()
    expect(stages()).toContain('step_shown')
  })

  it('shows no step until the first one has framed itself', async () => {
    let release = () => {}
    const framed = new Promise<void>((resolve) => {
      release = resolve
    })
    registerTour('firstRun', () =>
      Promise.resolve([
        step('upload', { onEnter: () => framed }),
        step('prompt', { onEnter: () => framed }),
      ]),
    )
    const store = mountStore()

    await store.startTour('firstRun')
    await nextTick()
    expect(
      store.step,
      'a card placed against a view still flying reads as a glitch',
    ).toBeNull()

    release()
    await framed
    await nextTick()
    expect(store.step?.name).toBe('upload')

    store.next()
    await nextTick()
    expect(
      store.step?.name,
      'a card that blanks out on every step reads as a restart, not a next step',
    ).toBe('prompt')
  })

  it('offers no way back into a step that only its own action leaves', async () => {
    registerTour('firstRun', () =>
      Promise.resolve([
        step('prompt'),
        step('run', { selfAdvancing: true }),
        step('result'),
      ]),
    )
    const store = mountStore()
    await store.startTour('firstRun')
    await nextTick()

    store.next()
    await nextTick()
    expect(store.canGoBack, 'Run is reachable from the step before it').toBe(
      true,
    )

    store.next()
    await nextTick()
    expect(
      store.canGoBack,
      'Back into Run strands the user on a step whose only exit queues a second run',
    ).toBe(false)
  })

  it('postpones a tour something else blocked, so it is offered again', async () => {
    registerTour('firstRun', () => Promise.resolve([step('run')]))
    const store = mountStore()
    await store.startTour('firstRun')

    store.postpone()

    expect(
      trackOnboardingTour,
      'a postponement counted as a plain skip reads as a user who refused the tour',
    ).toHaveBeenCalledWith(
      'skipped',
      expect.objectContaining({ skip_reason: 'postponed' }),
    )
    expect(store.activeTour).toBeNull()
    await expect(
      store.startTour('firstRun'),
      'a user turned away at the paywall has still not had their tour',
    ).resolves.toBe(true)
  })

  it('aborts a step onEnter signal when the tour ends, so framing cannot outlive it', async () => {
    let signal: AbortSignal | undefined
    registerTour('firstRun', () =>
      Promise.resolve([
        step('upload', {
          onEnter: (s) => {
            signal = s
            return new Promise<void>(() => {})
          },
        }),
      ]),
    )
    const store = mountStore()
    await store.startTour('firstRun')
    await nextTick()

    store.skip()

    expect(signal?.aborted).toBe(true)
  })

  it('starts an automatic tour it had blocked once its own context is lost', async () => {
    const holds = ref(true)
    registerTour('firstRun', () => Promise.resolve([step('run')]), holds)
    const store = mountStore()
    await store.startTour('firstRun')
    useWorkflowStore().provideChangeTracker(ChangeTracker)
    const loadedWorkflow = await useWorkflowStore()
      .createTemporary('test.json')
      .load()
    assert.exists(loadedWorkflow)
    useWorkflowStore().activeWorkflow = loadedWorkflow
    useAppMode().setMode('app')
    Object.assign(useAppModeStore(), { hasOutputs: true })
    await nextTick()
    expect(store.activeTour).toBe('firstRun')

    holds.value = false
    await nextTick()

    expect(store.activeTour).toBe('appMode')
  })
})
