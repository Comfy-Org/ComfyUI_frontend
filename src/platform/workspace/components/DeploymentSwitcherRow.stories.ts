import Menu from '@comfyorg/design-system/menu/Menu'
import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { DropdownMenuRadioGroup } from 'reka-ui'

import DeploymentSwitcherRow from './DeploymentSwitcherRow.vue'

const meta: Meta<typeof DeploymentSwitcherRow> = {
  title: 'Components/DeploymentSwitcher/Row',
  component: DeploymentSwitcherRow,
  tags: ['autodocs'],
  parameters: { layout: 'centered' },
  args: {
    value: 'dep-f24d36bb',
    title: 'production',
    deployment: 'Studio Build',
    detail: 'v2',
    tooltip: 'production · Studio Build · v2',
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

/** The row this browser runs on. */
export const Checked: Story = {
  parameters: { checked: true },
}

/** A deployment name too long for its column; hovering spells it out. */
export const LongDeploymentName: Story = {
  args: {
    title: 'Wan 2.2 image-to-video with ControlNet depth and face restore',
    tooltip:
      'Wan 2.2 image-to-video with ControlNet depth and face restore · Studio Build · v12',
  },
}

/** A deployment that cannot run the open workflow; hovering names the nodes. */
export const MissingNodes: Story = {
  args: {
    note: 'production · Studio Build cannot run this workflow. It is missing Power Lora Loader (rgthree) and Image Saver.',
  },
}

/** Every status side by side, in the same columns. */
export const Statuses: Story = {
  render: (args) => ({
    components: { DeploymentSwitcherRow },
    setup: () => ({
      args,
      rows: [
        { tone: 'ready', title: 'production', detail: 'v2' },
        { tone: 'pending', title: 'gpu-a100', detail: 'Starting' },
        { tone: 'stopped', title: 'staging', detail: 'Stopped' },
        { tone: 'failed', title: 'nightly', detail: 'Failed' },
      ],
    }),
    template:
      '<DeploymentSwitcherRow v-for="row in rows" :key="row.tone" v-bind="{ ...args, ...row }" :value="row.tone" />',
  }),
}
