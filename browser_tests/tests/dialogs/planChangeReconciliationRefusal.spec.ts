import { expect } from '@playwright/test'

import {
  cloudAppExpect,
  cloudAppFixture as test,
} from '@e2e/fixtures/cloudAppFixture'
import { PlanChangeCheckout } from '@e2e/fixtures/components/PlanChangeCheckout'
import { BILLING_RECONCILIATION_REQUIRED } from '@e2e/fixtures/data/planChangeRefusal'
import { billingClient } from '@e2e/fixtures/utils/billingClient'
import { setupRefusedPlanChange } from '@e2e/fixtures/utils/planChangeRefusalMocks'
import { keepPricingTableInApp } from '@e2e/fixtures/utils/platformPlans'

test.describe(
  'Plan change refused until billing is reconciled',
  { tag: '@cloud' },
  () => {
    test.describe.configure({ timeout: 60_000 })

    test.beforeEach(({ page }) => keepPricingTableInApp(page))

    test('shows the contact-support message when the quote is refused', async ({
      page,
      toast,
    }) => {
      const requests = await setupRefusedPlanChange(page, {
        refusedCall: 'preview-subscribe',
        refusal: BILLING_RECONCILIATION_REQUIRED,
      })
      const checkout = new PlanChangeCheckout(page)

      await checkout.openCreatorAnnualUpgrade()

      await cloudAppExpect(
        toast.toastErrors.filter({
          hasText: BILLING_RECONCILIATION_REQUIRED.message,
        }),
      ).toBeVisible()
      await expect(checkout.pricingHeading).toBeVisible()
      await expect(checkout.confirmHeading).toHaveCount(0)
      expect(requests.preview).toHaveLength(1)
      expect(requests.subscribe).toHaveLength(0)
    })

    for (const { rail, sdkSubscribeRouteMissing, clients } of [
      { rail: 'SDK', sdkSubscribeRouteMissing: false, clients: ['sdk'] },
      {
        rail: 'legacy',
        sdkSubscribeRouteMissing: true,
        clients: ['sdk', 'legacy'],
      },
    ]) {
      test(`shows the contact-support message and keeps the confirm step when the ${rail} subscribe is refused`, async ({
        page,
        toast,
      }) => {
        const requests = await setupRefusedPlanChange(page, {
          refusedCall: 'subscribe',
          refusal: BILLING_RECONCILIATION_REQUIRED,
          sdkSubscribeRouteMissing,
        })
        const checkout = new PlanChangeCheckout(page)
        await checkout.openCreatorAnnualUpgrade()
        await cloudAppExpect(checkout.confirmHeading).toBeVisible()

        await checkout.confirmButton.click()

        await expect(
          toast.toastErrors.filter({
            hasText: BILLING_RECONCILIATION_REQUIRED.message,
          }),
        ).toBeVisible()
        await expect(checkout.confirmHeading).toBeVisible()
        await expect(checkout.confirmButton).toBeEnabled()
        await expect(checkout.successHeading).toHaveCount(0)
        expect(requests.subscribe.map(billingClient)).toEqual(clients)
      })
    }
  },
)
