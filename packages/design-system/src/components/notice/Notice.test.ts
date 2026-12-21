import Notice from '@comfyorg/design-system/notice/Notice'
import userEvent from '@testing-library/user-event'
import { render, screen, within } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'

describe('Notice', () => {
  it('renders its text as a note with no dismiss button by default', () => {
    render(Notice, { slots: { default: 'Costs vary by model.' } })

    expect(screen.getByRole('note')).toHaveTextContent('Costs vary by model.')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('lets the parent set its role, live region and label', () => {
    render(Notice, {
      attrs: {
        role: 'status',
        'aria-live': 'polite',
        'aria-label': 'Credit notice',
      },
      slots: { default: 'Out of free credits.' },
    })

    const notice = screen.getByRole('status', { name: 'Credit notice' })
    expect(notice).toHaveAttribute('aria-live', 'polite')
  })

  it.for([
    ['info', 'before:bg-primary', 'text-primary'],
    ['warning', 'before:bg-warning', 'text-warning'],
    ['muted', 'before:bg-muted', 'text-muted-foreground'],
  ] as const)(
    'colors the %s band and its icon',
    ([band, bandClass, iconClass]) => {
      render(Notice, { props: { band }, slots: { default: 'Text' } })

      expect(screen.getByRole('note')).toHaveClass(bandClass)
      expect(screen.getByTestId('notice-icon')).toHaveClass(iconClass)
    },
  )

  it('shows the info icon by default and keeps it decorative', () => {
    render(Notice, { slots: { default: 'Text' } })

    const icon = screen.getByTestId('notice-icon')
    expect(icon).toHaveAttribute('aria-hidden', 'true')
    expect(within(icon).getByTestId('notice-default-icon')).toHaveClass(
      'icon-[heroicons--information-circle-20-solid]',
    )
  })

  it('swaps the icon through its slot', () => {
    render(Notice, {
      slots: {
        default: 'Limit reached.',
        icon: '<i data-testid="hourglass" class="icon-[lucide--hourglass]" />',
      },
    })

    const icon = screen.getByTestId('notice-icon')
    expect(within(icon).getByTestId('hourglass')).toBeInTheDocument()
    expect(
      within(icon).queryByTestId('notice-default-icon'),
    ).not.toBeInTheDocument()
  })

  it('emits dismiss from its labelled dismiss button', async () => {
    const onDismiss = vi.fn()
    render(Notice, {
      props: { dismissible: true, dismissLabel: 'Dismiss', onDismiss },
      slots: { default: 'Text' },
    })

    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }))

    expect(onDismiss).toHaveBeenCalledOnce()
  })

  it('runs a link inline after the text and puts actions in their own row', () => {
    render(Notice, {
      slots: {
        default: 'Text',
        link: '<a href="https://docs.comfy.org">Learn more</a>',
        actions: '<button type="button">Show target</button>',
      },
    })

    expect(screen.getByRole('link', { name: 'Learn more' })).toBeVisible()
    expect(screen.getByText(/^Text/)).toHaveTextContent('Text Learn more')
    expect(
      within(screen.getByTestId('notice-actions')).getByRole('button', {
        name: 'Show target',
      }),
    ).toBeVisible()
  })
})
