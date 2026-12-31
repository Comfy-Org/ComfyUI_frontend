import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import SubscriptionPausedDialog from './SubscriptionPausedDialog.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      g: { close: 'Close' },
      subscription: {
        paymentRecovery: {
          title: 'Subscription paused',
          ownerDescription:
            "Update your payment method to restore the workspace's subscription and run workflows.",
          ownerInvoiceDescription:
            "Pay the {amount} invoice to restore the workspace's subscription and run workflows, or update your payment method.",
          memberDescription:
            "Ask your workspace owner to restore the workspace's subscription.",
          paymentFailedOwnerTitle: "Your payment didn't go through",
          paymentFailedMemberTitle:
            "This workspace's payment didn't go through",
          paymentFailedOwnerDescription:
            'Update your payment method to keep running workflows.',
          paymentFailedMemberDescription:
            "Ask your workspace owner to update the workspace's payment method.",
          outstandingPaymentTitle: 'You have an outstanding payment',
          outstandingPaymentDescription:
            'Update your payment method to change plans.',
          outstandingPaymentInvoiceDescription:
            'Pay the {amount} invoice to change plans, or update your payment method.',
          ownerCta: 'Update payment',
          payInvoiceCta: 'Pay invoice',
          memberCta: 'Ok, got it',
        },
        pastDueNoticeMember:
          'This workspace has an outstanding payment — ask your workspace owner to update the payment method.',
      },
    },
  },
})

function renderDialog(
  canManage: boolean,
  isUpdatingPayment = false,
  status: 'paused' | 'payment_failed' | 'outstanding_payment' = 'paused',
  payInvoiceAmount: string | null = null,
  offersPayInvoice = true,
) {
  const onClose = vi.fn()
  const onUpdatePayment = vi.fn()
  const onPayInvoice = vi.fn()
  const { rerender } = render(SubscriptionPausedDialog, {
    props: {
      canManage,
      status,
      isUpdatingPayment,
      payInvoiceAmount,
      onClose,
      onUpdatePayment,
      ...(offersPayInvoice && { onPayInvoice }),
    },
    global: { plugins: [i18n] },
  })
  return { onClose, onUpdatePayment, onPayInvoice, rerender }
}

function footerButtons() {
  return screen
    .getAllByRole('button')
    .filter((button) => button.getAttribute('aria-label') !== 'Close')
    .map((button) => ({
      name: button.textContent.trim(),
      variant: button.dataset.variant,
    }))
}

describe('SubscriptionPausedDialog', () => {
  it('gives owners a payment recovery action', async () => {
    const { onUpdatePayment } = renderDialog(true)

    expect(screen.getByText('Subscription paused')).toBeInTheDocument()
    expect(screen.getByText(/Update your payment method/)).toBeInTheDocument()
    await userEvent.click(
      screen.getByRole('button', { name: 'Update payment' }),
    )

    expect(onUpdatePayment).toHaveBeenCalledOnce()
  })

  it('puts Update payment on the left and Pay invoice as the main action on the right', () => {
    renderDialog(true, false, 'payment_failed', '$20.00')

    expect(footerButtons()).toEqual([
      { name: 'Update payment', variant: 'secondary' },
      { name: 'Pay invoice', variant: 'inverted' },
    ])
    expect(
      screen.getByText(
        "Pay the $20.00 invoice to restore the workspace's subscription and run workflows, or update your payment method.",
      ),
    ).toBeInTheDocument()
  })

  it.for([
    { button: 'Pay invoice', called: 'onPayInvoice' },
    { button: 'Update payment', called: 'onUpdatePayment' },
  ] as const)('runs only $called from $button', async ({ button, called }) => {
    const user = userEvent.setup()
    const handlers = renderDialog(true, false, 'payment_failed', '$20.00')

    await user.click(screen.getByRole('button', { name: button }))

    expect(handlers[called]).toHaveBeenCalledOnce()
    expect(
      handlers[called === 'onPayInvoice' ? 'onUpdatePayment' : 'onPayInvoice'],
    ).not.toHaveBeenCalled()
  })

  it('asks a paused owner choosing a plan to pay the invoice first', () => {
    renderDialog(true, false, 'outstanding_payment', '$20.00')

    expect(
      screen.getByText('You have an outstanding payment'),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        'Pay the $20.00 invoice to change plans, or update your payment method.',
      ),
    ).toBeInTheDocument()
    expect(footerButtons().map(({ name }) => name)).toEqual([
      'Update payment',
      'Pay invoice',
    ])
  })

  it.for([
    { reason: 'no invoice is served', amount: null, offersPayInvoice: true },
    {
      reason: 'no Pay invoice handler is given',
      amount: '$20.00',
      offersPayInvoice: false,
    },
  ])(
    'keeps the single Update payment action when $reason',
    ({ amount, offersPayInvoice }) => {
      renderDialog(true, false, 'payment_failed', amount, offersPayInvoice)

      expect(footerButtons()).toEqual([
        { name: 'Update payment', variant: 'inverted' },
      ])
      expect(
        screen.getByText(
          'Update your payment method to keep running workflows.',
        ),
      ).toBeInTheDocument()
    },
  )

  it('keeps the member view when an invoice is served', () => {
    renderDialog(false, false, 'payment_failed', '$20.00')

    expect(footerButtons()).toEqual([
      { name: 'Ok, got it', variant: 'secondary' },
    ])
    expect(screen.queryByText(/\$20\.00/)).not.toBeInTheDocument()
  })

  it('disables both payment actions and spins only the chosen one while the portal opens', async () => {
    const user = userEvent.setup()
    const { rerender } = renderDialog(true, false, 'payment_failed', '$20.00')
    await user.click(screen.getByRole('button', { name: 'Pay invoice' }))

    await rerender({ isUpdatingPayment: true })

    const payInvoice = screen.getByRole('button', { name: 'Pay invoice' })
    const updatePayment = screen.getByRole('button', { name: 'Update payment' })
    expect(payInvoice).toBeDisabled()
    expect(updatePayment).toBeDisabled()
    expect(payInvoice).toHaveAttribute('aria-busy', 'true')
    expect(updatePayment).not.toHaveAttribute('aria-busy')
  })

  it('gives members privacy-safe copy and no payment action', async () => {
    const { onClose, onUpdatePayment } = renderDialog(false)

    expect(
      screen.getByText(
        "Ask your workspace owner to restore the workspace's subscription.",
      ),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Update payment' }),
    ).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Ok, got it' }))

    expect(onClose).toHaveBeenCalledOnce()
    expect(onUpdatePayment).not.toHaveBeenCalled()
  })

  it('gives owners outstanding-payment recovery copy', () => {
    renderDialog(true, false, 'payment_failed')

    expect(
      screen.getByText("Your payment didn't go through"),
    ).toBeInTheDocument()
    expect(
      screen.getByText('Update your payment method to keep running workflows.'),
    ).toBeInTheDocument()
    expect(screen.queryByText('Subscription paused')).not.toBeInTheDocument()
  })

  it('gives members outstanding-payment guidance without a payment action', () => {
    renderDialog(false, false, 'payment_failed')

    expect(
      screen.getByText("This workspace's payment didn't go through"),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        "Ask your workspace owner to update the workspace's payment method.",
      ),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Update payment' }),
    ).not.toBeInTheDocument()
  })

  it('closes from the visible close button', async () => {
    const { onClose } = renderDialog(true)

    await userEvent.click(screen.getByRole('button', { name: 'Close' }))

    expect(onClose).toHaveBeenCalledOnce()
  })

  it('disables the owner action while payment recovery is pending', () => {
    renderDialog(true, true)

    expect(
      screen.getByRole('button', { name: 'Update payment' }),
    ).toBeDisabled()
  })
})
