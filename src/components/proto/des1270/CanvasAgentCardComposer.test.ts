import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'

import { i18n } from '@/i18n'
import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'

import CanvasAgentCardComposer from './CanvasAgentCardComposer.vue'

function renderComposer(running = false) {
  const user = userEvent.setup()
  const { emitted } = render(CanvasAgentCardComposer, {
    props: { running, placeholder: 'Reply' },
    global: { plugins: [i18n] }
  })
  return { user, emitted }
}

function selectNodes(...titles: string[]) {
  useCanvasStore().canvas = fromPartial<LGraphCanvas>({
    selectedItems: new Set(titles.map((title) => new LGraphNode(title))),
    selectNodes: vi.fn()
  })
}

describe('CanvasAgentCardComposer', () => {
  it('sends the text with the selected nodes and attached files, then clears', async () => {
    const { user, emitted } = renderComposer()
    selectNodes('KSampler', 'VAE Decode')

    await user.click(screen.getByRole('button', { name: 'Add to prompt' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Nodes' }))
    await user.upload(
      screen.getByTestId('canvas-agent-card-file-input'),
      new File(['x'], 'ref.png', { type: 'image/png' })
    )
    await user.type(screen.getByRole('textbox', { name: 'Reply' }), 'Fix it')
    await user.click(screen.getByRole('button', { name: 'Send' }))

    expect(emitted('send')).toEqual([
      ['Fix it', { nodeTitles: ['KSampler', 'VAE Decode'], files: ['ref.png'] }]
    ])
    expect(screen.getByRole('textbox', { name: 'Reply' })).toHaveValue('')
    expect(screen.queryByText('ref.png')).not.toBeInTheDocument()
  })

  it('removes a chip before sending', async () => {
    const { user, emitted } = renderComposer()
    selectNodes('KSampler')

    await user.click(screen.getByRole('button', { name: 'Add to prompt' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Nodes' }))
    await user.click(screen.getByRole('button', { name: 'Remove' }))
    await user.type(screen.getByRole('textbox', { name: 'Reply' }), 'Hi{Enter}')

    expect(emitted('send')).toEqual([['Hi', { nodeTitles: [], files: [] }]])
  })

  it('turns send into stop while the agent works', async () => {
    const { user, emitted } = renderComposer(true)

    await user.click(screen.getByRole('button', { name: 'Stop' }))

    expect(emitted('stop')).toHaveLength(1)
    expect(
      screen.queryByRole('button', { name: 'Send' })
    ).not.toBeInTheDocument()
  })

  it('keeps send off until there is text', () => {
    renderComposer()

    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
  })
})
