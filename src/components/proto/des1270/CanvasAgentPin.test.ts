import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'

import CanvasAgentPin from './CanvasAgentPin.vue'

function renderPin(
  pinStyle: 'bubble' | 'buttonDot',
  status: 'working' | 'waiting' | 'done' | 'failed' | 'seen'
) {
  render(CanvasAgentPin, { props: { pinStyle, status, label: 'Agent chat' } })
  return {
    pin: screen.getByRole('button', { name: 'Agent chat' }),
    dot: screen.queryByTestId('canvas-agent-pin-dot')
  }
}

describe('canvas agent pin styles', () => {
  it('✦ button + dot has the button shape and the bubble’s dot', () => {
    const { pin, dot } = renderPin('buttonDot', 'waiting')

    expect(pin).toHaveClass('rounded-lg')
    expect(pin).not.toHaveClass('rounded-bl-none')
    expect(pin.className).not.toContain('ring-warning')
    expect(dot).toHaveClass('bg-warning', '-top-0.5', '-right-0.5')
  })

  it.for([
    { status: 'waiting', dot: 'bg-warning' },
    { status: 'done', dot: 'bg-success' },
    { status: 'failed', dot: 'bg-destructive' }
  ] as const)('uses the same $status dot as the bubble', ({ status, dot }) => {
    const buttonDot = renderPin('buttonDot', status).dot?.className
    document.body.innerHTML = ''
    const bubble = renderPin('bubble', status).dot?.className

    expect(buttonDot).toBe(bubble)
    expect(buttonDot).toContain(dot)
  })

  it.for(['working', 'seen'] as const)('shows no dot while %s', (status) => {
    expect(renderPin('buttonDot', status).dot).toBeNull()
  })
})

describe('canvas agent pin as a task badge', () => {
  function renderBadge(status: 'working' | 'waiting' | 'done' | 'seen') {
    render(CanvasAgentPin, {
      props: { status, label: 'Agent chat', taskBadge: true }
    })
    return {
      check: screen.queryByTestId('canvas-agent-pin-check'),
      dot: screen.queryByTestId('canvas-agent-pin-dot')
    }
  }

  it('shows ✓ and no dot for a finished task not seen yet', () => {
    const { check, dot } = renderBadge('done')

    expect(check).toBeInTheDocument()
    expect(dot).not.toBeInTheDocument()
  })

  it.for(['working', 'seen'] as const)('shows no ✓ while %s', (status) => {
    expect(renderBadge(status).check).not.toBeInTheDocument()
  })

  it('keeps the needs-answer dot', () => {
    expect(renderBadge('waiting').dot).toHaveClass('bg-warning')
  })
})
