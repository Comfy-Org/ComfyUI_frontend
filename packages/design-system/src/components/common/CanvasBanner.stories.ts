import Button from '@comfyorg/design-system/button/Button'
import type {
  ComponentPropsAndSlots,
  Meta,
  StoryObj,
} from '@storybook/vue3-vite'

import CanvasBanner from './CanvasBanner.vue'

const meta: Meta<ComponentPropsAndSlots<typeof CanvasBanner>> = {
  title: 'Components/CanvasBanner',
  component: CanvasBanner,
  tags: ['autodocs'],
  argTypes: {
    accent: { control: 'text' },
    size: { control: 'select', options: ['sm', 'md'] },
  },
  args: { accent: 'border-l-primary', size: 'md' },
}

export default meta
type Story = StoryObj<ComponentPropsAndSlots<typeof CanvasBanner>>

export const Default: Story = {
  render: (args) => ({
    components: { Button, CanvasBanner },
    setup: () => ({ args }),
    template: `
      <CanvasBanner v-bind="args" class="w-fit">
        <template #title>Select nodes on the canvas</template>
        <template #description>Press Esc to stop</template>
        <template #actions><Button size="sm">Exit</Button></template>
      </CanvasBanner>
    `,
  }),
}

export const Small: Story = {
  args: { accent: undefined, size: 'sm' },
  render: (args) => ({
    components: { Button, CanvasBanner },
    setup: () => ({ args }),
    template: `
      <CanvasBanner v-bind="args" class="w-fit">
        <template #icon>
          <i class="icon-[lucide--check] text-success" aria-hidden="true" />
        </template>
        <template #title>3 nodes edited</template>
        <template #actions><Button size="sm">View</Button></template>
      </CanvasBanner>
    `,
  }),
}

export const SmallWithAccent: Story = {
  ...Small,
  args: { accent: 'border-l-success', size: 'sm' },
}
