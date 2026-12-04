import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'

import { i18n } from '@/i18n'
import type { CanvasSnippet } from '@/workbench/extensions/agent/canvasSnippets/canvasSnippetStore'
import { toTurnId } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import type { AssistantMessage } from '@/workbench/extensions/agent/services/agent/agentMessageParts'

import CanvasSnippetCard from './CanvasSnippetCard.vue'

const snippet: CanvasSnippet = {
  id: 's',
  nodeIds: ['8', '9'],
  nodeTitles: ['VAE Decode', 'Save Image'],
  userTurnId: toTurnId('u'),
  replyTurnId: toTurnId('r'),
  status: 'needsYou',
  read: false
}

const reply: AssistantMessage = {
  id: toTurnId('r'),
  role: 'assistant',
  streaming: false,
  thinking: false,
  parts: [
    { type: 'text', text: 'I can do that on VAE Decode.', state: 'done' },
    {
      type: 'askUser',
      askId: 'ask-r',
      prompt: 'Which upscaler should I add after it?',
      options: [
        { id: 'ultrasharp', label: '4x-UltraSharp' },
        { id: 'realesrgan', label: 'RealESRGAN 2×' }
      ],
      minSelections: 1,
      maxSelections: 1,
      allowOther: false
    }
  ]
}

describe('CanvasSnippetCard', () => {
  it('shows only its exchange, answers from the card, and opens the chat or replies into it', async () => {
    const user = userEvent.setup()
    const { emitted } = render(CanvasSnippetCard, {
      props: { snippet, question: 'Upscale this', reply },
      global: { plugins: [i18n] }
    })

    expect(screen.getByText('Upscale this')).toBeInTheDocument()
    expect(screen.getByText('VAE Decode +1')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '4x-UltraSharp' }))
    await user.click(screen.getByRole('button', { name: 'Open in chat' }))
    await user.type(
      screen.getByRole('textbox', { name: 'Reply in the chat' }),
      'Use 2× instead{Enter}'
    )
    await user.click(screen.getByRole('button', { name: 'Close' }))

    expect(emitted('answer')).toEqual([['ask-r', 'ultrasharp']])
    expect(emitted('openInChat')).toHaveLength(1)
    expect(emitted('followUp')).toEqual([['Use 2× instead']])
    expect(emitted('close')).toHaveLength(1)
  })
})
