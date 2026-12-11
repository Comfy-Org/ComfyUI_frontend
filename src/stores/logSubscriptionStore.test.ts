import { describe, expect, it, vi } from 'vitest'

import { api } from '@/scripts/api'
import { useLogSubscriptionStore } from '@/stores/logSubscriptionStore'

vi.mock(import('@/scripts/api'))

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
})
