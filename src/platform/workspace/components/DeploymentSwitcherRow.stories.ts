import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { DropdownMenuRadioGroup } from 'reka-ui'

import Menu from '@comfyorg/design-system/menu/Menu'

import DeploymentSwitcherRow from './DeploymentSwitcherRow.vue'

const meta: Meta<typeof DeploymentSwitcherRow> = {
  title: 'Components/DeploymentSwitcher/Row',
  component: DeploymentSwitcherRow,
  tags: ['autodocs'],
  parameters: { layout: 'centered' },
  args: {
    value: 'dep-f24d36bb',
    title: 'Studio Build',
    deployment: 'production',
    detail: 'v2',
    tooltip: 'Studio Build · production · v2',
    tone: 'ready',
    note: null,
    muted: false,
  },
  decorators: [
    (story, { args, parameters }) => ({
      components: { story, Menu, DropdownMenuRadioGroup },
      setup: () => ({ checked: parameters.checked ? args.value : undefined }),
      template: `
        <Menu :open="true" :modal="false" class="w-84">
          <template #trigger><button type="button">Run on</button></template>
          <DropdownMenuRadioGroup :model-value="checked"><story /></DropdownMenuRadioGroup>
        </Menu>`,
    }),
  ],
}

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}

export const Checked: Story = {
  parameters: { checked: true },
}

export const LongBuildName: Story = {
  args: {
    title: 'Wan 2.2 image-to-video with ControlNet depth and face restore',
    tooltip:
      'Wan 2.2 image-to-video with ControlNet depth and face restore · production · v12',
  },
}

export const MissingNodes: Story = {
  args: {
    note: 'Studio Build · production cannot run this workflow. It is missing Power Lora Loader (rgthree) and Image Saver.',
  },
}

export const Statuses: Story = {
  render: (args) => ({
    components: { DeploymentSwitcherRow },
    setup: () => ({
      args,
      rows: [
        { tone: 'ready', deployment: 'production', detail: 'v2' },
        { tone: 'pending', deployment: 'gpu-a100', detail: 'Starting' },
        { tone: 'stopped', deployment: 'staging', detail: 'Stopped' },
        { tone: 'failed', deployment: 'nightly', detail: 'Failed' },
      ],
    }),
    template:
      '<DeploymentSwitcherRow v-for="row in rows" :key="row.tone" v-bind="{ ...args, ...row }" :value="row.tone" />',
  }),
}
