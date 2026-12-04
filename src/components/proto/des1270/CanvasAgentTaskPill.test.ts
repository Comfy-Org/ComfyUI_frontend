import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'

import { i18n } from '@/i18n'
import type { CanvasChat } from '@/workbench/extensions/agent/proto/des1270'

import CanvasAgentTaskPill from './CanvasAgentTaskPill.vue'

function chatWith(overrides: Partial<CanvasChat>): CanvasChat {
  return {
    id: 'c',
    scope: 'doc:a',
    title: 'Sharper',
    nodeIds: ['1'],
    nodeTitles: ['KSampler'],
    status: 'done',
    messages: [{ role: 'user', text: 'Make it sharper' }],
    updatedAt: 0,
    change: { summary: 'Steps 20 → 30 · KSampler' },
    ...overrides
  }
}

function renderPill(chat: CanvasChat) {
  const user = userEvent.setup()
  const { emitted } = render(CanvasAgentTaskPill, {
    props: { chat },
    global: { plugins: [i18n] }
  })
  return { user, emitted }
}

describe('CanvasAgentTaskPill', () => {
  it('shows the working step with Stop while the agent works', async () => {
    const { user, emitted } = renderPill(chatWith({ status: 'working' }))

    expect(screen.getByRole('status')).toHaveTextContent('Changing KSampler…')
    await user.click(screen.getByRole('button', { name: 'Stop' }))

    expect(emitted('stop')).toHaveLength(1)
  })

  it('shows the change in one line with Undo and Run once done', async () => {
    const { user, emitted } = renderPill(chatWith({}))

    await user.click(screen.getByRole('button', { name: 'Undo' }))
    await user.click(screen.getByRole('button', { name: 'Run' }))
    await user.click(
      screen.getByRole('button', { name: 'Steps 20 → 30 · KSampler' })
    )

    expect(emitted('undo')).toHaveLength(1)
    expect(emitted('run')).toHaveLength(1)
    expect(emitted('followUp')).toHaveLength(1)
  })

  it('drops Undo and Run once the change is undone', () => {
    renderPill(
      chatWith({
        change: { summary: 'Steps 20 → 30 · KSampler', undone: true }
      })
    )

    expect(
      screen.getByRole('button', { name: 'Undid: Steps 20 → 30 · KSampler' })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Undo' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Run' })
    ).not.toBeInTheDocument()
  })

  it.for([
    { status: 'waiting', action: 'Answer', said: 'Which one?' },
    { status: 'failed', action: 'Details', said: 'Could not load it.' }
  ] as const)(
    'a $status task shows what the agent said and opens the thread from $action',
    async ({ status, action, said }) => {
      const { user, emitted } = renderPill(
        chatWith({
          status,
          messages: [
            { role: 'user', text: 'Make it sharper' },
            { role: 'assistant', text: said }
          ]
        })
      )

      expect(screen.getByRole('button', { name: said })).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: action }))

      expect(emitted('expand')).toHaveLength(1)
    }
  )
})
