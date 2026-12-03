import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'

import { i18n } from '@/i18n'

import StartScreenChips from './StartScreenChips.vue'

function renderChips(props: { composing?: boolean; showAsk?: boolean } = {}) {
  return render(StartScreenChips, { props, global: { plugins: [i18n] } })
}

describe('StartScreenChips', () => {
  it('offers the start actions in order', () => {
    renderChips()

    expect(
      screen.getAllByRole('button').map((button) => button.textContent.trim())
    ).toEqual(['Templates', 'Open a file', 'Add a node', 'Ask agent'])
  })

  it('hides Ask agent while the agent panel is open', () => {
    renderChips({ showAsk: false })

    expect(screen.queryByRole('button', { name: 'Ask agent' })).toBeNull()
  })

  it('shows Ask agent as on while composing', () => {
    renderChips({ composing: true })

    expect(screen.getByRole('button', { name: 'Ask agent' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
  })

  it('passes on the file the user picks', async () => {
    const { emitted } = renderChips()
    const file = new File(['{}'], 'flow.json', { type: 'application/json' })

    await userEvent.upload(screen.getByTestId('new-tab-start-file-input'), file)

    expect(emitted('openFile')).toEqual([[file]])
  })

  it('asks for node search from Add a node', async () => {
    const { emitted } = renderChips()

    await userEvent.click(screen.getByRole('button', { name: 'Add a node' }))

    expect(emitted('addNode')).toHaveLength(1)
  })
})
