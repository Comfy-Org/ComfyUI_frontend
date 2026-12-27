import { render, screen } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import type { User } from 'firebase/auth'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { createI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { useAuthActions } from '@/platform/auth/composables/useAuthActions'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { useWorkspaceAuthStore } from '@/platform/auth/workspace/workspaceAuthStore'
import {
  getSurveyCompletedStatus,
  getUserCloudStatus,
} from '@/platform/cloud/onboarding/auth'
import { hasPendingDesktopLoginCode } from '@/platform/cloud/onboarding/desktopLoginRedemption'
import {
  captureSafeExtensionBoot,
  isSafeExtensionBoot,
} from '@/platform/customNodes/safeExtensionBoot'

import UserCheckView from './UserCheckView.vue'

vi.mock(import('vue-router'))
vi.mock(import('firebase/auth'))
vi.mock(import('@/composables/useErrorHandling'))

vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('@/platform/auth/composables/useAuthActions'))
vi.mock(import('@/platform/cloud/onboarding/auth'), () => ({
  getUserCloudStatus: vi.fn(() => new Promise<never>(() => {})),
  getSurveyCompletedStatus: vi.fn(() => new Promise<never>(() => {})),
}))
vi.mock(import('@/platform/cloud/onboarding/desktopLoginRedemption'), () => ({
  hasPendingDesktopLoginCode: vi.fn(() => false),
}))

function renderView() {
  return render(UserCheckView, {
    global: {
      plugins: [
        createI18n({ legacy: false, locale: 'en', messages: { en: {} } }),
      ],
    },
  })
}

describe('UserCheckView', () => {
  it('renders bootstrap state without unresolved component warnings', () => {
    vi.mocked(useFeatureFlags().flags).onboardingSurveyEnabled = true

    renderView()

    expect(screen.getByRole('progressbar')).toBeInTheDocument()
    expect(vi.mocked(console.warn).mock.calls.flat().join(' ')).not.toContain(
      'Failed to resolve component: CloudWaitlistViewSkeleton',
    )
  })

  it.for([
    { startPath: '/cloud/user-check?safe=1', safeMode: true },
    { startPath: '/cloud/user-check', safeMode: false },
  ])(
    'returns to the requested workspace with the same safe mode (safe mode: $safeMode)',
    async ({ startPath, safeMode }) => {
      const { href, origin } = window.location
      const historyState: unknown = window.history.state
      onTestFinished(() => {
        vi.unstubAllGlobals()
        window.history.replaceState(historyState, '', href)
        captureSafeExtensionBoot()
      })
      window.history.replaceState(historyState, '', startPath)
      captureSafeExtensionBoot()
      const location = {
        href: new URL('/cloud/user-check', origin).href,
        origin,
      }
      vi.stubGlobal('location', location)
      vi.mocked(useFeatureFlags().flags).onboardingSurveyEnabled = true
      vi.mocked(getUserCloudStatus).mockResolvedValue(fromPartial({}))
      vi.mocked(getSurveyCompletedStatus).mockResolvedValue(true)
      vi.mocked(useRoute).mockReturnValueOnce(
        fromPartial({
          query: {
            previousFullPath: encodeURIComponent(
              '/?workspace=workspace-a&workspace_open=1#graph',
            ),
          },
        }),
      )

      renderView()

      await vi.waitFor(() =>
        expect(new URL(location.href, origin).pathname).toBe('/'),
      )
      const nextUrl = new URL(location.href, origin)
      expect(nextUrl.searchParams.get('workspace')).toBe('workspace-a')
      expect(nextUrl.searchParams.get('workspace_open')).toBe('1')
      expect(nextUrl.hash).toBe('#graph')
      expect(isSafeExtensionBoot(nextUrl.search)).toBe(safeMode)
    },
  )

  it.for([true, false])(
    'routes a pending desktop sign-in to its approval page instead of the workspace (survey enabled: %s)',
    async (surveyEnabled) => {
      vi.mocked(useFeatureFlags().flags).onboardingSurveyEnabled = surveyEnabled
      useAuthStore().currentUser = fromPartial<User>({ uid: 'user-a' })
      vi.mocked(getUserCloudStatus).mockResolvedValue(fromPartial({}))
      vi.mocked(getSurveyCompletedStatus).mockResolvedValue(true)
      vi.mocked(hasPendingDesktopLoginCode).mockReturnValue(true)
      const location = { href: '' }
      vi.stubGlobal('location', location)
      vi.mocked(useRoute).mockReturnValueOnce(
        fromPartial({ query: { inviteToken: 'invite-1' }, hash: '#section' }),
      )

      renderView()

      await vi.waitFor(() =>
        expect(useRouter().replace).toHaveBeenCalledWith(
          expect.objectContaining({
            name: 'cloud-desktop-login',
            query: { inviteToken: 'invite-1' },
            hash: '#section',
          }),
        ),
      )
      expect(location.href).toBe('')
    },
  )

  it('signs an account scheduled for deletion out to the account-deleted page', async () => {
    vi.mocked(useFeatureFlags().flags).onboardingSurveyEnabled = true
    Object.assign(useWorkspaceAuthStore(), {
      accountScheduledForDeletion: true,
    })
    const resolve = vi.fn(() => ({ href: '/cloud/account-deleted' }))
    vi.mocked(useRouter).mockReturnValueOnce(
      fromPartial({ replace: vi.fn(), resolve }),
    )

    renderView()

    await vi.waitFor(() =>
      expect(useAuthActions().logout).toHaveBeenCalledExactlyOnceWith({
        signInPath: '/cloud/account-deleted',
        continueToSignInOnError: true,
      }),
    )
    expect(resolve).toHaveBeenCalledWith({
      name: 'cloud-account-deleted',
    })
    expect(getUserCloudStatus).not.toHaveBeenCalled()
  })
})
