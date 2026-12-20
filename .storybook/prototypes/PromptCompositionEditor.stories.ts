import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { useRefHistory } from '@vueuse/core'
import { expect, within } from 'storybook/test'
import { ref, watch } from 'vue'

import PromptCompositionEditor from '../../src/components/promptComposition/PromptCompositionEditor.vue'

const meta: Meta<typeof PromptCompositionEditor> = {
  title: 'Components/Input/PromptCompositionEditor',
  component: PromptCompositionEditor,
  tags: ['autodocs'],
  parameters: { layout: 'padded' },
  args: {
    readOnly: false,
    modelValue: {
      text: 'A studio photograph of [[subject]].\nSoft window light.',
      variables: [{ id: 'subject', label: 'Subject', value: 'a ceramic cup' }],
    },
  },
  render: (args) => ({
    components: { PromptCompositionEditor },
    setup() {
      const draft = ref({
        text: args.modelValue.text,
        variables: args.modelValue.variables.map((variable) => ({
          ...variable,
        })),
      })
      const history = useRefHistory(draft, { deep: true, capacity: 50 })
      watch(
        () => args.modelValue,
        (value) => {
          draft.value = {
            text: value.text,
            variables: value.variables.map((variable) => ({ ...variable })),
          }
        },
        { deep: true },
      )
      return { args, draft, ...history }
    },
    template: `
      <div class="flex flex-wrap items-start gap-8 text-foreground">
        <section aria-label="Node-width editor" class="w-80 max-w-full rounded-lg border border-border bg-node-component-surface p-4">
          <h2 class="mb-4 font-medium">Node-width editor</h2>
          <PromptCompositionEditor v-model="draft" :read-only="args.readOnly" :can-undo="canUndo" :can-redo="canRedo" @undo="undo" @redo="redo" />
        </section>
        <section aria-label="Standalone editor" class="min-w-0 flex-1 basis-96 rounded-lg border border-border bg-background p-4">
          <h2 class="mb-4 font-medium">Standalone editor · same document</h2>
          <PromptCompositionEditor v-model="draft" :read-only="args.readOnly" :can-undo="canUndo" :can-redo="canRedo" @undo="undo" @redo="redo" />
        </section>
      </div>
    `,
  }),
}

export default meta
type Story = StoryObj<typeof meta>

export const SharedDocument: Story = {
  play: async ({ canvas, userEvent, args }) => {
    if (args.readOnly) return
    const node = within(
      canvas.getByRole('region', { name: 'Node-width editor' }),
    )
    const standalone = within(
      canvas.getByRole('region', { name: 'Standalone editor' }),
    )
    await userEvent.click(node.getByRole('textbox', { name: 'Subject value' }))
    await userEvent.keyboard('{Control>}a{/Control}v')
    await expect(
      standalone.getByRole('textbox', { name: 'Subject value' }),
    ).toHaveValue('v')
    await userEvent.click(standalone.getByRole('button', { name: 'Undo' }))
    await expect(
      node.getByRole('textbox', { name: 'Subject value' }),
    ).toHaveValue('a ceramic cup')
    await expect(
      standalone.getByRole('textbox', { name: 'Subject value' }),
    ).toHaveValue('a ceramic cup')
  },
}
