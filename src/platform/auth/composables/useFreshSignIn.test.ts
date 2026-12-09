import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter, useRouter } from 'vue-router'

import { useFreshSignIn } from '@/platform/auth/composables/useFreshSignIn'
import { useDialogService } from '@/services/dialogService'

vi.mock(import('vue-router'), { spy: true })
vi.mock(import('vue-i18n'), () => ({
  useI18n: () => ({ t: (key: string) => key }) as never
}))
vi.mock(import('@/services/dialogService'))

const router = createRouter({
  history: createMemoryHistory(),
  routes: [
    {
      path: '/cloud/login',
      name: 'cloud-login',
      component: { template: '<div />' }
    },
    { path: '/:pathMatch(.*)*', component: { template: '<div />' } }
  ]
})

describe('useFreshSignIn', () => {
  beforeEach(async () => {
    vi.mocked(useRouter).mockReturnValue(router)
    vi.stubGlobal('location', { assign: vi.fn() })
    await router.push('/workflows?tab=recent')
  })

  it('returns the user to Settings, Account after the sign-in', async () => {
    vi.mocked(useDialogService().confirm).mockResolvedValue(true)

    await useFreshSignIn().askForFreshSignIn()

    const href = vi.mocked(location.assign).mock.calls[0][0] as string
    const query = new URL(href, 'http://app').searchParams
    expect(query.get('switchAccount')).toBe('true')
    expect(decodeURIComponent(query.get('previousFullPath') ?? '')).toBe(
      '/workflows?tab=recent&settings=account'
    )
  })

  it('stays put when the user declines', async () => {
    vi.mocked(useDialogService().confirm).mockResolvedValue(false)

    await useFreshSignIn().askForFreshSignIn()

    expect(location.assign).not.toHaveBeenCalled()
  })
})
