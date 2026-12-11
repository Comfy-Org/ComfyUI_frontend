import { render, screen } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'

import en from '@/locales/en/main.json' with { type: 'json' }
import { useAuthActions } from '@/platform/auth/composables/useAuthActions'
import CloudAuthTimeoutView from './CloudAuthTimeoutView.vue'

vi.mock(import('@/platform/auth/composables/useAuthActions'), () => {
  const logout = vi.fn(async () => true)
  return {
    useAuthActions: () =>
      fromPartial<ReturnType<typeof useAuthActions>>({ logout })
  }
})

describe('CloudAuthTimeoutView', () => {
  it('carries the original workspace into sign-in when restarting', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/cloud/auth-timeout', component: CloudAuthTimeoutView },
        {
          path: '/cloud/login',
          name: 'cloud-login',
          component: { template: '<div />' }
        }
      ]
    })
    const previousFullPath = encodeURIComponent(
      '/?workspace=team-a&workspace_open=1'
    )
    await router.push({
      path: '/cloud/auth-timeout',
      query: { previousFullPath }
    })
    render(CloudAuthTimeoutView, {
      global: {
        plugins: [
          router,
          createI18n({ legacy: false, locale: 'en', messages: { en } })
        ]
      }
    })

    await userEvent.click(
      screen.getByRole('button', {
        name: en.cloudOnboarding.authTimeout.restart
      })
    )

    expect(useAuthActions().logout).toHaveBeenCalledExactlyOnceWith({
      signInPath: router.resolve({
        name: 'cloud-login',
        query: { previousFullPath }
      }).href,
      signInPathOnSignOutError: router.resolve({
        name: 'cloud-login',
        query: { previousFullPath, switchAccount: 'true' }
      }).href
    })
  })
})
