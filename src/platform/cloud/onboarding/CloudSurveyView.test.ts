import { useTelemetry } from '@comfyorg/telemetry'
import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { createI18n } from 'vue-i18n'
import {
  createMemoryHistory,
  createRouter,
  NavigationFailureType,
} from 'vue-router'

import { useToast } from '@/components/ui/toast/toastStore'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { firebaseIdentity } from '@/platform/auth/firebaseIdentity'
import { useAuthStore } from '@/platform/auth/stores/authStore'

import CloudSurveyView from './CloudSurveyView.vue'

const mocks = vi.hoisted(() => ({
  getSurveyCompletedStatus: vi.fn(),
  isSurveyReplayRequested: vi.fn(),
  reportError: vi.fn(),
  restoreSurveyReplayRequest: vi.fn(),
  submitSurvey: vi.fn(),
  trackSurvey: vi.fn(),
}))

vi.mock(import('@/platform/cloud/onboarding/auth'), () => ({
  getSurveyCompletedStatus: mocks.getSurveyCompletedStatus,
  submitSurvey: mocks.submitSurvey,
}))

vi.mock(import('@/platform/onboarding/onboardingReplay'), () => ({
  isSurveyReplayRequested: mocks.isSurveyReplayRequested,
  restoreSurveyReplayRequest: mocks.restoreSurveyReplayRequest,
}))

vi.mock(import('@/platform/auth/firebaseIdentity'), { spy: true })

vi.mock(import('@comfyorg/telemetry'))

vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: mocks.reportError,
}))

vi.mock(import('@/composables/useFeatureFlags'))

const SurveyFormStub = defineComponent({
  props: { isSubmitting: Boolean },
  emits: ['submit'],
  setup(props, { emit }) {
    return () =>
      h(
        'button',
        {
          disabled: props.isSubmitting,
          onClick: () => emit('submit', { role: 'artist' }),
        },
        'Submit survey',
      )
  },
})

const DoubleSubmitFormStub = defineComponent({
  emits: ['submit'],
  setup(_, { emit }) {
    return () =>
      h(
        'button',
        {
          onClick: () => {
            emit('submit', { role: 'artist' })
            emit('submit', { role: 'artist' })
          },
        },
        'Submit survey',
      )
  },
})

async function renderView(surveyForm: object = SurveyFormStub, path = '/') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'survey', component: { template: '<div />' } },
      {
        path: '/user-check',
        name: 'cloud-user-check',
        component: { template: '<div />' },
      },
      { path: '/other', name: 'other', component: { template: '<div />' } },
    ],
  })
  await router.push(path)
  await router.isReady()
  const result = render(CloudSurveyView, {
    global: {
      plugins: [
        createI18n({
          legacy: false,
          locale: 'en',
          messages: { en: enMessages },
        }),
        router,
      ],
      stubs: { DynamicSurveyForm: surveyForm },
    },
  })
  return { router, ...result }
}

describe('CloudSurveyView', () => {
  beforeEach(() => {
    vi.mocked(firebaseIdentity.onUserChanged).mockReturnValue(() => undefined)
    vi.mocked(firebaseIdentity.onTokenChanged).mockReturnValue(() => undefined)
    Object.assign(useAuthStore(), { userId: 'account-a' })
    mocks.getSurveyCompletedStatus.mockResolvedValue(false)
    mocks.isSurveyReplayRequested.mockReturnValue(false)
    mocks.submitSurvey.mockResolvedValue({ status: 'stored' })
    vi.mocked(useFeatureFlags).mockReturnValue(
      fromPartial({ flags: { onboardingSurveyEnabled: true } }),
    )
    vi.mocked(useTelemetry).mockReturnValue(
      fromPartial({ trackSurvey: mocks.trackSurvey }),
    )
  })

  it('tracks and advances after storing a first survey', async () => {
    const { router } = await renderView()
    await waitFor(() =>
      expect(mocks.getSurveyCompletedStatus).toHaveBeenCalledOnce(),
    )

    await userEvent.click(screen.getByRole('button', { name: 'Submit survey' }))

    expect(mocks.trackSurvey).toHaveBeenCalledWith('submitted', {
      role: 'artist',
    })
    expect(router.currentRoute.value.name).toBe('cloud-user-check')
  })

  it('carries the Open Cloud destination through the survey', async () => {
    const previousFullPath = encodeURIComponent(
      '/?workspace=target&workspace_open=1',
    )
    const { router } = await renderView(
      SurveyFormStub,
      `/?${new URLSearchParams({ previousFullPath })}`,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Submit survey' }))

    expect(router.currentRoute.value).toMatchObject({
      name: 'cloud-user-check',
      query: { previousFullPath },
    })
  })

  it('advances without conversion telemetry after a replayed survey', async () => {
    mocks.isSurveyReplayRequested.mockReturnValue(true)
    mocks.submitSurvey.mockResolvedValue({ status: 'preserved' })
    const { router } = await renderView()
    await waitFor(() =>
      expect(mocks.getSurveyCompletedStatus).toHaveBeenCalledOnce(),
    )

    await userEvent.click(screen.getByRole('button', { name: 'Submit survey' }))

    expect(mocks.trackSurvey).not.toHaveBeenCalled()
    expect(router.currentRoute.value.name).toBe('cloud-user-check')
  })

  it('stays usable and reports an unsuccessful submission', async () => {
    const error = new Error('write failed')
    mocks.submitSurvey.mockResolvedValue({ status: 'failed', cause: error })
    const { router } = await renderView()
    await waitFor(() =>
      expect(mocks.getSurveyCompletedStatus).toHaveBeenCalledOnce(),
    )

    await userEvent.click(screen.getByRole('button', { name: 'Submit survey' }))

    expect(router.currentRoute.value.name).toBe('survey')
    expect(mocks.reportError).toHaveBeenCalledWith(error, {
      surface: 'platform',
      errorType: 'error_submitting_onboarding_survey',
    })
    expect(useToast().error).toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Submit survey' })).toBeEnabled()
  })

  it('stays usable without reporting a cancelled submission', async () => {
    mocks.submitSurvey.mockResolvedValue({ status: 'cancelled' })
    const { router } = await renderView()
    await waitFor(() =>
      expect(mocks.getSurveyCompletedStatus).toHaveBeenCalledOnce(),
    )

    await userEvent.click(screen.getByRole('button', { name: 'Submit survey' }))

    expect(router.currentRoute.value.name).toBe('survey')
    expect(mocks.reportError).not.toHaveBeenCalled()
    expect(useToast().toasts).toEqual([])
    expect(screen.getByRole('button', { name: 'Submit survey' })).toBeEnabled()
  })

  it('reports a missing account instead of silently ignoring submission', async () => {
    Object.assign(useAuthStore(), { userId: undefined })
    await renderView()
    await waitFor(() =>
      expect(mocks.getSurveyCompletedStatus).toHaveBeenCalledOnce(),
    )

    await userEvent.click(screen.getByRole('button', { name: 'Submit survey' }))

    expect(mocks.submitSurvey).not.toHaveBeenCalled()
    expect(mocks.reportError).toHaveBeenCalledWith(expect.any(Error), {
      surface: 'platform',
      errorType: 'error_submitting_onboarding_survey',
    })
    expect(useToast().error).toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Submit survey' })).toBeEnabled()
  })

  it('restores a consumed replay when navigation fails', async () => {
    const error = new Error('navigation failed')
    mocks.isSurveyReplayRequested.mockReturnValue(true)
    mocks.submitSurvey.mockResolvedValue({ status: 'preserved' })
    const { router } = await renderView()
    vi.spyOn(router, 'push').mockRejectedValue(error)
    await waitFor(() =>
      expect(mocks.getSurveyCompletedStatus).toHaveBeenCalledOnce(),
    )

    await userEvent.click(screen.getByRole('button', { name: 'Submit survey' }))

    expect(mocks.restoreSurveyReplayRequest).toHaveBeenCalledWith('account-a')
    expect(mocks.reportError).toHaveBeenCalledWith(error, {
      surface: 'platform',
      errorType: 'error_navigating_from_onboarding_survey',
    })
    expect(useToast().error).toHaveBeenCalledWith(
      'Survey saved, but onboarding could not continue',
      expect.objectContaining({ description: 'Please try again.' }),
    )
    expect(screen.getByRole('button', { name: 'Submit survey' })).toBeEnabled()
  })

  it('restores a consumed replay when navigation is aborted', async () => {
    mocks.isSurveyReplayRequested.mockReturnValue(true)
    mocks.submitSurvey.mockResolvedValue({ status: 'preserved' })
    const { router } = await renderView()
    router.beforeEach(() => false)
    await waitFor(() =>
      expect(mocks.getSurveyCompletedStatus).toHaveBeenCalledOnce(),
    )

    await userEvent.click(screen.getByRole('button', { name: 'Submit survey' }))

    expect(router.currentRoute.value.name).toBe('survey')
    expect(mocks.restoreSurveyReplayRequest).toHaveBeenCalledWith('account-a')
    expect(mocks.reportError).toHaveBeenCalledWith(
      expect.objectContaining({ type: NavigationFailureType.aborted }),
      {
        surface: 'platform',
        errorType: 'error_navigating_from_onboarding_survey',
        tags: { navigation_failure: 'aborted' },
      },
    )
    expect(screen.getByRole('button', { name: 'Submit survey' })).toBeEnabled()
  })

  it('treats already being on user check as success', async () => {
    mocks.isSurveyReplayRequested.mockReturnValue(true)
    const { router } = await renderView()
    mocks.submitSurvey.mockImplementation(async () => {
      await router.push({ name: 'cloud-user-check' })
      return { status: 'stored' }
    })
    const push = vi.spyOn(router, 'push')
    await waitFor(() =>
      expect(mocks.getSurveyCompletedStatus).toHaveBeenCalledOnce(),
    )

    await userEvent.click(screen.getByRole('button', { name: 'Submit survey' }))

    await waitFor(() => expect(push).toHaveBeenCalledTimes(2))
    await expect(push.mock.results[1].value).resolves.toMatchObject({
      type: NavigationFailureType.duplicated,
    })
    expect(router.currentRoute.value.name).toBe('cloud-user-check')
    expect(mocks.reportError).not.toHaveBeenCalled()
    expect(mocks.restoreSurveyReplayRequest).not.toHaveBeenCalled()
    expect(useToast().toasts).toEqual([])
  })

  it('submits and advances once when submit fires twice before re-render', async () => {
    const { router } = await renderView(DoubleSubmitFormStub)
    await waitFor(() =>
      expect(mocks.getSurveyCompletedStatus).toHaveBeenCalledOnce(),
    )

    await userEvent.click(screen.getByRole('button', { name: 'Submit survey' }))

    await waitFor(() =>
      expect(router.currentRoute.value.name).toBe('cloud-user-check'),
    )
    expect(mocks.submitSurvey).toHaveBeenCalledOnce()
    expect(
      mocks.trackSurvey.mock.calls.filter(([event]) => event === 'submitted'),
    ).toHaveLength(1)
    expect(mocks.reportError).not.toHaveBeenCalled()
    expect(useToast().toasts).toEqual([])
  })

  it('does not report a navigation that a newer one superseded', async () => {
    mocks.isSurveyReplayRequested.mockReturnValue(true)
    mocks.submitSurvey.mockResolvedValue({ status: 'preserved' })
    const { router } = await renderView()
    let superseded = false
    router.beforeEach((to) => {
      if (to.name !== 'cloud-user-check' || superseded) return true
      superseded = true
      void router.push({ name: 'other' })
      return new Promise<boolean>((resolve) => setTimeout(() => resolve(true)))
    })
    await waitFor(() =>
      expect(mocks.getSurveyCompletedStatus).toHaveBeenCalledOnce(),
    )

    await userEvent.click(screen.getByRole('button', { name: 'Submit survey' }))

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Submit survey' }),
      ).toBeEnabled(),
    )
    expect(superseded).toBe(true)
    expect(router.currentRoute.value.name).toBe('other')
    expect(mocks.reportError).not.toHaveBeenCalled()
    expect(mocks.restoreSurveyReplayRequest).not.toHaveBeenCalled()
    expect(useToast().toasts).toEqual([])
  })

  it('does not restore a replay after the account changes', async () => {
    mocks.isSurveyReplayRequested.mockReturnValue(true)
    mocks.submitSurvey.mockImplementation(async () => {
      Object.assign(useAuthStore(), { userId: 'account-b' })
      return { status: 'preserved' }
    })
    const { router } = await renderView()
    vi.spyOn(router, 'push').mockRejectedValue(new Error('navigation failed'))
    await waitFor(() =>
      expect(mocks.getSurveyCompletedStatus).toHaveBeenCalledOnce(),
    )

    await userEvent.click(screen.getByRole('button', { name: 'Submit survey' }))

    expect(mocks.restoreSurveyReplayRequest).not.toHaveBeenCalled()
  })
})
