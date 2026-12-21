import userEvent from '@testing-library/user-event'
import { render, screen, within } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import enMessages from '@/locales/en/main.json'
import type { RunCapacity } from '@/platform/queue/components/capacity/runCapacity'

import QueueStatusPanel from './QueueStatusPanel.vue'
import type { QueueManagement, RunRow } from './queueStatusTypes'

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

  it('shows no note until a limit is reported', () => {
    renderPanel({ rows: [run('a', 'running'), run('b', 'queued')] })
    expect(screen.queryByTestId('run-capacity-note')).toBeNull()
  })

  it('hides every way to cancel from someone who cannot cancel runs', () => {
    renderPanel({
      rows: [run('a', 'running'), run('b', 'queued')],
      canCancel: false,
    })
    expect(screen.queryByTestId('queue-status-cancel-all')).toBeNull()
    expect(screen.queryByTestId('queue-status-row-cancel')).toBeNull()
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

  describe('queue management', () => {
    const rows = [
      run('running', 'running'),
      run('first', 'queued'),
      run('second', 'queued'),
      run('third', 'queued'),
    ]
    const management: QueueManagement = {
      canReorder: true,
      canPause: true,
      paused: false,
    }
    const handles = () => screen.queryAllByTestId('queue-status-row-handle')

    it('offers no move or pause without backend support', () => {
      renderPanel({
        rows,
        management: { ...management, canReorder: false, canPause: false },
      })
      expect(handles()).toHaveLength(0)
      expect(screen.queryByTestId('queue-status-row-run-next')).toBeNull()
      expect(screen.queryByTestId('queue-status-pause')).toBeNull()
    })

    it('gives a handle to the waiting runs only', () => {
      renderPanel({ rows, management })
      expect(
        handles().map((handle) => handle.getAttribute('aria-label')),
      ).toEqual(['Reorder first', 'Reorder second', 'Reorder third'])
    })

    it('moves a run with Alt and an arrow key, and says where it is', async () => {
      const user = userEvent.setup()
      const { emitted } = renderPanel({ rows, management })
      screen.getByRole('button', { name: 'Reorder third' }).focus()
      await user.keyboard('{Alt>}{ArrowUp}{/Alt}')
      expect(emitted('reorder')).toEqual([['third', 1]])
      expect(screen.getByText('third is now number 2 of 3')).toBeInTheDocument()
    })

    it('says which repeat moved', async () => {
      const user = userEvent.setup()
      renderPanel({
        rows: [
          { ...run('shot', 'queued'), id: '1', runNumber: 1 },
          { ...run('shot', 'queued'), id: '2', runNumber: 2 },
        ],
        management,
      })
      screen.getByRole('button', { name: 'Reorder shot, run 2' }).focus()
      await user.keyboard('{Alt>}{ArrowUp}{/Alt}')
      expect(
        screen.getByText('shot, run 2 is now number 1 of 2'),
      ).toBeInTheDocument()
    })

    it('renumbers the runs and hides the actions of the dragged one', async () => {
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(48)
      vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(
        function (this: HTMLElement) {
          return screen.getAllByTestId('queue-status-row').indexOf(this) * 54
        },
      )
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(0, 0, 300, 48),
      )
      const user = userEvent.setup()
      const subtitleAt = (index: number) => `place ${index + 1}`
      renderPanel({
        rows: rows.map((row) => ({ ...row, subtitleAt })),
        management,
      })
      const [first, second, third] = screen
        .getAllByTestId('queue-status-row')
        .slice(1)
      await user.pointer([
        {
          keys: '[MouseLeft>]',
          target: handles()[2],
          coords: { clientY: 200 },
        },
        { target: handles()[2], coords: { clientY: 140 } },
      ])

      expect(third).toHaveTextContent('place 2')
      expect(second).toHaveTextContent('place 3')
      expect(first).toHaveTextContent('place 1')
      expect(within(third).queryByTestId('queue-status-row-cancel')).toBeNull()
      expect(
        within(third).queryByTestId('queue-status-row-run-next'),
      ).toBeNull()
      expect(
        within(second).getByTestId('queue-status-row-cancel'),
      ).toBeVisible()
    })

    it.for([
      { device: 'Macintosh', key: 'Option' },
      { device: 'Windows NT 10.0', key: 'Alt' },
    ])('names the $key key on $device', async ({ device, key }) => {
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(device)
      renderPanel({ rows, management })
      await userEvent.hover(handles()[0])
      expect(await screen.findByRole('tooltip')).toHaveTextContent(
        `Drag or press ${key} + arrow keys to reorder`,
      )
    })

    it('keeps the first run first', async () => {
      const user = userEvent.setup()
      const { emitted } = renderPanel({ rows, management })
      screen.getByRole('button', { name: 'Reorder first' }).focus()
      await user.keyboard('{Alt>}{ArrowUp}{/Alt}')
      expect(emitted('reorder')).toBeUndefined()
      expect(
        screen.queryByRole('button', { name: 'Run first next' }),
      ).toBeNull()
    })

    it('sends a run to the front with Run next', async () => {
      const { emitted } = renderPanel({ rows, management })
      await userEvent.click(
        screen.getByRole('button', { name: 'Run third next' }),
      )
      expect(emitted('reorder')).toEqual([['third', 0]])
    })

    it.for([undefined, { kind: 'restored', count: 3 }] as const)(
      'shows one Resume queue while paused (recovery: %o)',
      async (recovery) => {
        const { emitted } = renderPanel({
          rows,
          management: { ...management, paused: true, recovery },
        })
        await userEvent.click(
          screen.getByRole('button', { name: 'Resume queue' }),
        )
        expect(emitted('resume')).toHaveLength(1)
        expect(screen.queryByRole('button', { name: 'Pause queue' })).toBeNull()
      },
    )

    it('moves Resume queue next to the run just added to a restored queue', () => {
      renderPanel({
        rows,
        management: {
          ...management,
          paused: true,
          recovery: { kind: 'restored', count: 2 },
        },
        added: true,
      })
      expect(screen.getByText('Your queue is back')).toBeVisible()
      expect(
        within(screen.getByTestId('queue-status-queue-bar')).getByRole(
          'button',
          { name: 'Resume queue' },
        ),
      ).toBe(screen.getByRole('button', { name: 'Resume queue' }))
    })

    it.for(['row', 'note'] as const)(
      'tells about a run that was not put back as a %s',
      async (notPutBackAs) => {
        const { emitted } = renderPanel({
          rows: [
            {
              ...run('crashed', 'notPutBack'),
              subtitle: enMessages.queueStatus.notPutBackRow,
            },
          ],
          management: { ...management, notPutBackAs },
        })
        expect(
          screen.getByText(/ComfyUI closed twice while it ran/),
        ).toBeVisible()
        await userEvent.click(
          screen.getByRole('button', { name: 'Dismiss crashed' }),
        )
        const openWorkflow = screen.getByText('Open workflow in new tab')
        expect(openWorkflow).toBeVisible()
        await userEvent.click(openWorkflow)
        expect(emitted('openWorkflow')).toEqual([['crashed']])
        expect(emitted('dismiss')).toEqual([['crashed']])
      },
    )
  })
})
