import { TaskItemImpl } from '@comfyorg/api-client/jobs/taskItem'
import type { HeldJobsResumeOutcome } from '@comfyorg/api-client/resumeHeldJobs'
import { setTelemetryRegistry } from '@comfyorg/telemetry'
import { TelemetryRegistry } from '@comfyorg/telemetry/TelemetryRegistry'
import userEvent from '@testing-library/user-event'
import { fireEvent, render, screen, waitFor } from '@testing-library/vue'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { computed, defineComponent, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import enMessages from '@/locales/en/main.json' with { type: 'json' }
import type {
  JobGroup,
  JobListItem,
} from '@/platform/queue/presentation/queueDisplay'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'

vi.mock<unknown>(import('@/platform/queue/composables/useJobMenu'), () => ({
  useJobMenu: () => ({
    jobMenuEntries: computed(() => [{ label: 'Inspect' }]),
  }),
}))

vi.mock(import('@/platform/distribution/types'), () => ({
  isCloud: true,
}))
vi.mock(import('@/composables/useErrorHandling'))
vi.mock(import('@/composables/useFeatureFlags'))

const heldJobActions = vi.hoisted(() => ({
  resumeJobs:
    vi.fn<
      (
        jobIds: string[],
        source: 'row' | 'selected' | 'all',
      ) => Promise<HeldJobsResumeOutcome | undefined>
    >(),
  cancelJobs: vi.fn<(jobIds: string[]) => Promise<string[]>>(),
  clearResult: vi.fn<() => void>(),
}))
const lastResult = ref<{
  resumed: number
  stillHeld: number
  reasons: string[]
} | null>(null)
vi.mock(import('@/platform/queue/composables/useHeldJobResume'), () => ({
  useHeldJobResume: () => ({
    ...heldJobActions,
    lastResult: computed(() => lastResult.value),
  }),
}))

import QueueOverlayExpanded from '@/platform/queue/components/QueueOverlayExpanded.vue'

const QueueOverlayHeaderStub = {
  template: '<div />',
}

const JobFiltersBarStub = defineComponent({
  props: { hasHeldJobs: { type: Boolean, default: false } },
  emits: ['update:selectedJobTab'],
  template: `
    <div data-testid="job-filters-bar-stub" :data-has-held-jobs="String(hasHeldJobs)">
      <button data-testid="stub-tab-on-hold" @click="$emit('update:selectedJobTab', 'OnHold')" />
      <button data-testid="stub-tab-completed" @click="$emit('update:selectedJobTab', 'Completed')" />
    </div>
  `,
})

const testJob: JobListItem = {
  id: 'job-1',
  title: 'Job 1',
  meta: 'meta',
  state: 'pending',
}
const secondJob = { ...testJob, id: 'job-2', title: 'Job 2' }

const JobAssetsListStub = defineComponent({
  name: 'JobAssetsList',
  props: {
    heldJobActions: { type: Boolean, default: false },
    reserveSelectionBarSpace: { type: Boolean, default: false },
  },
  setup(_, { emit }) {
    return {
      testJob,
      secondJob,
      triggerCancel: () => emit('cancel-item', testJob),
      triggerDelete: () => emit('delete-item', testJob),
      triggerView: () => emit('view-item', testJob),
      triggerMenu: (item: JobListItem, event: Event) =>
        emit('menu', item, event),
      selectHeld: () =>
        emit('update:selectedJobIds', ['held-1', 'held-2', 'gone']),
      selectFrozen: () => emit('update:selectedJobIds', ['held-1', 'frozen-1']),
      selectOnlyFrozen: () => emit('update:selectedJobIds', ['frozen-1']),
    }
  },
  template: `
    <div
      class="job-assets-list-stub"
      data-testid="job-assets-list-stub"
      :data-held-job-actions="String(heldJobActions)"
      :data-reserve-selection-bar-space="String(reserveSelectionBarSpace)"
    >
      <button data-testid="stub-cancel" @click="triggerCancel()" />
      <button data-testid="stub-delete" @click="triggerDelete()" />
      <button data-testid="stub-view" @click="triggerView()" />
      <button data-testid="stub-menu-first" @click="triggerMenu(testJob, $event)" />
      <button data-testid="stub-menu-second" @click="triggerMenu(secondJob, $event)" />
      <button data-testid="stub-menu-context" @contextmenu="triggerMenu(testJob, $event)" />
      <button data-testid="stub-select-held" @click="selectHeld()" />
      <button data-testid="stub-select-frozen" @click="selectFrozen()" />
      <button data-testid="stub-select-only-frozen" @click="selectOnlyFrozen()" />
    </div>
  `,
})

const defaultProps = {
  headerTitle: 'Jobs',
  queuedCount: 1,
  selectedJobTab: 'All' as const,
  selectedWorkflowFilter: 'all' as const,
  selectedSortMode: 'mostRecent' as const,
  displayedJobGroups: [],
  hasFailedJobs: false,
}

const stubs = {
  QueueOverlayHeader: QueueOverlayHeaderStub,
  JobFiltersBar: JobFiltersBarStub,
  JobAssetsList: JobAssetsListStub,
}

const global = {
  stubs,
  plugins: [
    createI18n({
      legacy: false,
      locale: 'en',
      messages: { en: enMessages },
    }),
  ],
}

describe('QueueOverlayExpanded', () => {
  it('renders JobAssetsList', () => {
    const { container } = render(QueueOverlayExpanded, {
      props: defaultProps,
      global,
    })
    // oxlint-disable-next-line testing-library/no-container, testing-library/no-node-access
    expect(container.querySelector('.job-assets-list-stub')).toBeTruthy()
  })

  it('re-emits list item actions from JobAssetsList', async () => {
    const user = userEvent.setup()
    const onCancelItem = vi.fn<(item: JobListItem) => void>()
    const onDeleteItem = vi.fn<(item: JobListItem) => void>()
    const onViewItem = vi.fn<(item: JobListItem) => void>()

    render(QueueOverlayExpanded, {
      props: { ...defaultProps, onCancelItem, onDeleteItem, onViewItem },
      global,
    })

    await user.click(screen.getByTestId('stub-cancel'))
    await user.click(screen.getByTestId('stub-delete'))
    await user.click(screen.getByTestId('stub-view'))

    expect(onCancelItem).toHaveBeenCalledWith(testJob)
    expect(onDeleteItem).toHaveBeenCalledWith(testJob)
    expect(onViewItem).toHaveBeenCalledWith(testJob)
  })

  it('toggles the same clicked job and reopens for another job or right click', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    render(QueueOverlayExpanded, {
      props: defaultProps,
      global,
    })
    const menuClosed = () =>
      waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())

    await user.click(screen.getByTestId('stub-menu-first'))
    expect(
      await screen.findByRole('menuitem', { name: 'Inspect' }),
    ).toBeVisible()

    await user.click(screen.getByTestId('stub-menu-first'))
    await menuClosed()

    await user.click(screen.getByTestId('stub-menu-second'))
    expect(await screen.findByRole('menu')).toBeVisible()

    await fireEvent.contextMenu(screen.getByTestId('stub-menu-context'))
    expect(await screen.findByRole('menu')).toBeVisible()
  })

  describe('held job selection', () => {
    const heldGroups: JobGroup[] = [
      {
        key: 'today',
        label: 'Today',
        items: [
          ...['held-1', 'held-2'].map((id) => ({
            id,
            title: 'On hold',
            meta: 'Budget used up',
            state: 'held' as const,
            canResume: true,
          })),
          {
            id: 'frozen-1',
            title: 'On hold',
            meta: 'Budget used up',
            state: 'held',
            canResume: false,
          },
        ],
      },
    ]

    beforeEach(() => {
      vi.mocked(useFeatureFlags().flags).workspaceBudgetsHardCapsEnabled = true
    })

    function renderWithSelection() {
      const user = userEvent.setup()
      render(QueueOverlayExpanded, {
        props: { ...defaultProps, displayedJobGroups: heldGroups },
        global,
      })
      return user
    }

    it('wires held-job actions into the list when budget hard caps are on', () => {
      renderWithSelection()

      expect(screen.getByTestId('job-assets-list-stub')).toHaveAttribute(
        'data-held-job-actions',
        'true',
      )
    })

    it('wires no held-job actions and shows no selection bar when budget hard caps are off', async () => {
      vi.mocked(useFeatureFlags().flags).workspaceBudgetsHardCapsEnabled = false
      const user = renderWithSelection()

      await user.click(screen.getByTestId('stub-select-held'))

      expect(screen.getByTestId('job-assets-list-stub')).toHaveAttribute(
        'data-held-job-actions',
        'false',
      )
      expect(
        screen.queryByTestId('held-job-selection-bar'),
      ).not.toBeInTheDocument()
      expect(heldJobActions.resumeJobs).not.toHaveBeenCalled()
      expect(heldJobActions.cancelJobs).not.toHaveBeenCalled()
    })

    it('shows no selection bar until a held job is selected', () => {
      renderWithSelection()

      expect(
        screen.queryByRole('button', { name: 'Resume selected' }),
      ).not.toBeInTheDocument()
    })

    it('makes the list leave room for the selection bar only while it is shown', async () => {
      const user = renderWithSelection()
      const list = screen.getByTestId('job-assets-list-stub')

      expect(list).toHaveAttribute('data-reserve-selection-bar-space', 'false')
      await user.click(screen.getByTestId('stub-select-held'))
      expect(list).toHaveAttribute('data-reserve-selection-bar-space', 'true')
      await user.click(screen.getByRole('button', { name: 'Deselect all' }))
      expect(list).toHaveAttribute('data-reserve-selection-bar-space', 'false')
    })

    it('resumes the selected rows that are still resumable and clears the selection', async () => {
      heldJobActions.resumeJobs.mockResolvedValue({
        ok: true,
        resumed: ['held-1', 'held-2'],
        not_resumed: [],
      })
      const user = renderWithSelection()

      await user.click(screen.getByTestId('stub-select-held'))
      expect(screen.getByText('2 selected')).toBeVisible()
      await user.click(screen.getByRole('button', { name: 'Resume selected' }))

      expect(heldJobActions.resumeJobs).toHaveBeenCalledWith(
        ['held-1', 'held-2'],
        'selected',
      )
      expect(screen.queryByText('2 selected')).not.toBeInTheDocument()
    })

    it('keeps the rows the server left on hold selected', async () => {
      heldJobActions.resumeJobs.mockResolvedValue({
        ok: true,
        resumed: ['held-1'],
        not_resumed: [{ job_id: 'held-2', reason: 'no_free_slot' }],
      })
      const user = renderWithSelection()

      await user.click(screen.getByTestId('stub-select-held'))
      await user.click(screen.getByRole('button', { name: 'Resume selected' }))

      expect(await screen.findByText('1 selected')).toBeVisible()
    })

    it('cancels the selected rows from the bar and clears them', async () => {
      heldJobActions.cancelJobs.mockResolvedValue(['held-1', 'held-2'])
      const user = renderWithSelection()

      await user.click(screen.getByTestId('stub-select-held'))
      await user.click(screen.getByRole('button', { name: 'Cancel job' }))

      expect(heldJobActions.cancelJobs).toHaveBeenCalledWith([
        'held-1',
        'held-2',
      ])
      expect(
        screen.queryByTestId('held-job-selection-bar'),
      ).not.toBeInTheDocument()
    })

    it('cancels every selected held row but resumes only those the server lets the caller resume', async () => {
      const user = renderWithSelection()

      await user.click(screen.getByTestId('stub-select-frozen'))
      expect(screen.getByText('2 selected')).toBeVisible()
      await user.click(screen.getByRole('button', { name: 'Resume selected' }))
      await user.click(screen.getByRole('button', { name: 'Cancel job' }))

      expect(heldJobActions.resumeJobs).toHaveBeenCalledWith(
        ['held-1'],
        'selected',
      )
      expect(heldJobActions.cancelJobs).toHaveBeenCalledWith([
        'held-1',
        'frozen-1',
      ])
    })

    it('disables Resume when no selected row can be resumed', async () => {
      const user = renderWithSelection()

      await user.click(screen.getByTestId('stub-select-only-frozen'))

      expect(
        screen.getByRole('button', { name: 'Resume selected' }),
      ).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Cancel job' })).toBeEnabled()
    })

    it('keeps the rows that failed to cancel selected', async () => {
      heldJobActions.cancelJobs.mockResolvedValue(['held-1'])
      const user = renderWithSelection()

      await user.click(screen.getByTestId('stub-select-held'))
      await user.click(screen.getByRole('button', { name: 'Cancel job' }))

      expect(await screen.findByText('1 selected')).toBeVisible()
    })

    it('hides the selection bar and does not reserve space for it when the viewer cannot cancel queue', async () => {
      onTestFinished(() => setSelectedProjectId(undefined))
      vi.spyOn(projectsApi, 'list').mockResolvedValueOnce(
        listProjectsByRole.viewer,
      )
      const projectsStore = useProjectsStore()
      await projectsStore.load()
      projectsStore.select('proj-studio')

      const user = renderWithSelection()
      await user.click(screen.getByTestId('stub-select-held'))

      expect(
        screen.queryByTestId('held-job-selection-bar'),
      ).not.toBeInTheDocument()
      expect(screen.getByTestId('job-assets-list-stub')).toHaveAttribute(
        'data-reserve-selection-bar-space',
        'false',
      )
    })
  })

  describe('held jobs card', () => {
    const heldItem = (id: string, canResume: boolean): JobListItem => ({
      id,
      title: 'On hold',
      meta: 'Budget used up',
      state: 'held',
      canResume,
    })
    const DISMISSED_KEY = 'Comfy.Queue.DismissedHeldJobIds'
    const groupsOf = (items: JobListItem[]): JobGroup[] => [
      { key: 'today', label: 'Today', items: [testJob, ...items] },
    ]

    function renderCard(items: JobListItem[]) {
      const user = userEvent.setup()
      const view = render(QueueOverlayExpanded, {
        props: { ...defaultProps, displayedJobGroups: groupsOf(items) },
        global,
      })
      return { user, ...view }
    }

    beforeEach(() => {
      localStorage.clear()
      lastResult.value = null
      heldJobActions.resumeJobs.mockClear()
      heldJobActions.clearResult.mockReset()
      vi.mocked(useFeatureFlags().flags).workspaceBudgetsHardCapsEnabled = true
    })

    describe('when budget hard caps are off', () => {
      beforeEach(() => {
        vi.mocked(useFeatureFlags().flags).workspaceBudgetsHardCapsEnabled =
          false
      })

      it('shows no held card and no mixed result', () => {
        lastResult.value = { resumed: 1, stillHeld: 1, reasons: [] }
        renderCard([heldItem('held-1', true)])

        expect(screen.queryByTestId('held-jobs-card')).not.toBeInTheDocument()
        expect(screen.queryByText(/resumed/)).not.toBeInTheDocument()
      })

      it('hides the On hold tab even when held jobs are present', () => {
        render(QueueOverlayExpanded, {
          props: {
            ...defaultProps,
            hasHeldJobs: true,
            displayedJobGroups: groupsOf([heldItem('held-1', true)]),
          },
          global,
        })

        expect(screen.getByTestId('job-filters-bar-stub')).toHaveAttribute(
          'data-has-held-jobs',
          'false',
        )
      })

      it('never creates the dismissed held jobs storage', () => {
        renderCard([heldItem('held-1', true)])

        expect(localStorage.getItem(DISMISSED_KEY)).toBeNull()
      })
    })

    it('shows the On hold tab when budget hard caps are on and jobs are held', () => {
      render(QueueOverlayExpanded, {
        props: {
          ...defaultProps,
          hasHeldJobs: true,
          displayedJobGroups: groupsOf([heldItem('held-1', true)]),
        },
        global,
      })

      expect(screen.getByTestId('job-filters-bar-stub')).toHaveAttribute(
        'data-has-held-jobs',
        'true',
      )
    })

    it('creates the dismissed held jobs storage when budget hard caps are on', () => {
      renderCard([heldItem('held-1', true)])

      expect(localStorage.getItem(DISMISSED_KEY)).toBe('[]')
    })

    it('shows no card when no held job is shown', () => {
      renderCard([])

      expect(screen.queryByTestId('held-jobs-card')).not.toBeInTheDocument()
    })

    it('counts the held jobs and resumes only the resumable ones with Resume all', async () => {
      const { user } = renderCard([
        heldItem('held-1', true),
        heldItem('held-2', false),
        heldItem('held-3', true),
      ])

      expect(screen.getByText('3 jobs on hold')).toBeVisible()
      expect(
        screen.getByText(
          "Held jobs don't start on their own, even after a budget is raised or a new month starts. Resume them when you're ready.",
        ),
      ).toBeVisible()
      await user.click(screen.getByRole('button', { name: 'Resume all' }))

      expect(heldJobActions.resumeJobs).toHaveBeenCalledWith(
        ['held-1', 'held-3'],
        'all',
      )
    })

    it('tells the caller to contact an owner when no held job can be resumed', () => {
      renderCard([heldItem('held-1', false)])

      expect(screen.getByText('1 job on hold')).toBeVisible()
      expect(
        screen.getByText(
          "Held jobs don't start on their own. Contact a workspace owner to resume them.",
        ),
      ).toBeVisible()
      expect(
        screen.queryByRole('button', { name: 'Resume all' }),
      ).not.toBeInTheDocument()
    })

    it('stays dismissed until a new job is held, across remounts', async () => {
      const { user, rerender, unmount } = renderCard([
        heldItem('held-1', true),
        heldItem('held-2', true),
      ])

      await user.click(screen.getByRole('button', { name: 'Dismiss' }))
      expect(screen.queryByTestId('held-jobs-card')).not.toBeInTheDocument()
      expect(heldJobActions.clearResult).toHaveBeenCalled()

      await rerender({
        displayedJobGroups: groupsOf([heldItem('held-1', true)]),
      })
      expect(screen.queryByTestId('held-jobs-card')).not.toBeInTheDocument()

      unmount()
      renderCard([heldItem('held-1', true)])
      expect(screen.queryByTestId('held-jobs-card')).not.toBeInTheDocument()
    })

    it('comes back after a dismiss when a new job is held', async () => {
      const { user, rerender } = renderCard([heldItem('held-1', true)])

      await user.click(screen.getByRole('button', { name: 'Dismiss' }))
      expect(screen.queryByTestId('held-jobs-card')).not.toBeInTheDocument()

      await rerender({
        displayedJobGroups: groupsOf([
          heldItem('held-1', true),
          heldItem('held-2', true),
        ]),
      })
      expect(screen.getByText('2 jobs on hold')).toBeVisible()
    })

    it('dismisses a resume result without hiding a job held behind it', async () => {
      lastResult.value = { resumed: 1, stillHeld: 0, reasons: [] }
      heldJobActions.clearResult.mockImplementation(() => {
        lastResult.value = null
      })
      const { user } = renderCard([heldItem('held-new', true)])
      expect(screen.getByText('1 job resumed.')).toBeVisible()

      await user.click(screen.getByRole('button', { name: 'Dismiss' }))

      expect(screen.getByText('1 job on hold')).toBeVisible()
    })

    it('shows the mixed result title after a resume', () => {
      lastResult.value = { resumed: 2, stillHeld: 1, reasons: [] }
      renderCard([heldItem('held-3', true)])

      expect(
        screen.getByText('2 jobs resumed. 1 is still on hold.'),
      ).toBeVisible()
      expect(
        screen.queryByText(/Held jobs don't start on their own/),
      ).not.toBeInTheDocument()
    })

    it('says why jobs are still on hold after a resume', () => {
      lastResult.value = {
        resumed: 4,
        stillHeld: 91,
        reasons: [
          'Budget used up',
          'Too many jobs are running at once. Resume again when a running job finishes.',
        ],
      }
      renderCard([heldItem('held-5', true)])

      expect(
        screen.getByText('4 jobs resumed. 91 are still on hold.'),
      ).toBeVisible()
      expect(screen.getByText('Budget used up')).toBeVisible()
      expect(
        screen.getByText(
          'Too many jobs are running at once. Resume again when a running job finishes.',
        ),
      ).toBeVisible()
    })

    it('drops the reasons once no job is still on hold', () => {
      lastResult.value = {
        resumed: 1,
        stillHeld: 0,
        reasons: [
          'Too many jobs are running at once. Resume again when a running job finishes.',
        ],
      }
      renderCard([])

      expect(
        screen.queryByText(/Too many jobs are running at once/),
      ).not.toBeInTheDocument()
    })

    it('shows the result even when every job moved', () => {
      lastResult.value = { resumed: 1, stillHeld: 0, reasons: [] }
      renderCard([])

      expect(screen.getByText('1 job resumed.')).toBeVisible()
    })
  })

  describe('held jobs telemetry', () => {
    const heldWithReason = (id: string, reason: string): JobListItem => ({
      id,
      title: 'On hold',
      meta: '',
      state: 'held',
      canResume: true,
      taskRef: new TaskItemImpl({
        id,
        status: 'held_budget',
        create_time: 0,
        priority: 0,
        budget_hold: { reason, can_resume: true },
      }),
    })
    const capHeld = [
      heldWithReason('held-1', 'workspace_cap_exceeded'),
      heldWithReason('held-2', 'user_cap_exceeded'),
    ]

    function recordBillingEvents() {
      const trackBillingEvent = vi.fn()
      const registry = new TelemetryRegistry()
      registry.registerProvider({ trackBillingEvent })
      setTelemetryRegistry(registry)
      onTestFinished(() => setTelemetryRegistry(null))
      return trackBillingEvent
    }

    function renderHeld(items: JobListItem[]) {
      const user = userEvent.setup()
      const view = render(QueueOverlayExpanded, {
        props: {
          ...defaultProps,
          hasHeldJobs: true,
          displayedJobGroups: [{ key: 'today', label: 'Today', items }],
        },
        global,
      })
      return { user, ...view }
    }

    beforeEach(() => {
      localStorage.clear()
      lastResult.value = null
      vi.mocked(useFeatureFlags().flags).workspaceBudgetsHardCapsEnabled = true
    })

    it('reports the held card shown once, with the held count and the served hold reason', async () => {
      const trackBillingEvent = recordBillingEvents()
      const { rerender } = renderHeld(capHeld)
      await rerender({
        displayedJobGroups: [{ key: 'today', label: 'Today', items: capHeld }],
      })

      expect(trackBillingEvent).toHaveBeenCalledExactlyOnceWith({
        operation: 'held_jobs',
        stage: 'viewed',
        outcome: 'pending',
        reason: 'budget_cap',
        job_count: 2,
      })
    })

    it('reports a mix of cap and outage holds as mixed', () => {
      const trackBillingEvent = recordBillingEvents()
      renderHeld([
        ...capHeld,
        heldWithReason('held-3', 'budget_check_unavailable'),
      ])

      expect(trackBillingEvent).toHaveBeenCalledWith(
        expect.objectContaining({ stage: 'viewed', reason: 'mixed' }),
      )
    })

    it('reports no card view for the resume result or a dismissed card', () => {
      localStorage.setItem(
        'Comfy.Queue.DismissedHeldJobIds',
        JSON.stringify(['held-1', 'held-2']),
      )
      const trackBillingEvent = recordBillingEvents()
      renderHeld(capHeld)
      lastResult.value = { resumed: 1, stillHeld: 1, reasons: [] }
      renderHeld(capHeld)

      expect(trackBillingEvent).not.toHaveBeenCalled()
    })

    it('reports the held card dismissed with the held count', async () => {
      const { user } = renderHeld(capHeld)
      const trackBillingEvent = recordBillingEvents()

      await user.click(screen.getByRole('button', { name: 'Dismiss' }))

      expect(trackBillingEvent).toHaveBeenCalledExactlyOnceWith({
        operation: 'held_jobs',
        stage: 'dismissed',
        outcome: 'pending',
        job_count: 2,
      })
    })

    it('reports no dismiss when the resume result is dismissed', async () => {
      lastResult.value = { resumed: 2, stillHeld: 0, reasons: [] }
      const { user } = renderHeld([])
      const trackBillingEvent = recordBillingEvents()

      await user.click(screen.getByRole('button', { name: 'Dismiss' }))

      expect(trackBillingEvent).not.toHaveBeenCalled()
      expect(heldJobActions.clearResult).toHaveBeenCalled()
    })

    it('reports the On hold tab opened, and no other tab', async () => {
      const { user, emitted } = renderHeld(capHeld)
      const trackBillingEvent = recordBillingEvents()

      await user.click(screen.getByTestId('stub-tab-completed'))
      expect(trackBillingEvent).not.toHaveBeenCalled()
      await user.click(screen.getByTestId('stub-tab-on-hold'))

      expect(trackBillingEvent).toHaveBeenCalledExactlyOnceWith({
        operation: 'held_jobs',
        stage: 'tab_opened',
        outcome: 'pending',
      })
      expect(emitted('update:selectedJobTab')).toEqual([
        ['Completed'],
        ['OnHold'],
      ])
    })

    it('sends no held jobs event with budget hard caps off and still switches tabs', async () => {
      vi.mocked(useFeatureFlags().flags).workspaceBudgetsHardCapsEnabled = false
      const trackBillingEvent = recordBillingEvents()
      const { user, emitted } = renderHeld(capHeld)

      await user.click(screen.getByTestId('stub-tab-on-hold'))

      expect(trackBillingEvent).not.toHaveBeenCalled()
      expect(emitted('update:selectedJobTab')).toEqual([['OnHold']])
    })
  })
})
