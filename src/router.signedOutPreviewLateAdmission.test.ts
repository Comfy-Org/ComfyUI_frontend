import { fromPartial } from '@total-typescript/shoehorn'
import type { User } from 'firebase/auth'
import { describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import { cloudSignIn } from '@/platform/auth/session/cloudIdentityBoot'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import {
  admitSignedOutPreview,
  isSignedOutPreview,
} from '@/platform/cloud/signedOutPreview/signedOutPreview'
import { createAppRouter } from '@/router'

vi.mock(import('@/platform/distribution/types'), () => ({
  DISTRIBUTION: 'cloud' as const,
  isCloud: true,
  isDesktop: false,
  isNightly: false,
}))

vi.mock(import('@/platform/auth/session/cloudIdentityBoot'), () => ({
  cloudSignIn: vi.fn(),
}))

vi.mock(import('@comfyorg/telemetry'))

vi.mock(import('firebase/auth'))

// An admitted share lasts until the page reloads, so this case has its own file.
describe('a signed-out preview guest who signs in before admission', () => {
  it('reloads into the signed-in share when the sign-in lands before the share is admitted', async () => {
    vi.mocked(cloudSignIn).mockImplementation(async () =>
      useAuthStore().isAuthenticated ? 'signed_in' : 'signed_out',
    )
    vi.mocked(fetch).mockResolvedValue(new Response('{}', { status: 200 }))
    useAuthStore().isInitialized = true
    const router = await createAppRouter()
    await router.push('/cloud/login')
    const assign = vi.fn()
    vi.stubGlobal('location', { assign })
    useAuthStore().currentUser = fromPartial<User>({ uid: 'user-b' })
    await nextTick()
    expect(isSignedOutPreview()).toBe(false)

    expect(await admitSignedOutPreview({ share: 'def', preview: '1' })).toBe(
      true,
    )

    await vi.waitFor(() =>
      expect(assign).toHaveBeenLastCalledWith('/?share=def'),
    )
  })
})
