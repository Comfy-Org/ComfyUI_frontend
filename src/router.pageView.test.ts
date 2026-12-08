import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'

import { useTelemetry } from '@comfyorg/telemetry'
import type { TelemetryDispatcher } from '@comfyorg/telemetry/types'
import { createAppRouter } from '@/router'
import { useUserStore } from '@/platform/localUsers/userStore'

vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/views/GraphView.vue'), () => ({ default: fromPartial({}) }))
vi.mock(import('@/platform/localUsers/UserSelectView.vue'), () => ({
  default: fromPartial({})
}))

describe('router page views', () => {
  it('counts the first load and URL changes, not graph switches', async () => {
    const trackPageView = vi.fn()
    vi.mocked(useTelemetry).mockReturnValue(
      fromPartial<TelemetryDispatcher>({ trackPageView })
    )
    const router = await createAppRouter()
    vi.spyOn(useUserStore(), 'initialize').mockResolvedValue()

    await router.push('/#graph-a')
    expect(trackPageView).toHaveBeenCalledTimes(1)

    await router.push('/#graph-b')
    await router.replace('/#graph-c')
    expect(trackPageView).toHaveBeenCalledTimes(1)

    await router.push('/?template=default#graph-c')
    await router.push('/user-select')
    expect(trackPageView).toHaveBeenCalledTimes(3)
  })
})
