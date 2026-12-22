import { KeybindingImpl } from '@comfyorg/keybindings/keybinding'
import { useKeybindingStore } from '@comfyorg/keybindings/keybindingStore'
import type { Meta, StoryObj } from '@storybook/vue3-vite'

import { CORE_KEYBINDINGS } from '@/platform/keybindings/defaults'

import MarkdownStream from './MarkdownStream.vue'

const meta: Meta<typeof MarkdownStream> = {
  title: 'Workbench/Agent/MarkdownStream',
  component: MarkdownStream,
  parameters: { layout: 'centered' },
  render: (args) => ({
    components: { MarkdownStream },
    setup: () => {
      const keybindingStore = useKeybindingStore()
      for (const value of CORE_KEYBINDINGS) {
        const keybinding = new KeybindingImpl(value)
        if (!keybindingStore.getKeybinding(keybinding.combo)) {
          keybindingStore.addDefaultKeybinding(keybinding)
        }
      }
      return { args }
    },
    template: '<div class="w-[372px]"><MarkdownStream v-bind="args" /></div>',
  }),
}

export default meta
type Story = StoryObj<typeof meta>

export const KeyboardShortcut: Story = {
  args: {
    text: 'Both upscalers are wired. Select the second one and press Ctrl+B to bypass it, then run again.',
  },
}

export const SeveralShortcuts: Story = {
  args: {
    text: [
      'A few things you can do from here:',
      '',
      '- Ctrl+B skips a node without deleting it',
      '- Ctrl+M mutes it instead',
      '- Ctrl+Shift+E turns the selection into a subgraph',
      '- Ctrl+Enter runs the graph',
      '- **Ctrl**+**B** remains one combo across emphasis',
      '- Ctrl/Cmd+B is one cross-platform combo',
      '- Ctrl+C + Ctrl+V stays two shortcuts; Alt++ zooms in',
    ].join('\n'),
  },
}

export const ShortcutBesideCode: Story = {
  args: {
    text: 'The prompt lives on `6.text`. Press Ctrl+Enter when you are happy with it.',
  },
}

export const ShortcutInAnotherLanguage: Story = {
  args: {
    text: '选中第二个放大节点后按 Ctrl+B 旁路它，然后重新运行。',
  },
}

export const WideTable: Story = {
  args: {
    text: [
      'Here are the four end-frame logo images and where each one feeds:',
      '',
      '| Model | Saved file | Feeds | Size |',
      '| --- | --- | --- | --- |',
      '| GPT Image | `rogluess_endframe_logo_gpt` | Seedance ref 8 | 1024×1024 |',
      '| Krea | `rogluess_endframe_logo_krea` | Kling clip 7 | 1024×1024 |',
      '| MOSS | `rogluess_endframe_logo_moss` | LTX clip 7 | 1280×720 |',
      '| Ideogram | `rogluess_endframe_logo_ideogram` | Vidu clip 7 | 1280×720 |',
      '',
      'Run the keyframe stage first, then repoint all four reload nodes to these files.',
    ].join('\n'),
  },
}
