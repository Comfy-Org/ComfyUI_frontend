import type { AssetItem } from '@comfyorg/assets-core/schema'
import { describe, expect, it, vi } from 'vitest'

import { useToast } from '@/components/ui/toast/toastStore'
import { readLineageFile } from '@/platform/assets/lineage/assetLineageApi'
import { useNodeOutputDetailsStore } from '@/platform/assets/stores/nodeOutputDetailsStore'

vi.mock(import('@/platform/assets/lineage/assetLineageApi'))

function output(id: string): AssetItem {
  return {
    id,
    name: `${id}.png`,
    created_at: '2026-12-22T00:00:00Z',
    updated_at: '2026-12-22T00:00:00Z',
    tags: ['output'],
    job_id: 'job-1',
  }
}

type Read = Awaited<ReturnType<typeof readLineageFile>>

function slowRead() {
  let answer!: (read: Read) => void
  const slow = new Promise<Read>((resolve) => {
    answer = resolve
  })
  return { slow, answer }
}

describe('useNodeOutputDetailsStore', () => {
  it('opens the file linked to the run that made it, until closed', async () => {
    vi.mocked(readLineageFile).mockResolvedValue({
      status: 'ok',
      data: output('a'),
    })
    const store = useNodeOutputDetailsStore()

    await store.open('a')

    expect(store.asset).toMatchObject({
      id: 'a',
      user_metadata: { jobId: 'job-1' },
    })
    store.close()
    expect(store.asset).toBeUndefined()
  })

  it.for([
    { read: { status: 'hidden' }, title: 'Item not found' },
    { read: { status: 'failed' }, title: "Couldn't open this item" },
    {
      read: { status: 'limited', retryAfterSeconds: 5 },
      title: "Couldn't open this item",
    },
  ] as const)(
    'says "$title" when the read is $read.status',
    async ({ read, title }) => {
      vi.mocked(readLineageFile).mockResolvedValue(read)
      const store = useNodeOutputDetailsStore()

      await store.open('a')

      expect(store.asset).toBeUndefined()
      expect(useToast().toasts).toEqual([
        expect.objectContaining({ kind: 'error', title }),
      ])
    },
  )

  it('shows the last file asked for when an earlier answer comes late', async () => {
    const { slow, answer: answerFirst } = slowRead()
    vi.mocked(readLineageFile)
      .mockReturnValueOnce(slow)
      .mockResolvedValueOnce({ status: 'ok', data: output('b') })
    const store = useNodeOutputDetailsStore()

    const first = store.open('a')
    await store.open('b')
    answerFirst({ status: 'ok', data: output('a') })
    await first

    expect(store.asset?.id).toBe('b')
  })

  it('stays closed when the answer comes after closing', async () => {
    const { slow, answer } = slowRead()
    vi.mocked(readLineageFile).mockReturnValueOnce(slow)
    const store = useNodeOutputDetailsStore()

    const opening = store.open('a')
    store.close()
    answer({ status: 'ok', data: output('a') })
    await opening

    expect(store.asset).toBeUndefined()
  })
})
