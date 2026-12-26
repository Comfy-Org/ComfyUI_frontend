import { render } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter, useRouter } from 'vue-router'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { useFreshSignIn } from '@/platform/auth/composables/useFreshSignIn'
import { useDialogService } from '@/services/dialogService'

vi.mock(import('vue-router'), { spy: true })
vi.mock(import('@/services/dialogService'))

const router = createRouter({
  history: createMemoryHistory(),
  routes: [
    {
      path: '/cloud/login',
      name: 'cloud-login',
      component: { template: '<div />' },
    },
    { path: '/:pathMatch(.*)*', component: { template: '<div />' } },
  ],
})

async function askForFreshSignIn() {
  let ask!: () => Promise<void>
  render(
    defineComponent({
      setup() {
        ask = useFreshSignIn().askForFreshSignIn
        return () => null
      },
    }),
    {
      global: {
        plugins: [
          createI18n({
            legacy: false,
            locale: 'en',
            messages: { en: enMessages },
          }),
        ],
      },
    },
  )
  await ask()
}

describe('useFreshSignIn', () => {
  beforeEach(async () => {
    vi.mocked(useRouter).mockReturnValue(router)
    vi.stubGlobal('location', { assign: vi.fn() })
    await router.push('/workflows?tab=recent')
  })

  it('asks with the translated prompt and returns the user to Settings, Account', async () => {
    vi.mocked(useDialogService().confirm).mockResolvedValue(true)

    await askForFreshSignIn()

    expect(useDialogService().confirm).toHaveBeenCalledWith({
      title: 'Re-authentication Required',
      message:
        'For security reasons, this action requires you to sign in again. Would you like to proceed?',
    })
    const href = vi.mocked(location.assign).mock.calls[0][0] as string
    const query = new URL(href, 'http://app').searchParams
    expect(query.get('switchAccount')).toBe('true')
    expect(decodeURIComponent(query.get('previousFullPath') ?? '')).toBe(
      '/workflows?tab=recent&settings=account',
    )
  })

  it('stays put when the user declines', async () => {
    vi.mocked(useDialogService().confirm).mockResolvedValue(false)

    await askForFreshSignIn()

    expect(location.assign).not.toHaveBeenCalled()
  })
})
