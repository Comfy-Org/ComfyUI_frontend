import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'
import { h } from 'vue'

import { i18n } from '@/i18n'

import CanvasAgentHistoryMenu from './CanvasAgentHistoryMenu.vue'
import type { HistoryMenuRow } from './chatHistoryMenu'

const now = Date.now()
const rows: HistoryMenuRow[] = [
  {
    id: 'a',
    title: 'Blurry faces',
    updatedAt: now,
    subtitle: 'KSampler',
    status: 'working'
  },
  {
    id: 'b',
    title: 'What are these nodes',
    updatedAt: now - 1,
    subtitle: 'CLIP Text Encode (Prompt) +1',
    status: 'failed'
  },
  { id: 'c', title: 'Portrait ideas', updatedAt: now - 2 }
]

async function openMenu(currentId: string | null = 'a') {
  const user = userEvent.setup()
  const { emitted } = render(CanvasAgentHistoryMenu, {
    props: { rows, currentId },
    slots: { default: () => h('button', { type: 'button' }, 'History') },
    global: { plugins: [i18n] }
  })
  await user.click(screen.getByRole('button', { name: 'History' }))
  return { user, emitted }
}

describe('CanvasAgentHistoryMenu', () => {
  it('lists the chats with the current one checked', async () => {
    await openMenu('a')

    const options = screen.getAllByRole('option')
    expect(options.map((o) => o.textContent)).toEqual([
      expect.stringContaining('Blurry faces'),
      expect.stringContaining('What are these nodes'),
      expect.stringContaining('Portrait ideas')
    ])
    expect(options[0]).toHaveAttribute('aria-selected', 'true')
    expect(screen.getAllByTestId('chat-history-menu-current')).toHaveLength(1)
  })

  it('filters as you type and selects with a click', async () => {
    const { user, emitted } = await openMenu()

    await user.type(
      screen.getByRole('textbox', { name: 'Search chats…' }),
      'clip'
    )
    expect(screen.getAllByRole('option')).toHaveLength(1)

    await user.click(
      screen.getByRole('option', { name: /What are these nodes/ })
    )
    expect(emitted().select).toEqual([['b']])
  })

  it('highlights the first chat, moves with the arrow keys and selects with Enter', async () => {
    const { user, emitted } = await openMenu(null)

    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowUp}{Enter}')

    expect(emitted().select).toEqual([['b']])
  })

  it('says when nothing matches', async () => {
    const { user } = await openMenu()

    await user.type(
      screen.getByRole('textbox', { name: 'Search chats…' }),
      'zzz'
    )

    expect(screen.queryAllByRole('option')).toHaveLength(0)
    expect(screen.getByText('No chats match')).toBeInTheDocument()
  })

  it('closes on Escape', async () => {
    const { user } = await openMenu()

    await user.keyboard('{Escape}')

    expect(screen.queryByTestId('chat-history-menu')).not.toBeInTheDocument()
  })
})
