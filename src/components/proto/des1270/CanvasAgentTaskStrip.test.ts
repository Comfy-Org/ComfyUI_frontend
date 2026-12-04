import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'

import { i18n } from '@/i18n'
import type { CanvasChat } from '@/workbench/extensions/agent/proto/des1270'

import CanvasAgentTaskStrip from './CanvasAgentTaskStrip.vue'

const chat: CanvasChat = {
  id: 'c',
  scope: 'doc:a',
  title: 'Sharper',
  nodeIds: ['1'],
  nodeTitles: ['KSampler'],
  status: 'done',
  messages: [
    { role: 'user', text: 'Make it sharper' },
    { role: 'assistant', text: 'Done' },
    { role: 'user', text: 'Actually go to 40 steps' },
    { role: 'assistant', text: 'Done' }
  ],
  updatedAt: 0
}

describe('CanvasAgentTaskStrip', () => {
  it('shows the last thing asked, and steers the same task from its composer', async () => {
    const user = userEvent.setup()
    const { emitted } = render(CanvasAgentTaskStrip, {
      props: { chat },
      global: { plugins: [i18n] }
    })

    expect(screen.getByText('Actually go to 40 steps')).toBeInTheDocument()
    await user.type(
      screen.getByRole('textbox', { name: 'Reply' }),
      'And 7 CFG{Enter}'
    )
    await user.click(screen.getByRole('button', { name: 'Expand chat' }))

    expect(emitted('reply')).toEqual([
      ['And 7 CFG', { nodeTitles: [], files: [] }]
    ])
    expect(emitted('expand')).toHaveLength(1)
  })
})
