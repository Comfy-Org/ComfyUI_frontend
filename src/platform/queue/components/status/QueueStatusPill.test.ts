import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'
import { createI18n } from 'vue-i18n'

import enMessages from '@/locales/en/main.json'

import QueueStatusPill from './QueueStatusPill.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: enMessages },
})

function renderPill(
  props: Partial<InstanceType<typeof QueueStatusPill>['$props']> = {},
) {
  return render(QueueStatusPill, {
    props: { label: 'Running', ...props },
    global: { plugins: [i18n] },
  })
}

describe('QueueStatusPill', () => {
  it('announces the label and reports the folded state', () => {
    renderPill({ badge: 'Queued 2', expanded: false })
    expect(
      screen.getByTestId('queue-status-toast').getAttribute('aria-expanded'),
    ).toBe('false')
    expect(screen.getByText('Running').getAttribute('aria-live')).toBe('polite')
    expect(screen.getByText('Queued 2')).toBeTruthy()
  })

  it('tracks a single run with the progress line', () => {
    renderPill({ progress: 64 })
    expect(screen.getByTestId('queue-status-progress')).toHaveStyle({
      transform: 'scaleX(0.64)',
    })
  })

  it('drops aria-expanded and the spinner for a terminal chip', () => {
    renderPill({ label: 'Failed', outcome: 'failed' })
    expect(
      screen.getByTestId('queue-status-toast').hasAttribute('aria-expanded'),
    ).toBe(false)
    expect(screen.queryByTestId('queue-status-spinner')).toBeNull()
  })

  it('emits activate on click', async () => {
    const user = userEvent.setup()
    const { emitted } = renderPill()
    await user.click(screen.getByTestId('queue-status-toast'))
    expect(emitted('activate')).toHaveLength(1)
  })

  it('is one button with the chevron inside and no stop', () => {
    renderPill({ badge: '2 queued' })
    const chip = screen.getByTestId('queue-status-toast')
    expect(screen.getAllByRole('button')).toHaveLength(1)
    expect(chip).toContainElement(screen.getByTestId('queue-status-chevron'))
    expect(chip).toContainElement(screen.getByText('2 queued'))
    expect(screen.queryByTestId('queue-status-stop')).toBeNull()
  })

  it('names what the chip opens and flips with the expanded state', async () => {
    const { rerender } = renderPill({ label: '3 running', expanded: false })
    expect(
      screen.getByRole('button', { name: '3 running, Show runs' }),
    ).toHaveAttribute('aria-expanded', 'false')
    await rerender({ label: '3 running', expanded: true })
    expect(
      screen.getByRole('button', { name: '3 running, Hide runs' }),
    ).toHaveAttribute('aria-expanded', 'true')
  })

  it('shows the result on a Completed chip', () => {
    renderPill({
      label: 'Completed',
      outcome: 'completed',
      thumbSrc: 'data:image/png;base64,AA==',
    })
    expect(screen.getByTestId('queue-status-thumb')).toBeTruthy()
    expect(screen.queryByTestId('queue-status-chevron')).toBeNull()
  })

  it('peeks the other runs as a stack while folded', () => {
    renderPill({ stack: 2 })
    const peeks = screen.getAllByTestId('queue-status-peek')
    expect(peeks).toHaveLength(2)
    expect(peeks.every((peek) => !peek.className.includes('opacity-0'))).toBe(
      true,
    )
  })

  it('tucks the stack away when there is nothing behind the chip', () => {
    renderPill({ stack: 0 })
    expect(
      screen
        .getAllByTestId('queue-status-peek')
        .every((peek) => peek.className.includes('opacity-0')),
    ).toBe(true)
  })

  it('shows the slots in use instead of the spinner when a limit is known', () => {
    renderPill({
      label: '2 of 3 running',
      capacity: {
        limit: 3,
        running: 2,
        waiting: 0,
        scope: 'plan',
        offer: { kind: 'none' },
      },
    })
    expect(screen.queryByTestId('queue-status-spinner')).toBeNull()
    expect(
      screen
        .getAllByTestId('run-capacity-segment')
        .map((slot) => slot.dataset.filled),
    ).toEqual(['true', 'true', 'false'])
  })
})
