import { useTelemetry } from '@comfyorg/telemetry'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, onTestFinished, vi } from 'vitest'

import { useUserStore } from '@/platform/localUsers/userStore'
import { createAppRouter } from '@/router'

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

    await router.push('/user-select?template=default+workflow#graph-d')
    expect(trackPageView).toHaveBeenCalledTimes(3)
  })

  it.for([
    { first: '/?a=1&b=2#graph-a', second: '/?b=2&a=1#graph-b', expected: 1 },
    { first: '/#a', second: '/?__proto__=x#b', expected: 2 },
    { first: '/?flag#a', second: '/?flag=#b', expected: 2 },
    { first: '/?a=1%26b%3D2#a', second: '/?a=1&b=2#b', expected: 2 },
    { first: '/?a=x&a=y#a', second: '/?a=y&a=x#b', expected: 2 },
  ])(
    'counts $expected views for $first to $second',
    async ({ first, second, expected }) => {
      const trackPageView = useTelemetry()?.trackPageView
      const router = await createAppRouter()
      onTestFinished(() => router.options.history.destroy())
      vi.spyOn(useUserStore(), 'initialize').mockResolvedValue()

      await router.push(first)
      await router.push(second)
      expect(trackPageView).toHaveBeenCalledTimes(expected)
    },
  )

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
