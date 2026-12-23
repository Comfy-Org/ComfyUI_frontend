import type { Meta, StoryObj } from '@storybook/vue3-vite'

import {
  getAccountStorageScope,
  StorageKeys,
} from '@/platform/workflow/persistence/base/storageKeys'

import '@/workbench/extensions/agent/agentPanel.css'

import RunNoticeBanner from './RunNoticeBanner.vue'

const DISMISSED_STORAGE_KEY = StorageKeys.agentRunNoticeDismissed(
  getAccountStorageScope(),
)

// The banner hides itself for good once dismissed, and the flag is shared
// localStorage rather than a prop. Clearing it per story keeps a dismissal in
// one story from blanking every later snapshot.
function withFreshDismissal() {
  localStorage.removeItem(DISMISSED_STORAGE_KEY)
  return {
    template:
      '<div class="agent-scope w-[388px] bg-secondary p-4"><story /></div>',
  }
}

const meta: Meta<typeof RunNoticeBanner> = {
  title: 'Agent/RunNoticeBanner',
  component: RunNoticeBanner,
  tags: ['autodocs'],
  args: { genericNoticeReady: true },
  parameters: { layout: 'centered' },
  globals: { theme: 'dark' },
  decorators: [withFreshDismissal],
}

export default meta
type Story = StoryObj<typeof meta>

/** No target bound yet, so the generic run-permissions copy renders. */
export const Default: Story = {}

export const Expanded: Story = {
  args: { expanded: true },
}

export const Unavailable: Story = {
  args: { context: 'unavailable' },
}

// The left rule and the icon are the two neutral marks on the card, and both
// have to stay legible when base-background flips. Light covers the half that
// the dark-default stories above do not.
export const DefaultLight: Story = {
  globals: { theme: 'light' },
}
