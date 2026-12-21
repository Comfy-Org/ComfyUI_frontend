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
  it('counts against the limit once it is known', () => {
    renderStatus({
      rows: [run('a', 'running'), run('b', 'running'), run('c', 'queued')],
      capacity: capacity(2, 2),
    })
    expect(chip()).toHaveTextContent('2 of 2 running')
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

  it('says the queue is paused while teammates use the shared limit', () => {
    renderStatus({
      rows: [run('a', 'queued')],
      capacity: { ...capacity(25, 25), scope: 'workspace' },
      management: { paused: true, canPause: true, canReorder: true },
    })
    expect(chip()).toHaveTextContent('1 paused')
    expect(chip()).not.toHaveTextContent('in use')
  })

  it('offers a recovered queue while teammates use the shared limit', () => {
    renderStatus({
      capacity: { ...capacity(25, 25), scope: 'workspace' },
      management: {
        paused: false,
        canPause: true,
        canReorder: true,
        recovery: { kind: 'offered', count: 4 },
      },
    })
    expect(chip()).toHaveTextContent('4 to recover')
    expect(chip()).not.toHaveTextContent('in use')
  })

  it('opens to say that a run joined the paused queue', async () => {
    const management = { paused: true, canPause: true, canReorder: true }
    const { emitted, rerender } = renderStatus({
      rows: [run('a', 'queued')],
      management,
    })
    expect(screen.queryByTestId('queue-status-panel')).toBeNull()
    await rerender({
      rows: [run('a', 'queued'), run('b', 'queued')],
      management: { ...management, addedWhilePaused: 1 },
    })
    expect(screen.getByTestId('queue-status-queue-bar')).toHaveTextContent(
      'Added to the paused queue',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Resume queue' }))
    expect(emitted('resume')).toHaveLength(1)
  })

  it.for([
    { paused: true, name: 'stays open for Run on a paused queue' },
    { paused: false, name: 'closes for Run on a queue that runs' },
  ])('$name', async ({ paused }) => {
    const runButton = document.createElement('button')
    runButton.className = 'queue-button-group'
    document.body.append(runButton)
    renderStatus({
      rows: [run('a', 'queued')],
      management: { paused, canPause: true, canReorder: true },
      startOpen: true,
    })
    await userEvent.click(runButton)
    runButton.remove()
    await waitFor(() =>
      expect(screen.queryAllByTestId('queue-status-panel')).toHaveLength(
        paused ? 1 : 0,
      ),
    )
  })

  it('counts a new run apart from the runs to recover', () => {
    renderStatus({
      rows: [run('new', 'queued')],
      management: {
        paused: true,
        canPause: true,
        canReorder: true,
        recovery: { kind: 'offered', count: 4 },
      },
    })
    expect(chip()).toHaveTextContent('4 to recover')
    expect(chip()).toHaveTextContent('1 paused')
  })

  it('only counts the runs while no limit is reported', () => {
    renderStatus({
      rows: [run('a', 'running'), run('b', 'running'), run('c', 'queued')],
    })
    expect(chip()).toHaveTextContent('2 running')
    expect(chip()).toHaveTextContent('1 waiting')
    expect(screen.queryByTestId('run-capacity-segment')).toBeNull()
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

  it('goes from a finished batch to its results, and from a failed one to history', async () => {
    const user = userEvent.setup()
    const done = renderStatus({ outcome: 'completed' })
    await user.click(chip())
    expect(done.emitted('dismissOutcome')).toHaveLength(1)
    expect(done.emitted('history')).toBeUndefined()
    done.unmount()

    const failed = renderStatus({ outcome: 'failed' })
    await user.click(chip())
    expect(failed.emitted('history')).toHaveLength(1)
  })
})
