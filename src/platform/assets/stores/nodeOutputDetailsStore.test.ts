import type { JobDetail } from '@comfyorg/api-client/jobs/jobTypes'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import { describe, expect, it, vi } from 'vitest'

import { useToast } from '@/components/ui/toast/toastStore'
import { readLineageFile } from '@/platform/assets/lineage/assetLineageApi'
import { useNodeOutputDetailsStore } from '@/platform/assets/stores/nodeOutputDetailsStore'
import { getJobDetail } from '@/platform/queue/services/jobOutputCache'
import { api } from '@/scripts/api'

vi.mock(import('@/platform/assets/lineage/assetLineageApi'))
vi.mock(import('@/scripts/api'))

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

    expect(store.asset).toEqual(output('a'))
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

const previewOutput = {
  filename: 'hash.png',
  subfolder: '',
  type: 'output',
  mediaType: 'images',
  nodeId: '2',
} as const

function jobDetail(assetId?: string): JobDetail {
  return {
    id: 'job',
    status: 'completed',
    create_time: 0,
    priority: 0,
    outputs: {
      '2': {
        images: [
          { filename: 'hash.png', subfolder: '', type: 'output', id: assetId },
        ],
      },
    },
  }
}

describe('openJobPreview', () => {
  it('opens the file the job row previews', async () => {
    vi.mocked(api.getJobDetail).mockResolvedValue(jobDetail('a'))
    vi.mocked(readLineageFile).mockImplementation(async (id) => ({
      status: 'ok',
      data: output(id),
    }))
    const store = useNodeOutputDetailsStore()

    await store.openJobPreview({ jobId: 'saved', previewOutput })

    expect(store.asset).toEqual(output('a'))
  })

  it.for([
    {
      name: 'the job cannot be read',
      detail: undefined,
      title: "Couldn't open this item",
    },
    {
      name: 'the file has no asset',
      detail: jobDetail(),
      title: 'Item not found',
    },
  ])('says "$title" when $name', async ({ name, detail, title }) => {
    vi.mocked(api.getJobDetail).mockResolvedValue(detail)
    const store = useNodeOutputDetailsStore()

    await store.openJobPreview({ jobId: name, previewOutput })

    expect(store.asset).toBeUndefined()
    expect(useToast().toasts).toEqual([
      expect.objectContaining({ kind: 'error', title }),
    ])
  })

  it('opens the file of a job first read while it was still running', async () => {
    vi.mocked(api.getJobDetail)
      .mockResolvedValueOnce({
        ...jobDetail(),
        status: 'in_progress',
        outputs: {},
      })
      .mockResolvedValueOnce(jobDetail('a'))
    vi.mocked(readLineageFile).mockImplementation(async (id) => ({
      status: 'ok',
      data: output(id),
    }))
    await getJobDetail('ran-while-open')
    const store = useNodeOutputDetailsStore()

    await store.openJobPreview({ jobId: 'ran-while-open', previewOutput })

    expect(store.asset?.id).toBe('a')
  })

  it('leaves a file opened later in place when the job answers late', async () => {
    let answerJob!: (detail: JobDetail | undefined) => void
    vi.mocked(api.getJobDetail).mockReturnValueOnce(
      new Promise((resolve) => {
        answerJob = resolve
      }),
    )
    vi.mocked(readLineageFile).mockImplementation(async (id) => ({
      status: 'ok',
      data: output(id),
    }))
    const store = useNodeOutputDetailsStore()

    const opening = store.openJobPreview({ jobId: 'slow', previewOutput })
    await store.open('b')
    answerJob(undefined)
    await opening

    expect(store.asset?.id).toBe('b')
    expect(useToast().toasts).toEqual([])
  })
})
