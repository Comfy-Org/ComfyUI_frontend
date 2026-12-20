import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, onTestFinished, vi } from 'vitest'

import { useTelemetry } from '@comfyorg/telemetry'
import { createAppRouter } from '@/router'
import { useUserStore } from '@/platform/localUsers/userStore'

vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/views/GraphView.vue'), () => ({ default: fromPartial({}) }))
vi.mock(import('@/platform/localUsers/UserSelectView.vue'), () => ({
  default: fromPartial({}),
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

    await router.push('/?template=default%20workflow#graph-c')
    await router.replace('/?template=default+workflow#graph-d')
    expect(trackPageView).toHaveBeenCalledTimes(2)

    await router.push('/user-select')
    expect(trackPageView).toHaveBeenCalledTimes(3)
  })

  it('does not count reordered equivalent query keys as a page view', async () => {
    const trackPageView = useTelemetry()?.trackPageView
    const router = await createAppRouter()
    onTestFinished(() => router.options.history.destroy())
    vi.spyOn(useUserStore(), 'initialize').mockResolvedValue()

    await router.push('/?a=1&b=2#graph-a')
    await router.push('/?b=2&a=1#graph-b')
    expect(trackPageView).toHaveBeenCalledTimes(1)
  })

  it('counts a __proto__ query change as a page view', async () => {
    const trackPageView = useTelemetry()?.trackPageView
    const router = await createAppRouter()
    onTestFinished(() => router.options.history.destroy())
    vi.spyOn(useUserStore(), 'initialize').mockResolvedValue()

    await router.push('/#a')
    await router.push('/?__proto__=x#b')
    expect(trackPageView).toHaveBeenCalledTimes(2)
  })

  it('does not count aborted navigation as a page view', async () => {
    const trackPageView = useTelemetry()?.trackPageView
    const router = await createAppRouter()
    onTestFinished(() => router.options.history.destroy())
    vi.spyOn(useUserStore(), 'initialize').mockResolvedValue()

    await router.push('/#graph-a')
    router.beforeEach(() => false)
    await router.push('/user-select')

    expect(trackPageView).toHaveBeenCalledTimes(1)
  })
})
