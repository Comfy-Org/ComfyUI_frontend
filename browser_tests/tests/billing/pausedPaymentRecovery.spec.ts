import { expect } from '@playwright/test'

import {
  TEAM_MEMBER_WORKSPACE,
  TEAM_WORKSPACE,
} from '@e2e/fixtures/data/cloudWorkspace'
import {
  RENEWAL_INVOICE,
  RENEWAL_INVOICE_AMOUNT,
} from '@e2e/fixtures/data/paymentRecovery'
import { PAYMENT_RECOVERY_BUTTON } from '@e2e/fixtures/helpers/PaymentRecoveryHelper'
import { paymentRecoveryFixture as test } from '@e2e/fixtures/paymentRecoveryFixture'
import { workspace } from '@e2e/fixtures/utils/workspaceMocks'

const PAUSED_INVOICE_BODY = `This workspace's subscription is paused. Pay the ${RENEWAL_INVOICE_AMOUNT} invoice to resume, or update your payment method.`
const PAUSED_BODY =
  "This workspace's subscription is paused. Update payment to resume."
const MEMBER_BODY =
  "Ask your workspace owner to restore the workspace's subscription."

test.describe('Paused workspace payment recovery', { tag: '@cloud' }, () => {
  test.describe('for an owner with a renewal invoice', () => {
    test('offers Pay invoice for the amount due when Run is blocked', async ({
      recovery,
    }) => {
      await recovery.openApp()
      await recovery.runButton.click()

      const dialog = recovery.recoveryDialog("Your payment didn't go through")
      await expect(dialog).toContainText(
        `Pay the ${RENEWAL_INVOICE_AMOUNT} invoice to restore the workspace's subscription and run workflows, or update your payment method.`,
      )
      const buttons = dialog.getByRole('button', {
        name: PAYMENT_RECOVERY_BUTTON,
      })
      await expect(buttons).toHaveText(['Update payment', 'Pay invoice'])
      await expect(buttons.first()).toHaveAttribute('data-variant', 'secondary')
      await expect(buttons.last()).toHaveAttribute('data-variant', 'inverted')

      await buttons.last().click()

      await recovery.expectOnlyPortalHomeOpened()
      await expect(dialog).toBeHidden()
    })

    test('offers both buttons on the Members status banner and refreshes billing on return from the portal', async ({
      recovery,
    }) => {
      await recovery.openSettings('Members')
      const banner = recovery.statusBanner
      await expect(banner).toContainText(PAUSED_INVOICE_BODY)
      const buttons = banner.getByRole('button', {
        name: PAYMENT_RECOVERY_BUTTON,
      })
      await expect(buttons).toHaveText(['Update payment', 'Pay invoice'])
      await expect(buttons.first()).toHaveAttribute('data-variant', 'secondary')
      await expect(buttons.last()).toHaveAttribute('data-variant', 'inverted')

      await buttons.first().click()
      await recovery.expectOnlyPortalHomeOpened()

      recovery.recoverPayment()
      await recovery.returnFromPortal()
      await expect(banner).toBeHidden()
    })

    test('offers Pay invoice on the Billing tab paused banner', async ({
      recovery,
    }) => {
      await recovery.openSettings('Billing')
      const banner = recovery.billingTabBanner
      await expect(banner).toContainText(PAUSED_INVOICE_BODY)
      const buttons = banner.getByRole('button', {
        name: PAYMENT_RECOVERY_BUTTON,
      })
      await expect(buttons).toHaveText(['Update payment', 'Pay invoice'])

      await buttons.last().click()

      await recovery.expectOnlyPortalHomeOpened()
    })

    for (const width of [1280, 390]) {
      test(`keeps the Billing tab paused banner buttons apart at ${width} px`, async ({
        recovery,
        page,
      }) => {
        await recovery.openSettings('Billing')
        await page.setViewportSize({ width, height: 844 })
        const buttons = recovery.billingTabBanner.getByRole('button', {
          name: PAYMENT_RECOVERY_BUTTON,
        })
        await expect(buttons).toHaveText(['Update payment', 'Pay invoice'])

        const [first, second] = await Promise.all([
          buttons.first().boundingBox(),
          buttons.last().boundingBox(),
        ])
        const gap = Math.max(
          (second?.x ?? 0) - ((first?.x ?? 0) + (first?.width ?? 0)),
          (second?.y ?? 0) - ((first?.y ?? 0) + (first?.height ?? 0)),
        )
        expect(gap).toBeGreaterThanOrEqual(8)
      })
    }
  })

  test.describe('for a personal owner with a renewal invoice', () => {
    test.use({
      scenario: {
        workspace: workspace('personal', 'owner'),
        renewalInvoice: RENEWAL_INVOICE,
        paymentRecoveryFlag: true,
        billingNewUx: true,
      },
    })

    test('asks for the invoice instead of starting checkout when a plan is chosen', async ({
      page,
      recovery,
    }) => {
      await recovery.openPricingTable()
      await page.getByRole('button', { name: /Standard Yearly/ }).click()

      const dialog = recovery.recoveryDialog('You have an outstanding payment')
      await expect(dialog).toContainText(
        `Pay the ${RENEWAL_INVOICE_AMOUNT} invoice to change plans, or update your payment method.`,
      )
      const buttons = dialog.getByRole('button', {
        name: PAYMENT_RECOVERY_BUTTON,
      })
      await expect(buttons).toHaveText(['Update payment', 'Pay invoice'])
      expect(recovery.checkoutRequests).toEqual([])

      await buttons.last().click()

      await recovery.expectOnlyPortalHomeOpened()
      expect(recovery.checkoutRequests).toEqual([])
    })
  })

  test.describe('on the 1.60 billing settings', () => {
    test.use({
      scenario: {
        workspace: TEAM_WORKSPACE,
        renewalInvoice: RENEWAL_INVOICE,
        paymentRecoveryFlag: true,
        billingNewUx: false,
      },
    })

    test('offers Pay invoice on the Members status banner', async ({
      recovery,
    }) => {
      await recovery.openSettings('Members')
      const banner = recovery.statusBanner
      await expect(banner).toContainText(PAUSED_INVOICE_BODY)
      const buttons = banner.getByRole('button', {
        name: PAYMENT_RECOVERY_BUTTON,
      })
      await expect(buttons).toHaveText(['Update payment', 'Pay invoice'])

      await buttons.last().click()

      await recovery.expectOnlyPortalHomeOpened()
    })

    test('offers Pay invoice on the Billing tab paused banner', async ({
      recovery,
    }) => {
      await recovery.openSettings('Billing')
      const banner = recovery.legacyBillingTabBanner
      await expect(banner).toContainText(PAUSED_INVOICE_BODY)
      const buttons = banner.getByRole('button', {
        name: PAYMENT_RECOVERY_BUTTON,
      })
      await expect(buttons).toHaveText(['Update payment', 'Pay invoice'])

      await buttons.last().click()

      await recovery.expectOnlyPortalHomeOpened()
    })
  })

  test.describe('for a member', () => {
    test.use({
      scenario: {
        workspace: TEAM_MEMBER_WORKSPACE,
        renewalInvoice: RENEWAL_INVOICE,
        paymentRecoveryFlag: true,
        billingNewUx: true,
      },
    })

    test('shows the paused banner without an amount or payment buttons', async ({
      recovery,
    }) => {
      await recovery.openSettings('Members')
      const banner = recovery.statusBanner
      await expect(banner).toContainText(MEMBER_BODY)
      await expect(banner).not.toContainText(RENEWAL_INVOICE_AMOUNT)
      await expect(banner.getByRole('button')).toHaveCount(0)
    })

    test('asks the owner to restore the subscription when Run is blocked', async ({
      recovery,
    }) => {
      await recovery.openApp()
      await recovery.runButton.click()

      const dialog = recovery.recoveryDialog(
        "This workspace's payment didn't go through",
      )
      await expect(dialog).toContainText(
        "Ask your workspace owner to update the workspace's payment method.",
      )
      await expect(dialog).not.toContainText(RENEWAL_INVOICE_AMOUNT)
      await expect(
        dialog.getByRole('button', { name: PAYMENT_RECOVERY_BUTTON }),
      ).toHaveCount(0)
    })
  })

  for (const { name, renewalInvoice, paymentRecoveryFlag } of [
    {
      name: 'with v1_payment_recovery off',
      renewalInvoice: RENEWAL_INVOICE,
      paymentRecoveryFlag: false,
    },
    {
      name: 'without a renewal invoice',
      renewalInvoice: null,
      paymentRecoveryFlag: true,
    },
  ]) {
    test.describe(`for an owner ${name}`, () => {
      test.use({
        scenario: {
          workspace: TEAM_WORKSPACE,
          renewalInvoice,
          paymentRecoveryFlag,
          billingNewUx: true,
        },
      })

      test('keeps the single Update payment button', async ({ recovery }) => {
        await recovery.openSettings('Members')
        const banner = recovery.statusBanner
        await expect(banner).toContainText(PAUSED_BODY)
        await expect(
          banner.getByRole('button', { name: PAYMENT_RECOVERY_BUTTON }),
        ).toHaveText(['Update payment'])

        await banner.getByRole('button', { name: 'Update payment' }).click()

        await recovery.expectOnlyPortalHomeOpened()
      })
    })
  }
})
