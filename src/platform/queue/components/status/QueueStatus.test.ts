import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import enMessages from '@/locales/en/main.json'
import type { RunCapacity } from '@/platform/queue/components/capacity/runCapacity'

import QueueStatus from './QueueStatus.vue'
import type { RunRow } from './queueStatusTypes'

vi.mock(
  import('@/platform/billing/composables/useSubscriptionPaywall'),
  () => ({
    useSubscriptionPaywall: () => ({ showSubscriptionDialog: vi.fn() }),
  }),
)

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: enMessages },
})

const run = (id: string, status: RunRow['status'], progress = 0): RunRow => ({
  id,
  title: id,
  subtitle: '',
  status,
  progress,
  canCancel: true,
})
const capacity = (limit: number, running: number): RunCapacity => ({
  limit,
  running,
  waiting: 0,
  scope: 'plan',
  offer: { kind: 'none' },
})

function renderStatus(
  props: Partial<InstanceType<typeof QueueStatus>['$props']> = {},
) {
  return render(QueueStatus, {
    props: { rows: [], recents: [], ...props },
    global: { plugins: [i18n] },
  })
}
const chip = () => screen.getByTestId('queue-status-toast')

describe('QueueStatus', () => {
  it('marks the chip while a run of the batch has failed', async () => {
    const { rerender } = renderStatus({
      rows: [run('a', 'running'), run('b', 'failed')],
    })
    expect(screen.getByTestId('queue-status-failed')).toBeInTheDocument()
    expect(chip()).toHaveAccessibleName(/1 failed/)
    await rerender({ rows: [run('a', 'running'), run('b', 'cancelled')] })
    expect(screen.queryByTestId('queue-status-failed')).toBeNull()
  })

  it('counts against the limit once it is known', () => {
    renderStatus({
      rows: [run('a', 'running'), run('b', 'running'), run('c', 'queued')],
      capacity: capacity(2, 2),
    })
    expect(chip()).toHaveTextContent('2 of 2 running')
    expect(screen.queryByTestId('run-capacity-segment')).toBeNull()
    expect(chip()).toHaveTextContent('1 waiting')
  })

  it('counts the slots of the whole workspace on a shared limit', () => {
    renderStatus({
      rows: [run('a', 'running'), run('b', 'queued')],
      capacity: { ...capacity(25, 25), scope: 'workspace' },
    })
    expect(chip()).toHaveTextContent('25 of 25 in use')
    expect(chip()).toHaveTextContent('1 waiting')
  })

  it('shows a workspace limit that only teammates fill', () => {
    renderStatus({
      rows: [run('a', 'queued')],
      capacity: { ...capacity(25, 25), scope: 'workspace' },
    })
    expect(chip()).toHaveTextContent('25 of 25 in use')
    expect(chip()).toHaveTextContent('1 waiting')
  })

  it('only counts the runs while no limit is reported', () => {
    renderStatus({
      rows: [run('a', 'running'), run('b', 'running'), run('c', 'queued')],
    })
    expect(chip()).toHaveTextContent('2 running')
    expect(chip()).toHaveTextContent('1 waiting')
  })

  it('shows the progress of the only run when the plan runs one at a time', () => {
    renderStatus({ rows: [run('a', 'running', 40)], capacity: capacity(1, 1) })
    expect(chip()).toHaveTextContent('Running 40%')
    expect(screen.getByTestId('queue-status-progress')).toHaveStyle({
      transform: 'scaleX(0.4)',
    })
  })

  it('keeps the card open after a click, and closes it on Escape', async () => {
    const user = userEvent.setup()
    renderStatus({ rows: [run('a', 'running'), run('b', 'queued')] })
    await user.click(chip())
    await user.unhover(chip())
    expect(screen.getByTestId('queue-status-panel')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    await waitFor(() =>
      expect(screen.queryByTestId('queue-status-panel')).toBeNull(),
    )
  })

  it('closes on a click outside, and gives focus back to the chip on Escape', async () => {
    const user = userEvent.setup()
    renderStatus({ rows: [run('a', 'running'), run('b', 'queued')] })
    await user.click(chip())
    await user.click(document.body)
    await waitFor(() =>
      expect(screen.queryByTestId('queue-status-panel')).toBeNull(),
    )
    await user.click(chip())
    screen.getByTestId('queue-status-panel-history').focus()
    await user.keyboard('{Escape}')
    expect(chip()).toHaveFocus()
  })

  it('reports the recent results as closed once a run replaces them', async () => {
    const user = userEvent.setup()
    const { emitted, rerender } = renderStatus()
    await user.click(screen.getByRole('button'))
    expect(emitted('panelOpen').at(-1)).toEqual([true])
    await rerender({ rows: [run('a', 'running')] })
    expect(emitted('panelOpen').at(-1)).toEqual([false])
  })

  it('goes from a finished batch to its results, and from a failed one to history', async () => {
    const user = userEvent.setup()
    const done = renderStatus({
      outcome: 'completed',
      onDismissOutcome: () => void done.rerender({ outcome: null }),
    })
    await user.click(chip())
    expect(
      await screen.findByRole('group', { name: 'Recent results' }),
    ).toBeVisible()
    expect(done.emitted('history')).toBeUndefined()
    done.unmount()

    const failed = renderStatus({ outcome: 'failed' })
    await user.click(chip())
    expect(failed.emitted('history')).toHaveLength(1)
  })
})
