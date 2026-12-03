import { describe, expect, it, vi } from 'vitest'

vi.mock(import('@/platform/assets/adapters/outputAssetMappers'), { spy: true })
vi.mock(import('@/services/hdrViewerService'))
vi.mock(import('@/scripts/api'))

import { useResultGallery } from '@/platform/queue/composables/useResultGallery'
import { openHdrViewer } from '@/services/hdrViewerService'
import type { JobListItem as JobListViewItem } from '@/platform/queue/presentation/queueDisplay'
import type { LightboxItem } from '@/types/lightboxItem'
import type { JobDetail, JobListItem } from '@comfyorg/api-client/jobs/jobTypes'
import { TaskItemImpl } from '@comfyorg/api-client/jobs/taskItem'
import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import { api } from '@/scripts/api'

const createResultItem = (
  url: string,
  supportsPreview = true
): AugmentedResultItem => ({
  filename: url,
  mediaType: supportsPreview ? 'images' : 'unknown',
  nodeId: 'node-1',
  subfolder: '',
  type: 'output',
  url
})

const lightboxImage = (url: string): LightboxItem => ({
  kind: 'image',
  url,
  alt: url
})

const createMockJob = (id: string, outputsCount = 1): JobListItem => ({
  id,
  status: 'completed',
  create_time: Date.now(),
  preview_output: null,
  outputs_count: outputsCount,
  priority: 0
})

const createTask = (
  preview?: AugmentedResultItem,
  allOutputs?: AugmentedResultItem[],
  outputsCount = 1
): TaskItemImpl => {
  const job = createMockJob(
    `task-${Math.random().toString(36).slice(2)}`,
    outputsCount
  )
  const flatOutputs = allOutputs ?? (preview ? [preview] : [])
  return new TaskItemImpl(job, {}, flatOutputs)
}

const createJobViewItem = (
  id: string,
  taskRef?: TaskItemImpl
): JobListViewItem => ({
  id,
  title: `Job ${id}`,
  meta: '',
  state: 'completed',
  showClear: false,
  taskRef
})

describe('useResultGallery', () => {
  it('collects only previewable outputs and preserves their order', async () => {
    const previewable = [createResultItem('p-1'), createResultItem('p-2')]
    const nonPreviewable = createResultItem('skip-me', false)
    const tasks = [
      createTask(previewable[0]),
      createTask(nonPreviewable),
      createTask(previewable[1]),
      createTask()
    ]

    const { galleryItems, galleryActiveIndex, onViewItem } = useResultGallery(
      () => tasks
    )

    await onViewItem(createJobViewItem('job-1', tasks[0]))

    expect(galleryItems.value).toEqual([lightboxImage('p-1')])
    expect(galleryActiveIndex.value).toBe(0)
  })

  it('does not change state when there are no previewable tasks', async () => {
    const { galleryItems, galleryActiveIndex, onViewItem } = useResultGallery(
      () => []
    )

    await onViewItem(createJobViewItem('job-missing'))

    expect(galleryItems.value).toEqual([])
    expect(galleryActiveIndex.value).toBeNull()
  })

  it('activates the index that matches the viewed preview URL', async () => {
    const previewable = [
      createResultItem('p-1'),
      createResultItem('p-2'),
      createResultItem('p-3')
    ]
    const tasks = previewable.map((preview) => createTask(preview))

    const { galleryItems, galleryActiveIndex, onViewItem } = useResultGallery(
      () => tasks
    )

    await onViewItem(createJobViewItem('job-2', tasks[1]))

    expect(galleryItems.value).toEqual([lightboxImage('p-2')])
    expect(galleryActiveIndex.value).toBe(0)
  })

  it('defaults to the first entry when the clicked job lacks a preview', async () => {
    const previewable = [createResultItem('p-1'), createResultItem('p-2')]
    const tasks = previewable.map((preview) => createTask(preview))

    const { galleryItems, galleryActiveIndex, onViewItem } = useResultGallery(
      () => tasks
    )

    await onViewItem(createJobViewItem('job-no-preview'))

    expect(galleryItems.value).toEqual([
      lightboxImage('p-1'),
      lightboxImage('p-2')
    ])
    expect(galleryActiveIndex.value).toBe(0)
  })

  it('defaults to the first entry when no gallery item matches the preview URL', async () => {
    const previewable = [createResultItem('p-1'), createResultItem('p-2')]
    const tasks = previewable.map((preview) => createTask(preview))

    const { galleryItems, galleryActiveIndex, onViewItem } = useResultGallery(
      () => tasks
    )

    const taskWithMismatchedPreview = createTask(createResultItem('missing'))
    await onViewItem(
      createJobViewItem('job-mismatch', taskWithMismatchedPreview)
    )

    expect(galleryItems.value).toEqual([lightboxImage('missing')])
    expect(galleryActiveIndex.value).toBe(0)
  })

  it('loads full outputs when task has only preview outputs', async () => {
    const previewOutput = createResultItem('preview-1')
    const fullOutputs = [
      createResultItem('full-1'),
      createResultItem('full-2'),
      createResultItem('full-3')
    ]

    const job = createMockJob('task-1', 3)
    const task = new TaskItemImpl(job, {}, [previewOutput])

    vi.mocked(api.getJobDetail).mockResolvedValue({
      ...job,
      outputs: { 'node-1': { images: fullOutputs } }
    })

    const { galleryItems, galleryActiveIndex, onViewItem } = useResultGallery(
      () => [task]
    )

    await onViewItem(createJobViewItem('job-1', task))

    expect(galleryItems.value).toEqual([
      lightboxImage('full-1'),
      lightboxImage('full-2'),
      lightboxImage('full-3')
    ])
    expect(galleryActiveIndex.value).toBe(0)
  })

  it('selects the clicked record itself when another shares its url', async () => {
    const sharedUrl = 'shared.png'
    const otherJobPreview = createResultItem(sharedUrl)
    const clickedPreview = createResultItem(sharedUrl)
    const tasks = [createTask(otherJobPreview), createTask(clickedPreview)]

    const { galleryItems, galleryActiveIndex, onViewItem } = useResultGallery(
      () => tasks
    )

    await onViewItem(createJobViewItem('job-shared', tasks[1]))

    expect(galleryItems.value).toEqual([lightboxImage(sharedUrl)])
    expect(galleryActiveIndex.value).toBe(0)
  })

  it('stays closed rather than opening another job when the clicked preview is unrenderable', async () => {
    const job = createMockJob('task-glb', 3)
    const clickedTask = new TaskItemImpl(job, {}, [
      createResultItem('mesh.glb', false)
    ])
    vi.mocked(api.getJobDetail).mockResolvedValue({ ...job, outputs: {} })

    const otherTask = createTask(createResultItem('other-job.png'))

    const { galleryItems, galleryActiveIndex, onViewItem } = useResultGallery(
      () => [clickedTask, otherTask]
    )

    await onViewItem(createJobViewItem('job-glb', clickedTask))

    expect(galleryItems.value).toEqual([])
    expect(galleryActiveIndex.value).toBeNull()
  })

  it('opens the HDR viewer for a job whose cover is HDR, even with image outputs', async () => {
    const image = createResultItem('image.png')
    const exr = {
      ...createResultItem('/api/view?filename=out.exr'),
      filename: 'out.exr'
    }
    const task = createTask(exr, [image, exr])

    const { galleryItems, galleryActiveIndex, onViewItem } = useResultGallery(
      () => [task]
    )

    await onViewItem(createJobViewItem('job-mixed', task))

    expect(openHdrViewer).toHaveBeenCalledWith('/api/view?filename=out.exr')
    expect(galleryItems.value).toEqual([])
    expect(galleryActiveIndex.value).toBeNull()
  })

  it('opens a job with an image cover in the gallery without its HDR outputs', async () => {
    const image = createResultItem('image.png')
    const exr = {
      ...createResultItem('/api/view?filename=out.exr'),
      filename: 'out.exr'
    }
    const task = createTask(image, [exr, image])

    const { galleryItems, galleryActiveIndex, onViewItem } = useResultGallery(
      () => [task]
    )

    await onViewItem(createJobViewItem('job-mixed', task))

    expect(galleryItems.value).toEqual([lightboxImage('image.png')])
    expect(galleryActiveIndex.value).toBe(0)
    expect(openHdrViewer).not.toHaveBeenCalled()
  })

  it.for(['resolves', 'rejects'])(
    'does not open a slower gallery request that %s over a later HDR selection',
    async (outcome) => {
      const image = createResultItem('image.png')
      const exr = {
        ...createResultItem('/api/view?filename=out.exr'),
        filename: 'out.exr'
      }
      const imageJob = createMockJob(`slow-image-job-${outcome}`, 2)
      const imageTask = new TaskItemImpl(imageJob, {}, [image])
      let settle!: () => void
      const detail = new Promise<JobDetail>((resolve, reject) => {
        settle = () =>
          outcome === 'resolves'
            ? resolve({
                ...imageJob,
                outputs: { 'node-1': { images: [image, image] } }
              })
            : reject(new Error('load failed'))
      })
      vi.mocked(api.getJobDetail).mockReturnValue(detail)
      const hdrTask = createTask(exr)

      const { galleryItems, galleryActiveIndex, onViewItem } = useResultGallery(
        () => [imageTask, hdrTask]
      )

      const imageView = onViewItem(createJobViewItem('job-image', imageTask))
      await onViewItem(createJobViewItem('job-hdr', hdrTask))
      settle()
      await imageView

      expect(openHdrViewer).toHaveBeenCalledOnce()
      expect(galleryItems.value).toEqual([])
      expect(galleryActiveIndex.value).toBeNull()
    }
  )
})
