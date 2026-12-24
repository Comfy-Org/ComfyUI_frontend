import { describe, expect, it } from 'vitest'

import { launchYielding } from '@/platform/bootstrap/yieldToBrowser'

const items = (count: number) => Array.from({ length: count }, (_, i) => i)

describe('launchYielding', () => {
  it('lets queued tasks run before every launch has started', async () => {
    const started: number[] = []
    const startedWhenTaskRan = new Promise<number>((resolve) => {
      const { port1, port2 } = new MessageChannel()
      port1.onmessage = () => {
        port1.close()
        resolve(started.length)
      }
      port2.postMessage(null)
    })

    await launchYielding(items(1000), async (item) => {
      started.push(item)
    })

    expect(await startedWhenTaskRan).toBeLessThan(1000)
    expect(started).toHaveLength(1000)
  })

  it('rejects with a failed launch after starting every other one', async () => {
    const error = new Error('launch failed')
    const started: number[] = []

    await expect(
      launchYielding(items(101), async (item) => {
        started.push(item)
        if (item === 0) throw error
      }),
    ).rejects.toBe(error)
    expect(started).toHaveLength(101)
  })
})
