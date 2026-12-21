import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'
import { createI18n } from 'vue-i18n'

import enMessages from '@/locales/en/main.json'

import QueueStatusRow from './QueueStatusRow.vue'
import type { RunRow } from './queueStatusTypes'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: enMessages },
})

const run = (
  status: RunRow['status'],
  overrides: Partial<RunRow> = {},
): RunRow => ({
  id: 'a',
  title: 'Seedance shot',
  subtitle: '',
  status,
  progress: 0,
  ...overrides,
})

function renderRow(row: RunRow, canCancel = true) {
  return render(QueueStatusRow, {
    props: { run: row, delayMs: 0, canCancel },
    global: { plugins: [i18n] },
  })
}

describe('QueueStatusRow', () => {
  it('shows progress as a bar on the bottom edge while running', () => {
    renderRow(run('running', { progress: 40, subtitle: '40% · 0:52' }))
    const bar = screen.getByTestId('queue-status-row-progress')
    expect(bar).toHaveStyle({ transform: 'scaleX(0.4)' })
    expect(bar.className).toContain('bottom-0')
    expect(bar.className).toContain('left-0')
    expect(screen.getByTestId('queue-status-row')).toContainElement(bar)
    expect(screen.getByText('40% · 0:52')).toBeInTheDocument()
  })

  it('marks a running job with a static ring, not a spinner', () => {
    renderRow(run('running', { progress: 40 }))
    const icon = screen.getByTestId('queue-status-row-running-icon')
    expect(icon).toHaveClass('icon-[lucide--circle]')
    expect(icon).not.toHaveClass('animate-spin')
  })

  it('stops a running job with the square', async () => {
    const { emitted } = renderRow(run('running', { progress: 40 }))
    const action = screen.getByRole('button', {
      name: 'Stop Seedance shot',
    })
    expect(action).toHaveAttribute('data-action', 'stop')
    await userEvent.click(action)
    expect(emitted('cancel')).toHaveLength(1)
  })

  it.for(['queued', 'held'] as const)(
    'removes a %s job from the queue with an X, with no progress bar',
    async (status) => {
      const { emitted } = renderRow(run('queued', { held: status === 'held' }))
      expect(screen.getByTestId('queue-status-row')).toHaveAttribute(
        'data-status',
        status,
      )
      expect(screen.queryByTestId('queue-status-row-progress')).toBeNull()
      const action = screen.getByRole('button', {
        name: 'Remove Seedance shot from the queue',
      })
      expect(action).toHaveAttribute('data-action', 'remove')
      await userEvent.click(action)
      expect(emitted('cancel')).toHaveLength(1)
    },
  )

  it('offers no stop to someone who cannot cancel runs', () => {
    renderRow(run('running'), false)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('keeps a failed row on the same surface as the others', () => {
    renderRow(run('failed', { subtitle: 'Failed' }))
    const row = screen.getByTestId('queue-status-row')
    expect(row).toHaveClass('bg-secondary/60')
    expect(row.className).not.toContain('bg-destructive')
    expect(screen.getByText('Failed')).toHaveClass('text-muted-foreground')
  })

  it('swaps the action for details on a failed job', async () => {
    const { emitted } = renderRow(run('failed', { subtitle: 'Failed' }))
    expect(screen.queryByTestId('queue-status-row-cancel')).toBeNull()
    expect(screen.queryByTestId('queue-status-row-progress')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Details' }))
    expect(emitted('details')).toHaveLength(1)
  })
})
