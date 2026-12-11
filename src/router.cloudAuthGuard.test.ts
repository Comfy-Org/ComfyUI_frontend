import { describe, expect, it, vi } from 'vitest'
import { computed } from 'vue'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { cloudSignIn } from '@/platform/auth/session/cloudIdentityBoot'
import { getSurveyCompletedStatus } from '@/platform/cloud/onboarding/auth'
import { createAppRouter } from '@/router'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { reportError } from '@comfyorg/telemetry/reportError'

vi.mock(import('@/platform/distribution/types'), () => ({
  DISTRIBUTION: 'cloud' as const,
  isCloud: true,
  isDesktop: false,
  isNightly: false
}))

vi.mock(import('@/platform/auth/session/cloudIdentityBoot'), () => ({
  cloudSignIn: vi.fn()
}))

vi.mock(import('@/platform/auth/composables/useCurrentUser'))
vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('@/platform/cloud/onboarding/auth'), () => ({
  getSurveyCompletedStatus: vi.fn()
}))

vi.mock(import('@comfyorg/telemetry'))

vi.mock(import('@comfyorg/telemetry/reportError'))

vi.mock(import('firebase/auth'))

const storageBlocked = () =>
  new DOMException('Access is denied for this document.', 'SecurityError')

function failSignInCheck(isLoggedIn: boolean): DOMException {
  const error = storageBlocked()
  vi.mocked(cloudSignIn).mockRejectedValue(error)
  vi.mocked(useCurrentUser).mockReturnValue({
    ...useCurrentUser(),
    isLoggedIn: computed(() => isLoggedIn)
  })
  useAuthStore().isInitialized = true
  return error
}

describe('cloud sign-in guard', () => {
  it.for(['/', '/cloud/login'])(
    'lands %s on sign-in when the sign-in check throws',
    async (path) => {
      const error = failSignInCheck(false)
      const router = await createAppRouter()

      await router.push(path)

      expect(router.currentRoute.value.name).toBe('cloud-login')
      expect(reportError).toHaveBeenCalledWith(
        error,
        expect.objectContaining({ errorType: 'cloud_sign_in_check_failed' })
      )
    }
  )

  it('lets a still signed-in user through when the sign-in check throws', async () => {
    failSignInCheck(true)
    const router = await createAppRouter()

    await router.push('/cloud/user-check')

    expect(router.currentRoute.value.name).toBe('cloud-user-check')
  })

  it.for([
    { routeName: 'cloud-survey', readSurveyStatus: async () => false },
    {
      routeName: 'cloud-user-check',
      readSurveyStatus: async () => {
        throw new Error('Survey status unavailable')
      }
    }
  ])(
    'keeps the Open Cloud destination when redirecting to $routeName',
    async ({ routeName, readSurveyStatus }) => {
      vi.mocked(cloudSignIn).mockResolvedValue('signed_in')
      useAuthStore().isInitialized = true
      Object.assign(useFeatureFlags().flags, { onboardingSurveyEnabled: true })
      vi.mocked(getSurveyCompletedStatus).mockImplementation(readSurveyStatus)
      const router = await createAppRouter()
      const destination = '/?workspace=workspace-a&workspace_open=1#graph'

      await router.push(destination)

      expect(router.currentRoute.value.name).toBe(routeName)
      expect(router.currentRoute.value.query.previousFullPath).toBe(
        encodeURIComponent(destination)
      )
    }
  )
})
