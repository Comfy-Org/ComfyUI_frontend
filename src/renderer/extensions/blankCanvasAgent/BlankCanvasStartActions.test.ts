import { render, screen } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import { i18n } from '@/i18n'

import BlankCanvasStartActions from './BlankCanvasStartActions.vue'

function renderActions(props: { showAsk?: boolean } = {}) {
  return render(BlankCanvasStartActions, {
    props,
    global: { plugins: [i18n] }
  })
}

describe('BlankCanvasStartActions', () => {
  it('leads with Add a node and its double-click hint', () => {
    renderActions()

    const rows = screen.getAllByTestId(/^blank-canvas-start-/)
    expect(rows[0]).toHaveAttribute(
      'data-testid',
      'blank-canvas-start-add-node'
    )
    expect(rows[0]).toHaveTextContent('Add a node')
    expect(rows[0]).toHaveTextContent('Double-click anywhere to add a node')
    expect(screen.queryByText('Start from scratch')).toBeNull()
  })

  it('emits addNode when Add a node is chosen', async () => {
    const { emitted } = renderActions()

    await userEvent.click(screen.getByTestId('blank-canvas-start-add-node'))

    expect(emitted('addNode')).toHaveLength(1)
  })

  it('hides Ask agent while the agent panel is open', () => {
    renderActions({ showAsk: false })

    expect(screen.queryByTestId('blank-canvas-start-ask')).toBeNull()
  })
})
