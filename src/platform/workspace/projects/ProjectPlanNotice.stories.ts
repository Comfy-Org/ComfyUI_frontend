import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { fn } from 'storybook/test'

import ProjectPlanNotice from './ProjectPlanNotice.vue'

const meta: Meta<typeof ProjectPlanNotice> = {
  title: 'Components/Projects/PlanNotice',
  component: ProjectPlanNotice,
  tags: ['autodocs'],
  parameters: { layout: 'padded' },
  args: {
    icon: 'icon-[lucide--info]',
    title: "You've reached your project limit",
    message: 'Your plan includes 3 projects. Upgrade to create more.',
    actionLabel: 'Upgrade plan',
    onAction: fn()
  }
}

export default meta
type Story = StoryObj<typeof meta>

export const LimitReached: Story = {}

export const Frozen: Story = {
  args: {
    icon: 'icon-[lucide--lock]',
    title: 'This project is read-only',
    message:
      'You can view your work, but editing and running are unavailable while this project is frozen.',
    actionLabel: 'Manage plan'
  }
}
