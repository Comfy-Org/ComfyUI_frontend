import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'

import { i18n } from '@/i18n'

import StartScreenChips from './StartScreenChips.vue'

const renderChips = (props: { composing?: boolean; showAsk?: boolean } = {}) =>
  render(StartScreenChips, { props, global: { plugins: [i18n] } })

describe('StartScreenChips', () => {
  it('offers the start actions in order, reflects composing/showAsk, and emits picked files', async () => {
    const { emitted, rerender } = renderChips()
    expect(
      screen.getAllByRole('button').map((button) => button.textContent.trim()),
    ).toEqual(['Templates', 'Open a file', 'Ask agent'])

    const file = new File(['{}'], 'flow.json', { type: 'application/json' })
    await userEvent.upload(screen.getByTestId('new-tab-start-file-input'), file)
    expect(emitted('openFile')).toEqual([[file]])

    await rerender({ composing: true, showAsk: true })
    expect(screen.getByRole('button', { name: 'Ask agent' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )

    await rerender({ composing: false, showAsk: false })
    expect(screen.queryByRole('button', { name: 'Ask agent' })).toBeNull()
  })

  it.for([
    { chip: 'Templates', hint: 'Browse ready-made workflows' },
    {
      chip: 'Open a file',
      hint: 'Load a workflow from a .json, image, or video',
    },
    { chip: 'Ask agent', hint: 'Describe what you want to make' },
  ])(
    'explains $chip in a tooltip on keyboard focus',
    async ({ chip, hint }) => {
      renderChips()
      await userEvent.tab()
      while (document.activeElement?.textContent.trim() !== chip)
        await userEvent.tab()
      expect(await screen.findByRole('tooltip')).toHaveTextContent(hint)
    },
  )
})
