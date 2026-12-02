import { render, screen, within } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import { i18n } from '@/i18n'

import TurnWaitNotice from './TurnWaitNotice.vue'

function mount(limit?: number) {
  return render(TurnWaitNotice, {
    props: { limit },
    global: { plugins: [i18n] }
  })
}

describe('TurnWaitNotice', () => {
  it('renders the plural limit copy with a polite status role and emphasized heading', () => {
    mount(3)

    const status = screen.getByRole('status')
    expect(status).toHaveAttribute('aria-live', 'polite')
    expect(status).toHaveTextContent(
      '3 agents are working. This starts when one of them finishes.'
    )
    expect(within(status).getByText('3 agents are working.').tagName).toBe(
      'STRONG'
    )
  })

  it('renders the singular limit copy when limit is 1', () => {
    mount(1)

    const status = screen.getByRole('status')
    expect(status).toHaveTextContent(
      '1 agent is working. This starts when it finishes.'
    )
    expect(within(status).getByText('1 agent is working.').tagName).toBe(
      'STRONG'
    )
  })

  it('renders the fallback copy when limit is omitted', () => {
    mount()

    const status = screen.getByRole('status')
    expect(status).toHaveTextContent(
      'All agent slots are busy. This starts when one finishes.'
    )
    expect(within(status).getByText('All agent slots are busy.').tagName).toBe(
      'STRONG'
    )
  })

  it('emits dismiss when the close button is clicked', async () => {
    const user = userEvent.setup()
    const { emitted } = mount(3)

    await user.click(screen.getByRole('button', { name: 'Dismiss' }))

    expect(emitted('dismiss')).toHaveLength(1)
  })

  it('renders nothing when visible is false', () => {
    render(TurnWaitNotice, {
      props: { visible: false, limit: 3 },
      global: { plugins: [i18n] }
    })

    expect(screen.queryByRole('status')).toBeNull()
  })
})
