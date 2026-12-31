import type { CreditsFlyoutState } from '@comfyorg/account-core/billing'
import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { fn } from 'storybook/test'

import PlanRequiredCallout from '#/billing/PlanRequiredCallout.vue'
import { creditsBreakdownCopy } from '#/billing/tab/__fixtures__/creditsCardCopy'
import BillingCreditsBreakdown from '#/billing/tab/BillingCreditsBreakdown.vue'

const FULL_NOTE = {
  title: 'You need a Cloud plan to run workflows on Cloud',
  body: "Buying credits doesn't start a plan.",
  action: 'Choose a plan',
}

const COMPACT_FREE_RUNS = {
  title: "After your free Cloud runs, you'll need a plan",
  body: '',
  action: 'Choose a Cloud plan',
}

const COMPACT_NO_FREE_RUNS = {
  title: "You're out of free Cloud runs",
  body: '',
  action: 'Choose a Cloud plan',
}

const NO_PLAN: CreditsFlyoutState = { kind: 'noPlan', topUpCents: 0 }

const flyoutRowClass =
  'flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-lg border-none bg-transparent p-2 text-left text-sm font-normal hover:bg-accent focus-visible:bg-accent focus-visible:outline-none justify-start'

const meta: Meta<typeof PlanRequiredCallout> = {
  title: 'Account UI/Billing/PlanRequiredCallout',
  component: PlanRequiredCallout,
  tags: ['autodocs'],
  args: {
    note: FULL_NOTE,
    compact: false,
    onChoosePlan: fn(),
  },
  argTypes: {
    compact: { control: 'boolean' },
  },
  decorators: [
    (story) => ({
      components: { story },
      template: '<div class="max-w-md bg-background p-6"><story /></div>',
    }),
  ],
}

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}

function flyoutStory(
  note: { title: string; body: string; action?: string },
  compact: boolean,
): Story {
  return {
    args: { note, compact, calloutClass: 'text-xs' },
    decorators: [
      (story) => ({
        components: { story, BillingCreditsBreakdown },
        setup() {
          return {
            copy: creditsBreakdownCopy,
            state: NO_PLAN,
            flyoutRowClass,
          }
        },
        template: `
          <div
            class="w-64 rounded-xl border border-border bg-background"
            data-testid="credits-flyout-frame"
          >
            <div class="flex flex-col gap-1 py-2" data-testid="credits-flyout">
              <BillingCreditsBreakdown
                :state="state"
                :copy="copy"
                locale="en"
              >
                <template #topUpNote>
                  <story />
                </template>
              </BillingCreditsBreakdown>
              <div class="border-t border-border" role="separator" />
              <div class="flex flex-col px-2">
                <button type="button" :class="flyoutRowClass">
                  <i class="icon-[lucide--plus] text-muted-foreground" />
                  <span>Add credits</span>
                </button>
                <button type="button" :class="flyoutRowClass">
                  <i
                    class="icon-[lucide--receipt-text] text-muted-foreground"
                  />
                  <span>Billing settings</span>
                </button>
              </div>
            </div>
          </div>
        `,
      }),
    ],
  }
}

export const CompactFreeRuns: Story = flyoutStory(COMPACT_FREE_RUNS, true)

export const CompactNoFreeRuns: Story = flyoutStory(COMPACT_NO_FREE_RUNS, true)

export const CompactWithoutAction: Story = flyoutStory(
  { title: COMPACT_NO_FREE_RUNS.title, body: '' },
  true,
)
