import { fromPartial } from '@total-typescript/shoehorn'
import { render, screen } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import type { User } from 'firebase/auth'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'
import type { LocationQueryRaw } from 'vue-router'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import {
  captureSignInHandoff,
  needsWorkspaceAccountChoice,
  redeemSignInHandoff,
  resolveWorkspaceAccountChoice,
} from '@/platform/auth/session/workspaceSignInHandoff'
import { useApiKeyAuthStore } from '@/platform/auth/stores/apiKeyAuthStore'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import CloudWorkspaceAccountView from '@/platform/cloud/onboarding/CloudWorkspaceAccountView.vue'

vi.mock(import('firebase/auth'))

async function showAccountChoice(query: LocationQueryRaw = {}) {
  globalThis.history.replaceState(null, '', '/?workspace_sign_in=1')
  captureSignInHandoff()
  await redeemSignInHandoff(useAuthStore().loginWithCustomToken)
  const placeholder = { template: '<div />' }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: placeholder },
      { path: '/cloud/login', name: 'cloud-login', component: placeholder },
      {
        path: '/cloud/workspace-account',
        component: CloudWorkspaceAccountView,
      },
    ],
  })
  await router.push({
    path: '/cloud/workspace-account',
    query: { previousFullPath: encodeURIComponent('/'), ...query },
  })
  render(CloudWorkspaceAccountView, {
    global: {
      plugins: [
        router,
        createI18n({
          legacy: false,
          locale: 'en',
          messages: { en: enMessages },
        }),
      ],
    },
  })
  return router
}

describe('CloudWorkspaceAccountView', () => {
  afterEach(resolveWorkspaceAccountChoice)

  it('shows the remembered account and opens the editor after confirmation', async () => {
    useAuthStore().currentUser = fromPartial<User>({
      uid: 'cloud-user',
      email: 'cloud@example.com',
    })
    const router = await showAccountChoice()

    expect(
      screen.getByText(enMessages.workspaceSignIn.failedDetail),
    ).toBeVisible()
    expect(router.currentRoute.value.path).toBe('/cloud/workspace-account')
    await userEvent.click(
      screen.getByRole('button', { name: 'Continue as cloud@example.com' }),
    )

    expect(router.currentRoute.value.path).toBe('/')
    expect(needsWorkspaceAccountChoice()).toBe(false)
  })

  it.for([
    { email: 'key@example.com', label: 'Continue as key@example.com' },
    { email: undefined, label: 'Continue with your saved API key' },
  ])(
    'lets a user with a validated API key choose $label',
    async ({ email, label }) => {
      localStorage.setItem('comfy_api_key', 'stored-key')
      vi.spyOn(useAuthStore(), 'createCustomer').mockResolvedValue(
        fromPartial({ id: 'key-user', email }),
      )
      const apiKey = useApiKeyAuthStore()
      await apiKey.whenValidated()
      expect(apiKey.currentUser?.id).toBe('key-user')
      const router = await showAccountChoice()

      await userEvent.click(screen.getByRole('button', { name: label }))

      expect(router.currentRoute.value.path).toBe('/')
      expect(needsWorkspaceAccountChoice()).toBe(false)
    },
  )

  it('offers another sign-in and keeps the Desktop launch destination', async () => {
    const previousFullPath = encodeURIComponent(
      '/?workspace=team-a&workspace_open=1',
    )
    const router = await showAccountChoice({
      desktopLaunch: '1',
      previousFullPath,
    })

    await userEvent.click(
      screen.getByRole('button', {
        name: enMessages.workspaceSignIn.signInToAnotherAccount,
      }),
    )

    expect(router.currentRoute.value.name).toBe('cloud-login')
    expect(router.currentRoute.value.query).toMatchObject({
      previousFullPath,
      switchAccount: 'true',
    })
  })

  it('takes a signed-out user to the account-switch sign-in page', async () => {
    const router = await showAccountChoice()

    expect(
      screen.queryByRole('button', { name: /^Continue as / }),
    ).not.toBeInTheDocument()
    await userEvent.click(
      screen.getByRole('button', { name: enMessages.workspaceSignIn.signIn }),
    )

    expect(router.currentRoute.value).toMatchObject({
      path: '/cloud/login',
      query: { previousFullPath: '%2F', switchAccount: 'true' },
    })
    expect(needsWorkspaceAccountChoice()).toBe(true)
  })
})
