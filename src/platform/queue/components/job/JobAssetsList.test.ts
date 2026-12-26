import userEvent from '@testing-library/user-event'
/* oxlint-disable testing-library/no-container, testing-library/no-node-access -- stubs lack ARIA roles; data attributes for props */
/* oxlint-disable testing-library/prefer-user-event -- fireEvent needed: fake timers require fireEvent for mouseEnter/mouseLeave */
import { fireEvent, render, screen } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import './testUtils/mockTanstackVirtualizer'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import type {
  JobGroup,
  JobListItem,
} from '@/platform/queue/presentation/queueDisplay'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'

import JobAssetsList from './JobAssetsList.vue'

const hoisted = vi.hoisted(() => ({
  jobDetailsPopoverStub: {
    name: 'JobDetailsPopover',
    props: {
      jobId: { type: String, required: true },
      workflowId: { type: String, default: undefined },
    },
    template:
      '<div data-testid="job-details" :data-job-id="jobId" :data-workflow-id="workflowId" />',
  },
}))

vi.mock<unknown>(
  import('@/platform/queue/components/job/JobDetailsPopover.vue'),
  () => ({
    default: hoisted.jobDetailsPopoverStub,
  }),
)

const AssetsListItemStub = defineComponent({
  name: 'AssetsListItem',
  props: {
    previewUrl: { type: String, default: undefined },
    isVideoPreview: { type: Boolean, default: false },
    previewAlt: { type: String, default: '' },
    iconName: { type: String, default: undefined },
    iconClass: { type: String, default: undefined },
    primaryText: { type: String, default: undefined },
    secondaryText: { type: String, default: undefined },
    progressTotalPercent: { type: Number, default: undefined },
    progressCurrentPercent: { type: Number, default: undefined },
  },
  setup(_, { emit }) {
    return { emitPreviewClick: () => emit('preview-click') }
  },
  template: `
    <div class="assets-list-item-stub"
         :data-preview-url="previewUrl"
         :data-is-video="isVideoPreview">
      <slot name="leading" />
      <span>{{ primaryText }}</span>
      <button data-testid="preview-trigger" @click="emitPreviewClick" />
      <i v-if="iconName && !previewUrl" :class="iconName" @click="emitPreviewClick" />
      <slot name="actions" />
    </div>
  `,
})

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: enMessages },
})

type TestPreviewOutput = {
  filename: string
  mediaType: string
  url: string
  previewUrl: string
}

type TestTaskRef = {
  workflowId?: string
  previewOutput?: TestPreviewOutput
  job?: {
    can_cancel?: boolean
    can_delete?: boolean
  }
}

type TestJobListItem = Omit<JobListItem, 'taskRef'> & {
  taskRef?: TestTaskRef
}

type TestJobGroup = Omit<JobGroup, 'items'> & {
  items: TestJobListItem[]
}

const createPreviewOutput = (
  filename: string,
  mediaType: string = 'images',
): TestPreviewOutput => {
  const url = `/api/view/${filename}`
  return {
    filename,
    mediaType,
    url,
    previewUrl: mediaType === 'images' ? `${url}?res=512` : url,
  }
}

const createTaskRef = (preview?: TestPreviewOutput): TestTaskRef => ({
  workflowId: 'workflow-1',
  ...(preview && { previewOutput: preview }),
})

const buildJob = (
  overrides: Partial<TestJobListItem> = {},
): TestJobListItem => ({
  id: 'job-1',
  title: 'Job 1',
  meta: 'meta',
  state: 'completed',
  taskRef: createTaskRef(createPreviewOutput('job-1.png')),
  ...overrides,
})

function renderJobAssetsList({
  jobs = [],
  displayedJobGroups,
  attrs,
  onViewItem,
  onResumeItem,
  selectedJobIds,
  onUpdateSelectedJobIds,
  heldJobActions,
}: {
  jobs?: TestJobListItem[]
  displayedJobGroups?: TestJobGroup[]
  attrs?: Record<string, string>
  onViewItem?: (item: JobListItem) => void
  onResumeItem?: (item: JobListItem) => void
  selectedJobIds?: string[]
  onUpdateSelectedJobIds?: (ids: string[]) => void
  heldJobActions?: boolean
} = {}) {
  const user = userEvent.setup()

  const result = render(JobAssetsList, {
    props: {
      displayedJobGroups: (displayedJobGroups ?? [
        {
          key: 'group-1',
          label: 'Group 1',
          items: jobs,
        },
      ]) as JobGroup[],
      ...(onViewItem && { onViewItem }),
      ...(onResumeItem && { onResumeItem }),
      ...(heldJobActions !== undefined && { heldJobActions }),
      ...(selectedJobIds && { selectedJobIds }),
      ...(onUpdateSelectedJobIds && {
        'onUpdate:selectedJobIds': onUpdateSelectedJobIds,
      }),
    },
    attrs,
    global: {
      plugins: [i18n],
      stubs: {
        AssetsListItem: AssetsListItemStub,
      },
    },
  })

  return { ...result, user }
}

describe('JobAssetsList', () => {
  it('renders grouped headers alongside job rows', () => {
    const displayedJobGroups: TestJobGroup[] = [
      {
        key: 'today',
        label: 'Today',
        items: [buildJob({ id: 'job-1' })],
      },
      {
        key: 'yesterday',
        label: 'Yesterday',
        items: [buildJob({ id: 'job-2', title: 'Job 2' })],
      },
    ]

    const { container } = renderJobAssetsList({ displayedJobGroups })

    expect(screen.getByText('Today')).toBeTruthy()
    expect(screen.getByText('Yesterday')).toBeTruthy()
    expect(container.querySelector('[data-job-id="job-1"]')).not.toBeNull()
    expect(container.querySelector('[data-job-id="job-2"]')).not.toBeNull()
  })

  it('lets keyboard users focus the scroll container', async () => {
    const { user } = renderJobAssetsList({
      jobs: [buildJob({ id: 'job-1' })],
    })

    await user.tab()

    expect(screen.getByRole('region', { name: 'Jobs' })).toHaveFocus()
  })

  it('lets callers opt the scroll container out of the tab order', async () => {
    const { user } = renderJobAssetsList({
      attrs: { tabindex: '-1' },
      jobs: [buildJob({ id: 'job-1' })],
    })

    await user.tab()

    const list = screen.getByRole('region', { name: 'Jobs' })
    expect(list).not.toHaveFocus()
    expect(list).toHaveAttribute('tabindex', '-1')
  })

  it('leaves a list with no jobs out of the tab order and landmarks', async () => {
    const { user } = renderJobAssetsList({ jobs: [] })

    await user.tab()

    const list = screen.getByTestId('job-assets-list')
    expect(list).not.toHaveFocus()
    expect(list).toHaveAttribute('tabindex', '-1')
    expect(screen.queryByRole('region')).not.toBeInTheDocument()
  })

  it('forwards parent attrs to the scroll container', () => {
    renderJobAssetsList({
      attrs: {
        class: 'min-h-0 flex-1',
      },
      displayedJobGroups: [
        {
          key: 'today',
          label: 'Today',
          items: [buildJob({ id: 'job-1' })],
        },
      ],
    })

    expect(screen.getByTestId('job-assets-list').className.split(' ')).toEqual(
      expect.arrayContaining([
        'min-h-0',
        'flex-1',
        'h-full',
        'overflow-y-auto',
        'pb-4',
      ]),
    )
  })

  it('emits viewItem on preview-click for completed jobs with preview', async () => {
    const job = buildJob()
    const onViewItem = vi.fn()
    const { user } = renderJobAssetsList({ jobs: [job], onViewItem })

    await user.click(screen.getByTestId('preview-trigger'))

    expect(onViewItem).toHaveBeenCalledWith(job)
  })

  it('uses thumbnail preview URLs for completed image rows', () => {
    const preview = createPreviewOutput('job-1.png')
    const job = buildJob({
      taskRef: createTaskRef(preview),
    })
    const { container } = renderJobAssetsList({ jobs: [job] })

    const stubRoot = container.querySelector('.assets-list-item-stub')!
    expect(stubRoot.getAttribute('data-preview-url')).toBe(preview.previewUrl)
    expect(stubRoot.getAttribute('data-preview-url')).not.toBe(preview.url)
  })

  it('emits viewItem on double-click for completed jobs with preview', async () => {
    const job = buildJob()
    const onViewItem = vi.fn()
    const { container, user } = renderJobAssetsList({ jobs: [job], onViewItem })

    const stubRoot = container.querySelector('.assets-list-item-stub')!
    await user.dblClick(stubRoot)

    expect(onViewItem).toHaveBeenCalledWith(job)
  })

  it('emits viewItem on double-click for completed video jobs without icon image', async () => {
    const job = buildJob({
      iconImageUrl: undefined,
      taskRef: createTaskRef(createPreviewOutput('job-1.webm', 'video')),
    })
    const onViewItem = vi.fn()
    const { container, user } = renderJobAssetsList({ jobs: [job], onViewItem })

    const stubRoot = container.querySelector('.assets-list-item-stub')!
    expect(stubRoot.getAttribute('data-preview-url')).toBe(
      '/api/view/job-1.webm',
    )
    expect(stubRoot.getAttribute('data-is-video')).toBe('true')

    await user.dblClick(stubRoot)

    expect(onViewItem).toHaveBeenCalledWith(job)
  })

  it('emits viewItem on icon click for completed 3D jobs without preview tile', async () => {
    const job = buildJob({
      iconImageUrl: undefined,
      taskRef: createTaskRef(createPreviewOutput('job-1.glb', 'model')),
    })
    const onViewItem = vi.fn()
    const { container, user } = renderJobAssetsList({ jobs: [job], onViewItem })

    const icon = container.querySelector('.assets-list-item-stub i')!
    await user.click(icon)

    expect(onViewItem).toHaveBeenCalledWith(job)
  })

  it('does not emit viewItem on double-click for non-completed jobs', async () => {
    const job = buildJob({
      state: 'running',
      taskRef: createTaskRef(createPreviewOutput('job-1.png')),
    })
    const onViewItem = vi.fn()
    const { container, user } = renderJobAssetsList({ jobs: [job], onViewItem })

    const stubRoot = container.querySelector('.assets-list-item-stub')!
    await user.dblClick(stubRoot)

    expect(onViewItem).not.toHaveBeenCalled()
  })

  it('emits viewItem from the View button for completed jobs without preview output', async () => {
    const job = buildJob({
      iconImageUrl: undefined,
      taskRef: createTaskRef(),
    })
    const onViewItem = vi.fn()
    const { container } = renderJobAssetsList({ jobs: [job], onViewItem })

    const jobRow = container.querySelector(`[data-job-id="${job.id}"]`)!
    await fireEvent.mouseEnter(jobRow)

    await fireEvent.click(screen.getByText('View'))
    await nextTick()

    expect(onViewItem).toHaveBeenCalledWith(job)
  })

  it('shows and hides the job details popover with hover delays', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false })
    const job = buildJob()
    const { container } = renderJobAssetsList({ jobs: [job] })

    const jobRow = container.querySelector(`[data-job-id="${job.id}"]`)!

    await fireEvent.mouseEnter(jobRow)
    await vi.advanceTimersByTimeAsync(199)
    await nextTick()
    expect(screen.queryByTestId('job-details')).not.toBeInTheDocument()

    await vi.advanceTimersByTimeAsync(1)
    await nextTick()

    const popoverStub = screen.getByTestId('job-details')
    expect(popoverStub).toBeInTheDocument()
    expect(popoverStub.getAttribute('data-job-id')).toBe(job.id)
    expect(popoverStub.getAttribute('data-workflow-id')).toBe('workflow-1')

    await fireEvent.mouseLeave(jobRow)
    await vi.advanceTimersByTimeAsync(149)
    await nextTick()
    expect(screen.getByTestId('job-details')).toBeInTheDocument()

    await vi.advanceTimersByTimeAsync(1)
    await nextTick()
    expect(screen.queryByTestId('job-details')).not.toBeInTheDocument()
  })

  it('keeps the job details popover open while hovering the popover', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false })
    const job = buildJob()
    const { container } = renderJobAssetsList({ jobs: [job] })

    const jobRow = container.querySelector(`[data-job-id="${job.id}"]`)!

    await fireEvent.mouseEnter(jobRow)
    await vi.advanceTimersByTimeAsync(200)
    await nextTick()

    await fireEvent.mouseLeave(jobRow)
    await vi.advanceTimersByTimeAsync(100)
    await nextTick()

    const popoverWrapper = screen.getByTestId('queue-job-details-popover')
    expect(popoverWrapper).toBeInTheDocument()

    await fireEvent.mouseEnter(popoverWrapper)
    await vi.advanceTimersByTimeAsync(100)
    await nextTick()
    expect(screen.getByTestId('job-details')).toBeInTheDocument()

    await fireEvent.mouseLeave(popoverWrapper)
    await vi.advanceTimersByTimeAsync(149)
    await nextTick()
    expect(screen.getByTestId('job-details')).toBeInTheDocument()

    await vi.advanceTimersByTimeAsync(1)
    await nextTick()
    expect(screen.queryByTestId('job-details')).not.toBeInTheDocument()
  })

  it.for([
    { rowX: 20, side: 'right' },
    { rowX: 860, side: 'left' },
  ])('places the popover $side of a row at x=$rowX', async ({ rowX, side }) => {
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(
      1024,
    )
    vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(
      768,
    )
    const job = buildJob()
    const { container } = renderJobAssetsList({ jobs: [job] })

    const jobRow = container.querySelector(`[data-job-id="${job.id}"]`)!
    const measureRow = vi
      .spyOn(jobRow, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(rowX, 30, 160, 48))

    await fireEvent.mouseEnter(jobRow)
    await vi.advanceTimersByTimeAsync(200)
    await nextTick()

    const popover = screen.getByTestId('queue-job-details-popover')
    expect(popover).toHaveAttribute('data-state', 'open')
    expect(popover).toHaveAttribute('data-side', side)
    expect(popover).toHaveAttribute('data-align', 'start')
    expect(measureRow).toHaveBeenCalled()
  })

  it('clears the previous popover when hovering a new row briefly and leaving the list', async () => {
    const firstJob = buildJob({ id: 'job-1' })
    const secondJob = buildJob({ id: 'job-2', title: 'Job 2' })
    const { container } = renderJobAssetsList({
      jobs: [firstJob, secondJob],
    })

    const firstRow = container.querySelector('[data-job-id="job-1"]')!
    const secondRow = container.querySelector('[data-job-id="job-2"]')!

    await fireEvent.mouseEnter(firstRow)
    await vi.advanceTimersByTimeAsync(200)
    await nextTick()
    const popoverJobId = screen
      .getByTestId('job-details')
      .getAttribute('data-job-id')
    expect(popoverJobId).toBe('job-1')

    await fireEvent.mouseLeave(firstRow)
    await fireEvent.mouseEnter(secondRow)
    await vi.advanceTimersByTimeAsync(100)
    await nextTick()
    await fireEvent.mouseLeave(secondRow)

    await vi.advanceTimersByTimeAsync(150)
    await nextTick()
    expect(screen.queryByTestId('job-details')).not.toBeInTheDocument()
  })

  it('updates the visible popover without closing when hovering another row', async () => {
    const firstJob = buildJob({ id: 'job-1' })
    const secondJob = buildJob({ id: 'job-2', title: 'Job 2' })
    const { container } = renderJobAssetsList({
      jobs: [firstJob, secondJob],
    })

    const firstRow = container.querySelector('[data-job-id="job-1"]')!
    const secondRow = container.querySelector('[data-job-id="job-2"]')!

    await fireEvent.mouseEnter(firstRow)
    await vi.advanceTimersByTimeAsync(200)
    await nextTick()
    const firstPopoverJobId = screen
      .getByTestId('job-details')
      .getAttribute('data-job-id')
    expect(firstPopoverJobId).toBe('job-1')

    await fireEvent.mouseLeave(firstRow)
    await fireEvent.mouseEnter(secondRow)
    await nextTick()

    expect(screen.getByTestId('job-details').getAttribute('data-job-id')).toBe(
      'job-2',
    )

    await vi.advanceTimersByTimeAsync(200)
    await nextTick()
    expect(screen.getByTestId('job-details').getAttribute('data-job-id')).toBe(
      'job-2',
    )
  })

  it('does not show details if the hovered row disappears before the show delay ends', async () => {
    const job = buildJob()
    const { container, rerender } = renderJobAssetsList({ jobs: [job] })

    const jobRow = container.querySelector(`[data-job-id="${job.id}"]`)!

    await fireEvent.mouseEnter(jobRow)
    await rerender({ displayedJobGroups: [] })
    await nextTick()

    await vi.advanceTimersByTimeAsync(200)
    await nextTick()

    expect(screen.queryByTestId('job-details')).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  describe('touch devices', () => {
    function stubTouchDevice() {
      vi.spyOn(window, 'matchMedia').mockImplementation(
        (query) =>
          ({
            matches: query === '(hover: none)',
            media: query,
            onchange: null,
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
            addListener: vi.fn(),
            removeListener: vi.fn(),
            dispatchEvent: vi.fn(),
          }) as MediaQueryList,
      )
    }

    it('shows action buttons without hover and opens details', async () => {
      stubTouchDevice()
      const job = buildJob()
      const { user } = renderJobAssetsList({ jobs: [job] })

      expect(screen.getByRole('button', { name: 'Details' })).toBeVisible()
      expect(screen.getByRole('button', { name: 'More' })).toBeVisible()

      await user.click(screen.getByRole('button', { name: 'Details' }))

      const details = await screen.findByTestId('job-details')
      expect(details).toHaveAttribute('data-job-id', job.id)
      expect(details).toHaveAttribute('data-workflow-id', 'workflow-1')

      await user.click(screen.getByRole('button', { name: 'Close' }))
      expect(screen.queryByTestId('job-details')).not.toBeInTheDocument()
    })

    it('keeps the hover details popover closed on touch', async () => {
      stubTouchDevice()
      const job = buildJob()
      const { container } = renderJobAssetsList({ jobs: [job] })

      vi.useFakeTimers({ shouldAdvanceTime: false })
      await fireEvent.mouseEnter(
        container.querySelector(`[data-job-id="${job.id}"]`)!,
      )
      await vi.advanceTimersByTimeAsync(200)
      await nextTick()

      expect(screen.queryByTestId('job-details')).not.toBeInTheDocument()
      vi.useRealTimers()
    })

    it('closes the touch details dialog when its job leaves the list', async () => {
      stubTouchDevice()
      const job = buildJob()
      const { user, rerender } = renderJobAssetsList({ jobs: [job] })

      await user.click(screen.getByRole('button', { name: 'Details' }))
      expect(await screen.findByTestId('job-details')).toBeInTheDocument()

      await rerender({ displayedJobGroups: [] })
      await nextTick()

      expect(screen.queryByTestId('job-details')).not.toBeInTheDocument()
      expect(screen.getByTestId('job-details-dialog')).toHaveAttribute(
        'data-state',
        'closed',
      )
    })

    it('keeps Resume available for resumable held jobs on touch', async () => {
      stubTouchDevice()
      const job = buildJob({
        id: 'held-1',
        state: 'held',
        canResume: true,
        taskRef: createTaskRef(),
      })
      const onResumeItem = vi.fn()
      const { user } = renderJobAssetsList({
        jobs: [job],
        onResumeItem,
        heldJobActions: true,
      })

      await user.click(screen.getByRole('button', { name: 'Resume' }))

      expect(onResumeItem).toHaveBeenCalledWith(job)
    })

    it('keeps View available for completed jobs without a preview on touch', async () => {
      stubTouchDevice()
      const job = buildJob({
        iconImageUrl: undefined,
        taskRef: createTaskRef(),
      })
      const onViewItem = vi.fn()
      const { user } = renderJobAssetsList({ jobs: [job], onViewItem })

      await user.click(screen.getByRole('button', { name: 'View' }))

      expect(onViewItem).toHaveBeenCalledWith(job)
    })
  })

  describe('budget-held rows', () => {
    const heldJob = (overrides: Partial<TestJobListItem> = {}) =>
      buildJob({
        id: 'held-1',
        title: 'On hold',
        meta: 'Budget used up',
        state: 'held',
        taskRef: createTaskRef(),
        ...overrides,
      })

    async function hoverRow(container: Element, jobId: string) {
      await fireEvent.mouseEnter(
        container.querySelector(`[data-job-id="${jobId}"]`)!,
      )
    }

    it('offers Resume on hover for a held job the server lets the caller resume', async () => {
      const job = heldJob({ canResume: true })
      const onResumeItem = vi.fn()
      const { container, user } = renderJobAssetsList({
        jobs: [job],
        onResumeItem,
        heldJobActions: true,
      })

      await hoverRow(container, job.id)
      await user.click(screen.getByRole('button', { name: 'Resume' }))

      expect(onResumeItem).toHaveBeenCalledWith(job)
    })

    it('offers a checkbox for cancelling but no Resume when the server says the caller cannot resume', async () => {
      const job = heldJob({ canResume: false })
      const { container } = renderJobAssetsList({
        jobs: [job],
        heldJobActions: true,
      })

      await hoverRow(container, job.id)

      expect(
        screen.queryByRole('button', { name: 'Resume' }),
      ).not.toBeInTheDocument()
      expect(
        screen.getByRole('checkbox', { name: 'Select job' }),
      ).toBeInTheDocument()
    })

    it('adds and removes a resumable held job from the selection', async () => {
      const onUpdateSelectedJobIds = vi.fn()
      const { user, rerender } = renderJobAssetsList({
        jobs: [heldJob({ canResume: true })],
        selectedJobIds: ['other'],
        onUpdateSelectedJobIds,
        heldJobActions: true,
      })

      await user.click(screen.getByRole('checkbox', { name: 'Select job' }))
      expect(onUpdateSelectedJobIds).toHaveBeenLastCalledWith([
        'other',
        'held-1',
      ])

      await rerender({ selectedJobIds: ['other', 'held-1'] })
      await user.click(screen.getByRole('checkbox', { name: 'Select job' }))
      expect(onUpdateSelectedJobIds).toHaveBeenLastCalledWith(['other'])
    })

    it.for([
      { caller: 'Job History, which wires no held-job actions', props: {} },
      {
        caller: 'the queue overlay with budget hard caps off',
        props: { heldJobActions: false },
      },
    ])(
      'shows neither Resume nor a checkbox on a resumable held row for $caller',
      async ({ props }) => {
        const job = heldJob({ canResume: true })
        const { container } = renderJobAssetsList({ jobs: [job], ...props })

        await hoverRow(container, job.id)

        expect(
          screen.queryByRole('button', { name: 'Resume' }),
        ).not.toBeInTheDocument()
        expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
      },
    )
  })

  describe('project per-job permissions', () => {
    async function hoverRow(container: Element, jobId: string) {
      await fireEvent.mouseEnter(
        container.querySelector(`[data-job-id="${jobId}"]`)!,
      )
    }

    it.for([
      [
        'editor on own running job',
        listProjectsByRole.editor,
        'proj-studio',
        'running',
        { can_cancel: true, can_delete: true },
        'Cancel',
        true,
      ],
      [
        'editor on another member running job',
        listProjectsByRole.editor,
        'proj-studio',
        'running',
        { can_cancel: false, can_delete: false },
        'Cancel',
        false,
      ],
      [
        'project admin on another member running job',
        listProjectsByRole.projectAdmin,
        'proj-studio',
        'running',
        { can_cancel: true, can_delete: false },
        'Cancel',
        true,
      ],
      [
        'editor on own failed job',
        listProjectsByRole.editor,
        'proj-studio',
        'failed',
        { can_cancel: true, can_delete: true },
        'Delete',
        true,
      ],
      [
        'editor on another member failed job',
        listProjectsByRole.editor,
        'proj-studio',
        'failed',
        { can_cancel: false, can_delete: false },
        'Delete',
        false,
      ],
      [
        'projects off honors explicit can_cancel false',
        null,
        null,
        'running',
        { can_cancel: false, can_delete: false },
        'Cancel',
        false,
      ],
      [
        'projects off defaults to true when can_cancel is absent',
        null,
        null,
        'running',
        {},
        'Cancel',
        true,
      ],
    ] as const)(
      'gates row action button for %s',
      async ([, response, projectId, state, jobFlags, label, expected]) => {
        try {
          if (response) {
            vi.spyOn(projectsApi, 'list').mockResolvedValueOnce(response)
            const store = useProjectsStore()
            await store.load()
            store.select(projectId)
          }
          const job = buildJob({
            id: 'perm-job',
            state,
            taskRef: { job: jobFlags },
          })
          const { container } = renderJobAssetsList({ jobs: [job] })

          await hoverRow(container, job.id)

          const button = screen.queryByRole('button', { name: label })
          expect(button !== null).toBe(expected)
        } finally {
          setSelectedProjectId(undefined)
        }
      },
    )

    it.for([
      [
        'editor on own held job',
        listProjectsByRole.editor,
        { can_cancel: true },
        true,
      ],
      [
        'editor on another member held job',
        listProjectsByRole.editor,
        { can_cancel: false },
        false,
      ],
      [
        'runner with can_cancel_runs false even when job can_cancel is true',
        listProjectsByRole.runner,
        { can_cancel: true },
        false,
      ],
    ] as const)(
      'gates held-job selection checkbox for %s',
      async ([, response, jobFlags, expected]) => {
        try {
          vi.spyOn(projectsApi, 'list').mockResolvedValueOnce(response)
          const store = useProjectsStore()
          await store.load()
          store.select('proj-studio')
          const job = buildJob({
            id: 'held-perm',
            state: 'held',
            taskRef: { job: jobFlags },
          })
          renderJobAssetsList({ jobs: [job], heldJobActions: true })

          const checkbox = screen.queryByRole('checkbox', {
            name: 'Select job',
          })
          expect(checkbox !== null).toBe(expected)
        } finally {
          setSelectedProjectId(undefined)
        }
      },
    )
  })
})
