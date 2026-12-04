import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'

import { i18n } from '@/i18n'
import type {
  CanvasChat,
  ChatActor
} from '@/workbench/extensions/agent/proto/des1270'

import CanvasAgentActorCard from './CanvasAgentActorCard.vue'

const actor: ChatActor = {
  leadId: 'lead',
  name: 'Milo',
  tone: 'plum',
  kind: 'upscaler',
  task: 'Swap upscaler',
  step: 'Swapping upscaler…',
  startedAt: 0
}

function renderCard(status: CanvasChat['status'], withActor: ChatActor) {
  const user = userEvent.setup()
  const chat: CanvasChat = {
    id: 'sub',
    scope: 'doc:a',
    title: 'Swap upscaler',
    nodeIds: ['8'],
    nodeTitles: ['VAE Decode'],
    status,
    messages: [],
    updatedAt: 0,
    actor: withActor
  }
  const { emitted } = render(CanvasAgentActorCard, {
    props: { chat, actor: withActor },
    global: { plugins: [i18n] }
  })
  return { user, emitted }
}

describe('CanvasAgentActorCard', () => {
  it('answers the question from a choice, with the cost on the button', async () => {
    const { user, emitted } = renderCard('waiting', {
      ...actor,
      question: {
        text: 'Which upscaler should I swap in?',
        choices: [
          { label: '4x-UltraSharp', hint: 'Recommended', cost: 8 },
          { label: 'Keep the current output' }
        ]
      }
    })

    expect(screen.getByLabelText('8 credits')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /4x-UltraSharp/ }))

    expect(emitted('answer')).toEqual([['4x-UltraSharp']])
  })

  it.for([
    { status: 'working', action: 'Stop', event: 'stop' },
    { status: 'failed', action: 'Retry', event: 'retry' }
  ] as const)(
    'a $status actor shows its step and offers $action',
    async ({ status, action, event }) => {
      const { user, emitted } = renderCard(status, actor)

      expect(screen.getByText('Swapping upscaler…')).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: action }))
      await user.click(screen.getByRole('button', { name: 'Open thread' }))

      expect(emitted(event)).toHaveLength(1)
      expect(emitted('openThread')).toHaveLength(1)
    }
  )
})
