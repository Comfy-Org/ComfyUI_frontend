import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, onTestFinished, vi } from 'vitest'

import { useTelemetry } from '@comfyorg/telemetry'
import { createAppRouter } from '@/router'
import { useUserStore } from '@/platform/localUsers/userStore'

vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/views/GraphView.vue'), () => ({ default: fromPartial({}) }))
vi.mock(import('@/platform/localUsers/UserSelectView.vue'), () => ({
  default: fromPartial({})
}))

describe('router page views', () => {
  it('counts the first load and URL changes, not graph switches', async () => {
    const trackPageView = useTelemetry()?.trackPageView
    const router = await createAppRouter()
    onTestFinished(() => router.options.history.destroy())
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
