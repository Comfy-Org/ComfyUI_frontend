import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'

import { i18n } from '@/i18n'

import TurnWaitNotice from './TurnWaitNotice.vue'

function mount(limit?: number) {
  return render(TurnWaitNotice, {
    props: { limit },
    global: { plugins: [i18n] },
  })
}

describe('TurnWaitNotice', () => {
  it('renders the plural limit copy with a polite status role at regular weight', () => {
    mount(3)

    const status = screen.getByRole('status')
    expect(status).toHaveAttribute('aria-live', 'polite')
    expect(status).toHaveTextContent(
      '3 agents are working. This starts when one of them finishes.',
    )
    expect(screen.queryByText('3 agents are working.')).toBeNull()
  })

  it('renders the singular limit copy when limit is 1', () => {
    mount(1)

    const status = screen.getByRole('status')
    expect(status).toHaveTextContent(
      '1 agent is working. This starts when it finishes.',
    )
    expect(screen.queryByText('1 agent is working.')).toBeNull()
  })

  it('renders the fallback copy when limit is omitted', () => {
    mount()

    const status = screen.getByRole('status')
    expect(status).toHaveTextContent(
      'Your agents are all busy. This starts when one of them finishes.',
    )
    expect(screen.queryByText('Your agents are all busy.')).toBeNull()
  })

  it('emits dismiss when the close button is clicked', async () => {
    const user = userEvent.setup()
    const { emitted } = mount(3)

    await user.click(screen.getByRole('button', { name: 'Dismiss' }))

    expect(emitted('dismiss')).toHaveLength(1)
  })

  it('keeps the polite live region mounted and hidden when visible is false', () => {
    render(TurnWaitNotice, {
      props: { visible: false, limit: 3 },
      global: { plugins: [i18n] },
    })

    const status = screen.getByRole('status', { hidden: true })
    expect(status).toHaveAttribute('aria-live', 'polite')
    expect(status).not.toBeVisible()
  })
})
