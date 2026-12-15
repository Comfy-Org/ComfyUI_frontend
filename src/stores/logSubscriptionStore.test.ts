import { describe, expect, it, vi } from 'vitest'

import { api } from '@/scripts/api'
import { useLogSubscriptionStore } from '@/stores/logSubscriptionStore'

vi.mock(import('@/scripts/api'))

function deferredWrites() {
  const resolvers: Array<() => void> = []
  const subscribe = vi.spyOn(api, 'subscribeLogs').mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        resolvers.push(resolve)
      })
  )
  return { subscribe, resolvers }
}

describe('useLogSubscriptionStore', () => {
  it('unsubscribes only when the last holder releases', async () => {
    const subscribe = vi.spyOn(api, 'subscribeLogs').mockResolvedValue()
    const { setSubscribed } = useLogSubscriptionStore()
    const terminal = Symbol('terminal')
    const task = Symbol('task')

    await setSubscribed(terminal, true)
    await setSubscribed(task, true)
    await setSubscribed(task, false)
    expect(subscribe).not.toHaveBeenCalledWith(false)

    await setSubscribed(terminal, false)
    expect(subscribe).toHaveBeenLastCalledWith(false)
  })

  it('keeps streaming when a holder acquires while the last release is in flight', async () => {
    const { subscribe, resolvers } = deferredWrites()
    const { setSubscribed } = useLogSubscriptionStore()
    const task = Symbol('task')
    const terminal = Symbol('terminal')

    const acquireTask = setSubscribed(task, true)
    await vi.waitFor(() => expect(subscribe).toHaveBeenCalledTimes(1))
    resolvers[0]()
    await acquireTask

    const release = setSubscribed(task, false)
    const acquire = setSubscribed(terminal, true)
    await vi.waitFor(() => expect(subscribe).toHaveBeenCalledTimes(2))
    expect(subscribe).toHaveBeenLastCalledWith(true)
    await Promise.resolve()
    expect(subscribe).toHaveBeenCalledTimes(2)

    resolvers[1]()
    await vi.waitFor(() => expect(subscribe).toHaveBeenCalledTimes(3))
    expect(subscribe).toHaveBeenLastCalledWith(true)
    resolvers[2]()
    await Promise.all([release, acquire])
  })

  it('ends unsubscribed when the only holder releases before subscribe settles', async () => {
    const { subscribe, resolvers } = deferredWrites()
    const { setSubscribed } = useLogSubscriptionStore()
    const task = Symbol('task')

    const acquire = setSubscribed(task, true)
    const release = setSubscribed(task, false)
    await vi.waitFor(() => expect(subscribe).toHaveBeenCalledTimes(1))

    resolvers[0]()
    await vi.waitFor(() => expect(subscribe).toHaveBeenCalledTimes(2))
    expect(subscribe).toHaveBeenLastCalledWith(false)
    resolvers[1]()
    await Promise.all([acquire, release])
  })

  it('waits for an in-flight unsubscribe before re-subscribing', async () => {
    const { subscribe, resolvers } = deferredWrites()
    const { setSubscribed } = useLogSubscriptionStore()
    const task = Symbol('task')
    const terminal = Symbol('terminal')

    const acquireTask = setSubscribed(task, true)
    await vi.waitFor(() => expect(subscribe).toHaveBeenCalledTimes(1))
    resolvers[0]()
    await acquireTask

    const release = setSubscribed(task, false)
    await vi.waitFor(() => expect(subscribe).toHaveBeenCalledTimes(2))
    expect(subscribe).toHaveBeenLastCalledWith(false)

    const acquire = setSubscribed(terminal, true)
    await Promise.resolve()
    expect(subscribe).toHaveBeenCalledTimes(2)

    resolvers[1]()
    await vi.waitFor(() => expect(subscribe).toHaveBeenCalledTimes(3))
    expect(subscribe).toHaveBeenLastCalledWith(true)
    resolvers[2]()
    await Promise.all([release, acquire])
  })

  it('waits for an in-flight subscribe before unsubscribing', async () => {
    const { subscribe, resolvers } = deferredWrites()
    const { setSubscribed } = useLogSubscriptionStore()
    const task = Symbol('task')

    const acquire = setSubscribed(task, true)
    await vi.waitFor(() => expect(subscribe).toHaveBeenCalledTimes(1))
    expect(subscribe).toHaveBeenLastCalledWith(true)

    const release = setSubscribed(task, false)
    await Promise.resolve()
    expect(subscribe).toHaveBeenCalledTimes(1)

    resolvers[0]()
    await vi.waitFor(() => expect(subscribe).toHaveBeenCalledTimes(2))
    expect(subscribe).toHaveBeenLastCalledWith(false)
    resolvers[1]()
    await Promise.all([acquire, release])
  })

  it('lets later writes proceed when a request stalls', async () => {
    vi.useFakeTimers()
    const subscribe = vi
      .spyOn(api, 'subscribeLogs')
      .mockReturnValueOnce(new Promise<void>(() => {}))
      .mockResolvedValue()
    const { setSubscribed } = useLogSubscriptionStore()
    const task = Symbol('task')

    const acquire = setSubscribed(task, true).catch((err: unknown) => err)
    const release = setSubscribed(task, false)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await acquire).toEqual(
      new Error('Log subscription request timed out')
    )
    await release
    expect(subscribe).toHaveBeenCalledTimes(2)
    expect(subscribe).toHaveBeenLastCalledWith(false)
    vi.useRealTimers()
  })

  it('releases a holder without a request when asked not to send one', async () => {
    const subscribe = vi.spyOn(api, 'subscribeLogs').mockResolvedValue()
    const { setSubscribed } = useLogSubscriptionStore()
    const stale = Symbol('stale')
    const terminal = Symbol('terminal')

    await setSubscribed(stale, true)
    await setSubscribed(stale, false, false)
    expect(subscribe).toHaveBeenCalledTimes(1)

    await setSubscribed(terminal, true)
    await setSubscribed(terminal, false)
    expect(subscribe).toHaveBeenLastCalledWith(false)
  })

  it('sends later writes after an earlier write fails', async () => {
    const subscribe = vi
      .spyOn(api, 'subscribeLogs')
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValue()
    const { setSubscribed } = useLogSubscriptionStore()
    const task = Symbol('task')

    await expect(setSubscribed(task, true)).rejects.toThrow('network')
    await setSubscribed(task, false)
    expect(subscribe).toHaveBeenLastCalledWith(false)
  })
})
