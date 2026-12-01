import { fireEvent, render, screen, waitFor } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { computed, defineComponent, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import type { JobGroup, JobListItem } from '@/composables/queue/useJobList'
import enMessages from '@/locales/en/main.json' with { type: 'json' }

vi.mock<unknown>(import('@/composables/queue/useJobMenu'), () => ({
  useJobMenu: () => ({
    jobMenuEntries: computed(() => [{ label: 'Inspect' }])
  })
}))

vi.mock(import('@/composables/useErrorHandling'))

const heldJobActions = vi.hoisted(() => ({
  resumeJobs: vi.fn<(jobIds: string[]) => Promise<undefined>>(),
  cancelJobs: vi.fn<(jobIds: string[]) => Promise<undefined>>()
}))
const lastResult = ref<{ resumed: number; stillHeld: number } | null>(null)
vi.mock(import('@/components/queue/useHeldJobResume'), () => ({
  useHeldJobResume: () => ({ ...heldJobActions, lastResult })
}))

import QueueOverlayExpanded from '@/components/queue/QueueOverlayExpanded.vue'

const QueueOverlayHeaderStub = {
  template: '<div />'
}

const JobFiltersBarStub = {
  template: '<div />'
}

const testJob: JobListItem = {
  id: 'job-1',
  title: 'Job 1',
  meta: 'meta',
  state: 'pending'
}
const secondJob = { ...testJob, id: 'job-2', title: 'Job 2' }

const JobAssetsListStub = defineComponent({
  name: 'JobAssetsList',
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
        emit('update:selectedJobIds', ['held-1', 'held-2', 'gone'])
    }
  },
  template: `
    <div class="job-assets-list-stub">
      <button data-testid="stub-cancel" @click="triggerCancel()" />
      <button data-testid="stub-delete" @click="triggerDelete()" />
      <button data-testid="stub-view" @click="triggerView()" />
      <button data-testid="stub-menu-first" @click="triggerMenu(testJob, $event)" />
      <button data-testid="stub-menu-second" @click="triggerMenu(secondJob, $event)" />
      <button data-testid="stub-menu-context" @contextmenu="triggerMenu(testJob, $event)" />
      <button data-testid="stub-select-held" @click="selectHeld()" />
    </div>
  `
})

const defaultProps = {
  headerTitle: 'Jobs',
  queuedCount: 1,
  selectedJobTab: 'All' as const,
  selectedWorkflowFilter: 'all' as const,
  selectedSortMode: 'mostRecent' as const,
  displayedJobGroups: [],
  hasFailedJobs: false
}

const stubs = {
  QueueOverlayHeader: QueueOverlayHeaderStub,
  JobFiltersBar: JobFiltersBarStub,
  JobAssetsList: JobAssetsListStub
}

const global = {
  stubs,
  plugins: [
    createI18n({
      legacy: false,
      locale: 'en',
      messages: { en: enMessages }
    })
  ]
}

describe('QueueOverlayExpanded', () => {
  it('renders JobAssetsList', () => {
    const { container } = render(QueueOverlayExpanded, {
      props: defaultProps,
      global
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
      global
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
      global
    })
    const menuClosed = () =>
      waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())

    await user.click(screen.getByTestId('stub-menu-first'))
    expect(
      await screen.findByRole('menuitem', { name: 'Inspect' })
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
        items: ['held-1', 'held-2'].map((id) => ({
          id,
          title: 'On hold',
          meta: 'Budget used up',
          state: 'held',
          canResume: true
        }))
      }
    ]

    function renderWithSelection() {
      const user = userEvent.setup()
      render(QueueOverlayExpanded, {
        props: { ...defaultProps, displayedJobGroups: heldGroups },
        global
      })
      return user
    }

    it('shows no selection bar until a held job is selected', () => {
      renderWithSelection()

      expect(
        screen.queryByRole('button', { name: 'Resume selected' })
      ).not.toBeInTheDocument()
    })

    it('resumes the selected rows that are still resumable and clears the selection', async () => {
      const user = renderWithSelection()

      await user.click(screen.getByTestId('stub-select-held'))
      expect(screen.getByText('2 selected')).toBeVisible()
      await user.click(screen.getByRole('button', { name: 'Resume selected' }))

      expect(heldJobActions.resumeJobs).toHaveBeenCalledWith([
        'held-1',
        'held-2'
      ])
      expect(screen.queryByText('2 selected')).not.toBeInTheDocument()
    })

    it('cancels the selected rows from the bar', async () => {
      const user = renderWithSelection()

      await user.click(screen.getByTestId('stub-select-held'))
      await user.click(screen.getByRole('button', { name: 'Cancel job' }))

      expect(heldJobActions.cancelJobs).toHaveBeenCalledWith([
        'held-1',
        'held-2'
      ])
    })
  })

  describe('held jobs card', () => {
    const heldItem = (id: string, canResume: boolean): JobListItem => ({
      id,
      title: 'On hold',
      meta: 'Budget used up',
      state: 'held',
      canResume
    })
    const groupsOf = (items: JobListItem[]): JobGroup[] => [
      { key: 'today', label: 'Today', items: [testJob, ...items] }
    ]

    function renderCard(items: JobListItem[]) {
      const user = userEvent.setup()
      const view = render(QueueOverlayExpanded, {
        props: { ...defaultProps, displayedJobGroups: groupsOf(items) },
        global
      })
      return { user, ...view }
    }

    beforeEach(() => {
      localStorage.clear()
      lastResult.value = null
      heldJobActions.resumeJobs.mockClear()
    })

    it('shows no card when no held job is shown', () => {
      renderCard([])

      expect(screen.queryByTestId('held-jobs-card')).not.toBeInTheDocument()
    })

    it('counts the held jobs and resumes only the resumable ones with Resume all', async () => {
      const { user } = renderCard([
        heldItem('held-1', true),
        heldItem('held-2', false),
        heldItem('held-3', true)
      ])

      expect(screen.getByText('3 jobs on hold')).toBeVisible()
      expect(
        screen.getByText(
          "Held jobs don't start on their own, even after a budget is raised or a new month starts. Resume them when you're ready."
        )
      ).toBeVisible()
      await user.click(screen.getByRole('button', { name: 'Resume all' }))

      expect(heldJobActions.resumeJobs).toHaveBeenCalledWith([
        'held-1',
        'held-3'
      ])
    })

    it('tells the caller to contact an owner when no held job can be resumed', () => {
      renderCard([heldItem('held-1', false)])

      expect(screen.getByText('1 job on hold')).toBeVisible()
      expect(
        screen.getByText(
          "Held jobs don't start on their own. Contact a workspace owner to resume them."
        )
      ).toBeVisible()
      expect(
        screen.queryByRole('button', { name: 'Resume all' })
      ).not.toBeInTheDocument()
    })

    it('stays dismissed until a new job is held, across remounts', async () => {
      const { user, rerender, unmount } = renderCard([
        heldItem('held-1', true),
        heldItem('held-2', true)
      ])

      await user.click(screen.getByRole('button', { name: 'Dismiss' }))
      expect(screen.queryByTestId('held-jobs-card')).not.toBeInTheDocument()

      await rerender({
        displayedJobGroups: groupsOf([heldItem('held-1', true)])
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
          heldItem('held-2', true)
        ])
      })
      expect(screen.getByText('2 jobs on hold')).toBeVisible()
    })

    it('shows the mixed result title after a resume', () => {
      lastResult.value = { resumed: 2, stillHeld: 1 }
      renderCard([heldItem('held-3', true)])

      expect(
        screen.getByText('2 jobs resumed. 1 is still on hold.')
      ).toBeVisible()
      expect(
        screen.queryByText(/Held jobs don't start on their own/)
      ).not.toBeInTheDocument()
    })

    it('shows the result even when every job moved', () => {
      lastResult.value = { resumed: 1, stillHeld: 0 }
      renderCard([])

      expect(screen.getByText('1 job resumed.')).toBeVisible()
    })
  })
})
