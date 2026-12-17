import type { Meta, StoryObj } from '@storybook/vue3-vite'

import { fixtureBillingAddressPort } from '@/platform/billing/billingAddress/__fixtures__/billingAddressFixtures'
import type { BillingAddressStatusFixture } from '@/platform/billing/billingAddress/__fixtures__/billingAddressFixtures'

import BillingAddressCorrectionBanner from './BillingAddressCorrectionBanner.vue'

const meta: Meta<typeof BillingAddressCorrectionBanner> = {
  title: 'Platform/Workspace/BillingAddressCorrectionBanner',
  component: BillingAddressCorrectionBanner,
  parameters: { layout: 'fullscreen' }
}

export default meta
type Story = StoryObj<typeof BillingAddressCorrectionBanner>

function served(fixture: BillingAddressStatusFixture): Story {
  return {
    render: () => ({
      components: { BillingAddressCorrectionBanner },
      setup: () => ({ port: fixtureBillingAddressPort([fixture]) }),
      template: `
        <div class="flex flex-col gap-12 bg-base-background p-6">
          <BillingAddressCorrectionBanner :port="port" />
          <section class="flex flex-col gap-3">
            <h2 class="m-0 text-base font-medium text-foreground">Plan</h2>
            <div class="rounded-xl border border-border px-5 py-4 text-sm text-foreground">Standard</div>
          </section>
        </div>`
    })
  }
}

export const OwnerCorrectionRequired = served('ownerInvalid')
export const Member = served('member')
export const Unavailable = served('unavailable')
export const WrongWorkspace = served('wrongWorkspace')
