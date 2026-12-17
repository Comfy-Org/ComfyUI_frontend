import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { fn } from 'storybook/test'
import { computed } from 'vue'

import TooltipProvider from '@comfyorg/design-system/tooltip/TooltipProvider'

import BillingAutoTopUpCard from './BillingAutoTopUpCard.vue'
import BillingBanner from './BillingBanner.vue'
import type {
  BillingBannerAction,
  BillingBannerView
} from './billingBannerView'
import { autoTopUpCardCopy } from './__fixtures__/autoTopUpCopy'
import { loaded, notConfiguredSettings } from './__fixtures__/autoTopUpSettings'
import { billingBannerCopy } from './__fixtures__/bannerCopy'

const OVER_LIMIT: BillingBannerView = {
  kind: 'autoTopUpSkipped',
  title: 'Auto top-up skipped',
  body: 'This top-up would cost $21.73 with tax, which is more than the $21.72 left in your monthly limit. You weren’t charged and no credits were added.',
  action: 'changeMonthlyLimit',
  href: 'https://platform.test/profile/billing'
}

const NO_ADDRESS: BillingBannerView = {
  kind: 'autoTopUpSkipped',
  title: 'Auto top-up needs your billing address',
  body: 'We can’t work out tax without a billing address, so we skipped this top-up. You weren’t charged and no credits were added.',
  action: 'updateBillingAddress',
  href: 'https://cloud.comfy.org/?settings=plan-credits&workspace=ws-1'
}

const SKIPPED_OVER_LIMIT = loaded({
  status: 'paused_by_budget',
  paused_by_budget: true,
  paused_by_budget_remainder: true,
  spent_this_cycle_cents: 17828
})

type StoryArgs = InstanceType<typeof BillingAutoTopUpCard>['$props'] & {
  onBannerAction: (action: BillingBannerAction) => void
}

const meta: Meta<StoryArgs> = {
  title: 'Account UI/Billing/Auto top-up with tax',
  component: BillingAutoTopUpCard,
  argTypes: {
    offView: {
      control: 'select',
      options: ['off', 'noPaymentMethod', 'noDefaultPaymentMethod']
    }
  },
  args: {
    copy: autoTopUpCardCopy,
    locale: 'en',
    offView: 'off',
    setup: null,
    limitIncludesTax: true,
    state: loaded(),
    onAction: fn(),
    onRetry: fn(),
    onBannerAction: fn()
  },
  render: (args, { parameters }) => ({
    components: { BillingAutoTopUpCard, BillingBanner, TooltipProvider },
    setup: () => ({
      cardArgs: computed(() =>
        Object.fromEntries(
          Object.entries(args).filter(([key]) => key !== 'onBannerAction')
        )
      ),
      onBannerAction: args.onBannerAction,
      banner: parameters.banner as BillingBannerView | undefined,
      bannerCopy: billingBannerCopy
    }),
    template: `
      <TooltipProvider>
        <div class="flex w-full max-w-[720px] flex-col gap-4 bg-background p-6">
          <BillingBanner
            v-if="banner"
            :view="banner"
            :copy="bannerCopy"
            @action="onBannerAction"
          />
          <BillingAutoTopUpCard v-bind="cardArgs" />
        </div>
      </TooltipProvider>
    `
  })
}

export default meta
type Story = StoryObj<typeof meta>

export const ExistingEnrollment: Story = {}

export const NewEnrollment: Story = {
  args: { state: { kind: 'loaded', settings: notConfiguredSettings } }
}

export const SkippedOverLimit: Story = {
  args: { state: SKIPPED_OVER_LIMIT },
  parameters: { banner: OVER_LIMIT }
}

export const SkippedNoAddress: Story = {
  args: { state: loaded() },
  parameters: { banner: NO_ADDRESS }
}

export const TaxOff: Story = {
  args: { limitIncludesTax: false }
}
