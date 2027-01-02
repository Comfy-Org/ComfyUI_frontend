import type {
  ComponentPropsAndSlots,
  Meta,
  StoryObj,
} from '@storybook/vue3-vite'
import { fn } from 'storybook/test'

import Tag from './Tag.vue'

const meta: Meta<ComponentPropsAndSlots<typeof Tag>> = {
  title: 'Components/Tag',
  component: Tag,
  tags: ['autodocs'],
  argTypes: {
    label: { control: 'text' },
    shape: {
      control: 'select',
      options: ['square', 'rounded', 'overlay'],
    },
    state: {
      control: 'select',
      options: ['default', 'unselected', 'selected'],
    },
    interactive: { control: 'boolean' },
    iconOnly: { control: 'boolean' },
  },
  args: {
    label: 'Tag',
    shape: 'square',
    state: 'default',
    interactive: false,
    onRemove: fn(),
  },
}

export default meta
type Story = StoryObj<ComponentPropsAndSlots<typeof Tag>>

export const Default: Story = {}

export const Rounded: Story = {
  args: {
    label: 'Tag',
    shape: 'rounded',
  },
}

export const Unselected: Story = {
  args: {
    label: 'Tag',
    state: 'unselected',
  },
}

export const Removable: Story = {
  args: {
    label: 'Tag',
    removable: true,
    removeLabel: 'Remove',
  },
}

export const Interactive: Story = {
  args: {
    label: 'A workflow reference with a long descriptive name',
    interactive: true,
    class: 'max-w-48',
  },
}

export const IconOnly: Story = {
  args: {
    label: 'Claude Code',
    iconOnly: true,
    shape: 'rounded',
  },
  render: (args) => ({
    components: { Tag },
    setup: () => ({ args }),
    template: `
      <Tag v-bind="args">
        <template #icon>
          <i class="icon-[comfy--claude] size-3.5" aria-hidden="true" />
        </template>
      </Tag>
    `,
  }),
}

export const AllStates: Story = {
  render: () => ({
    components: { Tag },
    template: `
      <div class="flex flex-col gap-4">
        <div>
          <p class="mb-2 text-xs text-muted-foreground">Square</p>
          <div class="flex items-center gap-2">
            <Tag label="Default" />
            <Tag label="Unselected" state="unselected" />
            <Tag label="Removable" removable remove-label="Remove" />
          </div>
        </div>
        <div>
          <p class="mb-2 text-xs text-muted-foreground">Rounded</p>
          <div class="flex items-center gap-2">
            <Tag label="Default" shape="rounded" />
            <Tag label="Unselected" shape="rounded" state="unselected" />
            <Tag label="Removable" shape="rounded" removable remove-label="Remove" />
          </div>
        </div>
        <div>
          <p class="mb-2 text-xs text-muted-foreground">Icon only (name on hover)</p>
          <div class="flex items-center gap-2">
            <Tag label="Claude Code" icon-only>
              <template #icon><i class="icon-[comfy--claude] size-3.5" aria-hidden="true" /></template>
            </Tag>
            <Tag label="Claude Code" icon-only shape="rounded">
              <template #icon><i class="icon-[comfy--claude] size-3.5" aria-hidden="true" /></template>
            </Tag>
            <Tag label="Claude Code" shape="rounded">
              <template #icon><i class="icon-[comfy--claude] size-3.5" aria-hidden="true" /></template>
            </Tag>
          </div>
        </div>
        <div class="bg-zinc-800 p-2 rounded">
          <p class="mb-2 text-xs text-muted-foreground">Overlay (on images)</p>
          <div class="flex items-center gap-2">
            <Tag label="png" shape="overlay" />
            <Tag label="1.2 MB" shape="overlay" />
          </div>
        </div>
      </div>
    `,
  }),
}

export const TagList: Story = {
  render: () => ({
    components: { Tag },
    template: `
      <div class="flex flex-wrap gap-2">
        <Tag label="JavaScript" />
        <Tag label="TypeScript" />
        <Tag label="Vue.js" />
        <Tag label="React" />
        <Tag label="Node.js" />
        <Tag label="Python" />
        <Tag label="Docker" />
        <Tag label="Kubernetes" />
      </div>
    `,
  }),
}
