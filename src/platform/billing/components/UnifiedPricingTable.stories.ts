import type { Meta, StoryObj } from '@storybook/vue3-vite'

import UnifiedPricingTable from './UnifiedPricingTable.vue'

const meta: Meta<typeof UnifiedPricingTable> = {
  title: 'Components/UnifiedPricingTable',
  component: UnifiedPricingTable,
  tags: ['autodocs'],
  parameters: { layout: 'fullscreen' },
  argTypes: {
    initialPlanMode: {
      control: 'inline-radio',
      options: ['personal', 'team'],
    },
  },
  decorators: [
    (story) => ({
      components: { story },
      template:
        '<div class="mx-auto max-w-[1328px] bg-background p-8"><story /></div>',
    }),
  ],
}

export default meta
type Story = StoryObj<typeof meta>

export const Personal: Story = {
  args: { initialPlanMode: 'personal' },
}

export const TeamPlan: Story = {
  args: { initialPlanMode: 'team' },
}
