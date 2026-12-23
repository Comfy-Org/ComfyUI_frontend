import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import enMessages from '@/locales/en/main.json'
import type { RunCapacity } from '@/platform/queue/components/capacity/runCapacity'

import QueueStatusPanel from './QueueStatusPanel.vue'
import type { RunRow } from './queueStatusTypes'

const showSubscriptionDialog = vi.hoisted(() => vi.fn())
vi.mock(
  import('@/platform/billing/composables/useSubscriptionPaywall'),
  () => ({
    useSubscriptionPaywall: () => ({ showSubscriptionDialog }),
  }),
)

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: enMessages },
})

const run = (id: string, status: RunRow['status']): RunRow => ({
  id,
  title: id,
  subtitle: '',
  status,
  progress: 0,
  canCancel: true,
})

const full: RunCapacity = {
  limit: 1,
  running: 1,
  waiting: 1,
  scope: 'plan',
  offer: { kind: 'upgrade', planName: 'Creator', limit: 3 },
}

function renderPanel(
  props: Partial<InstanceType<typeof QueueStatusPanel>['$props']> = {},
) {
  return render(QueueStatusPanel, {
    props: { rows: [run('a', 'running')], ...props },
    global: { plugins: [i18n] },
  })
}

describe('QueueStatusPanel', () => {
  beforeEach(() => {
    sessionStorage.clear()
    showSubscriptionDialog.mockClear()
  })

  it('emits cancel for the row that was stopped', async () => {
    const user = userEvent.setup()
    const { emitted } = renderPanel()
    await user.click(screen.getByTestId('queue-status-row-cancel'))
    expect(emitted('cancel')[0]).toEqual(['a'])
  })

  it('names the card for assistive tech without a visible title', () => {
    renderPanel()
    const region = screen.getByRole('region', { name: 'Active generations' })
    expect(region).toBe(screen.getByTestId('queue-status-panel'))
    expect(screen.queryByText('Active generations')).toBeNull()
  })

  it('hides the bulk actions for a single job', () => {
    renderPanel()
    expect(screen.queryByTestId('queue-status-cancel-all')).toBeNull()
  })

  it('offers Clear queue only when something is queued', () => {
    renderPanel({
      rows: [run('a', 'running'), run('b', 'running')],
    })
    expect(screen.getByTestId('queue-status-cancel-all')).toBeTruthy()
    expect(screen.queryByTestId('queue-status-clear-queue')).toBeNull()
  })

  it('emits clearQueue and cancelAll from the footer', async () => {
    const user = userEvent.setup()
    const { emitted } = renderPanel({
      rows: [run('a', 'running'), run('b', 'queued')],
    })
    await user.click(screen.getByTestId('queue-status-clear-queue'))
    await user.click(screen.getByTestId('queue-status-cancel-all'))
    expect(emitted('clearQueue')).toHaveLength(1)
    expect(emitted('cancelAll')).toHaveLength(1)
  })

  it('warns that started runs still use credits before Cancel all', async () => {
    const user = userEvent.setup()
    renderPanel({
      rows: [run('a', 'running'), run('b', 'queued')],
      capacity: full,
    })
    await user.hover(screen.getByTestId('queue-status-cancel-all'))
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'Runs that already started still use credits.',
    )
  })

  it.for([
    { name: 'no run has started', status: 'queued', capacity: full },
    { name: 'runs are local and free', status: 'running', capacity: null },
  ] as const)(
    'has no credits warning when $name',
    async ({ status, capacity }) => {
      const user = userEvent.setup()
      renderPanel({ rows: [run('a', status), run('b', 'queued')], capacity })
      await user.hover(screen.getByTestId('queue-status-cancel-all'))
      await new Promise((resolve) => setTimeout(resolve, 800))
      expect(screen.queryByRole('tooltip')).toBeNull()
    },
  )

  it('marks Clear queue with an X and Cancel all with the stop square', () => {
    renderPanel({
      rows: [run('a', 'running'), run('b', 'queued')],
    })
    expect(screen.getByTestId('queue-status-clear-queue')).toContainElement(
      screen.getByTestId('queue-status-clear-queue-icon'),
    )
    expect(screen.getByTestId('queue-status-clear-queue-icon')).toHaveClass(
      'icon-[lucide--x]',
    )
    const square = screen.getByTestId('queue-status-cancel-all-icon')
    expect(screen.getByTestId('queue-status-cancel-all')).toContainElement(
      square,
    )
    expect(square).toHaveClass('icon-[lucide--square]')
  })

  it.for(['queue-status-clear-queue', 'queue-status-cancel-all'])(
    'keeps %s quiet',
    (testId) => {
      renderPanel({
        rows: [run('a', 'running'), run('b', 'queued')],
      })
      expect(screen.getByTestId(testId)).toHaveAttribute(
        'data-variant',
        'muted-textonly',
      )
    },
  )

  it('offers the upgrade under the rows, outside the scrolling list', async () => {
    const user = userEvent.setup()
    const { emitted } = renderPanel({
      rows: [run('a', 'running'), run('b', 'queued')],
      capacity: full,
    })
    const note = screen.getByTestId('run-capacity-note')
    expect(note).toHaveTextContent('Your plan runs one at a time')
    expect(screen.getByTestId('queue-status-panel-rows')).not.toContainElement(
      note,
    )
    await user.click(screen.getByRole('button', { name: 'Upgrade' }))
    expect(emitted('upgrade')).toHaveLength(1)
    expect(showSubscriptionDialog).toHaveBeenCalledOnce()
  })

  it('keeps the actions apart from the note', () => {
    renderPanel({
      rows: [run('a', 'running'), run('b', 'queued')],
      capacity: full,
    })
    const footer = screen.getByTestId('queue-status-panel-footer')
    expect(footer).toContainElement(
      screen.getByTestId('queue-status-cancel-all'),
    )
    expect(footer).not.toContainElement(screen.getByTestId('run-capacity-note'))
  })

  it('shows no note until a limit is reported', () => {
    renderPanel({ rows: [run('a', 'running'), run('b', 'queued')] })
    expect(screen.queryByTestId('run-capacity-note')).toBeNull()
  })

  it('hides every way to cancel from someone who cannot cancel runs', () => {
    renderPanel({
      rows: [run('a', 'running'), run('b', 'queued')].map((row) => ({
        ...row,
        canCancel: false,
      })),
    })
    expect(screen.queryByTestId('queue-status-cancel-all')).toBeNull()
    expect(screen.queryByTestId('queue-status-row-cancel')).toBeNull()
  })

  it('offers cancel only on the runs this person may cancel', () => {
    renderPanel({
      rows: [run('a', 'running'), { ...run('b', 'queued'), canCancel: false }],
    })
    expect(screen.getByRole('button', { name: 'Stop a' })).toBeInTheDocument()
    expect(screen.getAllByTestId('queue-status-row-cancel')).toHaveLength(1)
    expect(screen.queryByTestId('queue-status-cancel-all')).toBeNull()
  })

  it('does not count a failed row toward Cancel all', () => {
    renderPanel({
      rows: [run('a', 'running'), run('b', 'failed')],
    })
    expect(screen.queryByTestId('queue-status-cancel-all')).toBeNull()
  })

  it('opens the details of a failed run', async () => {
    const user = userEvent.setup()
    const { emitted } = renderPanel({
      rows: [run('b', 'failed')],
    })
    await user.click(screen.getByTestId('queue-status-row-details'))
    expect(emitted('details')).toHaveLength(1)
  })

  it('keeps the footer outside the scrolling row list', () => {
    renderPanel({
      rows: [run('a', 'running'), run('b', 'queued')],
    })
    const list = screen.getByTestId('queue-status-panel-rows')
    expect(list.className).toContain('overflow-y-auto')
    expect(list.className).toMatch(/max-h-/)
    expect(list).not.toContainElement(
      screen.getByTestId('queue-status-panel-history'),
    )
    expect(list).not.toContainElement(
      screen.getByTestId('queue-status-cancel-all'),
    )
    expect(screen.getAllByTestId('queue-status-row')).toHaveLength(2)
  })

  it('opens the history from the card while runs are active', async () => {
    const user = userEvent.setup()
    const { emitted } = renderPanel()
    await user.click(screen.getByTestId('queue-status-panel-history'))
    expect(emitted('history')).toHaveLength(1)
  })
})
