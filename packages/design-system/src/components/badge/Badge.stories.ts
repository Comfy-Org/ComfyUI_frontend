import type {
  ComponentPropsAndSlots,
  Meta,
  StoryObj,
} from '@storybook/vue3-vite'
import { fn } from 'storybook/test'

import Badge from './Badge.vue'

const severities = [
  'default',
  'contrast',
  'primary',
  'secondary',
  'muted',
  'danger',
  'info',
  'success',
  'warning',
] as const

const meta = {
  title: 'Components/Badge',
  component: Badge,
  tags: ['autodocs'],
  args: {
    default: 'Badge',
    variant: 'tag',
    severity: 'secondary',
    removable: false,
    removeLabel: 'Remove badge',
    onRemove: fn(),
  },
  argTypes: {
    default: { control: 'text' },
    icon: { control: false },
    removable: { control: 'boolean' },
    removeLabel: { control: 'text', if: { arg: 'removable' } },
    variant: {
      control: 'select',
      options: [
        'tag',
        'chip',
        'badge',
        'compact',
        'status',
        'label',
        'circle',
        'outline',
        'square',
        'pill',
        'dot',
      ],
    },
    severity: {
      control: 'select',
      options: severities,
    },
  },
  render: (args) => ({
    components: { Badge },
    setup: () => ({ args }),
    template: '<Badge v-bind="args">{{ args.default }}</Badge>',
  }),
} satisfies Meta<ComponentPropsAndSlots<typeof Badge>>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}
export const RemovableChip: Story = {
  args: {
    variant: 'chip',
    removable: true,
    default: 'Filter',
  },
}
export const Severities: Story = {
  parameters: {
    controls: { exclude: ['severity', 'default'] },
  },
  render: (args) => ({
    components: { Badge },
    setup: () => ({ args, severities }),
    template: `
      <div class="flex flex-wrap gap-2">
        <Badge
          v-for="severity in severities"
          :key="severity"
          v-bind="args"
          :severity="severity"
        >{{ severity }}</Badge>
      </div>`,
  }),
}
export const Status: Story = {
  args: { variant: 'status' },
  parameters: {
    controls: { exclude: ['severity', 'default'] },
    docs: {
      description: {
        story:
          'Use `status` for state labels (running, failed, warning) where every severity should carry the same weight. `compact` keeps solid danger and warning fills for alerts.',
      },
    },
  },
  render: (args) => ({
    components: { Badge },
    setup: () => ({ args }),
    template: `
      <div class="flex flex-wrap gap-2">
        <Badge v-bind="args" severity="success">Running</Badge>
        <Badge v-bind="args" severity="danger">Install failed</Badge>
        <Badge v-bind="args" severity="warning">Warning</Badge>
        <Badge v-bind="args" severity="info">Updating</Badge>
        <Badge v-bind="args" severity="muted">Stopped</Badge>
      </div>`,
  }),
}
