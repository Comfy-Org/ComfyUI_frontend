import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, within } from 'storybook/test'

import PromptCompositionPrototype from './PromptCompositionPrototype.vue'

const meta: Meta<typeof PromptCompositionPrototype> = {
  title: 'Components/Input/PromptCompositionPrototype',
  component: PromptCompositionPrototype,
  tags: ['autodocs'],
  parameters: { layout: 'padded' },
  args: {
    readOnly: false,
    initialText:
      'A studio photograph of a ceramic cup.\nSoft window light, with room for a headline.',
    initialVariables: [],
  },
}

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}

export const WithReferences: Story = {
  args: {
    initialText:
      'summary: Replace the subject in <Video 1> with [[subject]] from <Picture 1>.\nKeep the original camera movement and <Audio 1>.\n<d>[English] <whisper>Hello there. <pause> Over here.</d> <Video 4>',
    initialReferenceFormat: 'minimax-h3',
    initialVariables: [
      {
        id: 'subject',
        label: 'Subject',
        value: 'a person wearing a blue jacket',
      },
    ],
  },
  play: async ({ canvas, userEvent, canvasElement }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Expand' }))
    const page = within(canvasElement.ownerDocument.body)
    const dialog = within(page.getByRole('dialog'))
    await userEvent.hover(
      within(dialog.getByLabelText('References in this prompt')).getByText(
        '<Video 4>',
      ),
    )
    await expect(
      await page.findByRole('tooltip', {
        name: 'MiniMax H3 takes up to 3 videos',
      }),
    ).toBeInTheDocument()
  },
}
