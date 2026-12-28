import Button from '@comfyorg/design-system/button/Button'
import type {
  ComponentPropsAndSlots,
  Meta,
  StoryObj,
} from '@storybook/vue3-vite'

import Notice from './Notice.vue'

/** Panel notice: a card with a colored left band, an icon, text, and an optional link, action row and dismiss. */
const meta: Meta<ComponentPropsAndSlots<typeof Notice>> = {
  title: 'Components/Notice',
  component: Notice,
  tags: ['autodocs'],
  args: { band: 'info', dismissible: true, dismissLabel: 'Dismiss' },
  argTypes: {
    band: { control: 'select', options: ['info', 'warning', 'muted'] },
  },
  decorators: [() => ({ template: '<div class="w-93"><story /></div>' })],
}

export default meta
type Story = StoryObj<ComponentPropsAndSlots<typeof Notice>>

const learnMore = `<template #link>
  <Button variant="link" size="unset" as="a" href="https://docs.comfy.org" target="_blank" rel="noopener noreferrer" class="inline p-0 text-sm/5 font-normal text-foreground underline underline-offset-4">Learn more</Button>
</template>`

export const Default: Story = {
  render: (args: ComponentPropsAndSlots<typeof Notice>) => ({
    components: { Notice, Button },
    setup: () => ({ args }),
    template: `<Notice v-bind="args">Comfy Agent uses your workspace credits. Costs vary by model and request.${learnMore}</Notice>`,
  }),
}

/** Right-aligned action on its own row: for the thing to click. */
export const WithAction: Story = {
  args: { band: 'muted', dismissible: false },
  render: (args: ComponentPropsAndSlots<typeof Notice>) => ({
    components: { Notice, Button },
    setup: () => ({ args }),
    template: `<Notice v-bind="args">
      You're viewing a different workflow from the target.
      <template #actions><Button variant="outline" size="sm">Show target</Button></template>
    </Notice>`,
  }),
}

/** Icon swapped through the icon slot; it takes the band color. */
export const CustomIcon: Story = {
  args: { band: 'muted' },
  render: (args: ComponentPropsAndSlots<typeof Notice>) => ({
    components: { Notice },
    setup: () => ({ args }),
    template: `<Notice v-bind="args">
      <template #icon><i class="icon-[lucide--hourglass]" /></template>
      You've reached today's agent limit.
    </Notice>`,
  }),
}

export const AllBands: Story = {
  render: () => ({
    components: { Notice },
    template: `
      <div class="flex flex-col gap-3">
        <Notice band="info" dismissible dismiss-label="Dismiss">Info band</Notice>
        <Notice band="warning" dismissible dismiss-label="Dismiss">Warning band</Notice>
        <Notice band="muted" dismissible dismiss-label="Dismiss">Muted band</Notice>
      </div>`,
  }),
}

export const LongText: Story = {
  render: (args: ComponentPropsAndSlots<typeof Notice>) => ({
    components: { Notice, Button },
    setup: () => ({ args }),
    template: `<Notice v-bind="args">You've used your free agent credits. Further agent activity uses your workspace credits, which may include paid credits. Costs vary by model, request length and the tools the agent calls.${learnMore}</Notice>`,
  }),
}
