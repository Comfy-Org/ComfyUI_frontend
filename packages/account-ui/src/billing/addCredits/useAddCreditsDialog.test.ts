import type {
  HostedTopupCheckoutResult,
  TopupCommand,
  TopupQuoteResult,
} from '@comfyorg/account-core/billing'
import {
  ADD_CREDITS_FALLBACK_BOUNDS,
  initialAddCreditsAmount,
  readBillingErrorCode,
} from '@comfyorg/account-core/billing'
import { assert, describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'

import type {
  AddCreditsCheckoutResult,
  AddCreditsCheckoutTab,
  AddCreditsPorts,
} from './useAddCreditsDialog'
import {
  addCreditsClientPorts,
  useAddCreditsDialog,
} from './useAddCreditsDialog'

function topupAnswering(
  quote: TopupQuoteResult,
  checkout: HostedTopupCheckoutResult,
): Pick<TopupCommand, 'quoteTopup' | 'createHostedTopupCheckout'> & {
  returnUrls: string[]
} {
  const returnUrls: string[] = []
  return {
    returnUrls,
    quoteTopup: async () => quote,
    createHostedTopupCheckout: async (input) => {
      returnUrls.push(input.returnUrl)
      return checkout
    },
  }
}

const signal = new AbortController().signal

describe('addCreditsClientPorts', () => {
  it('reads the served credits and the hosted checkout url', async () => {
    const topup = topupAnswering(
      {
        status: 'ok',
        value: { amountCents: 5000, credits: 10550, expiresAt: '2027-01-01' },
      },
      { status: 'ok', url: 'https://checkout.example/cs_1' },
    )
    const ports = addCreditsClientPorts(
      { topup },
      () => 'https://cloud.comfy.org/?topup=return',
    )

    expect(await ports.quote(5000, signal)).toStrictEqual({
      status: 'ok',
      credits: 10550,
    })
    expect(await ports.createCheckout(5000, signal)).toStrictEqual({
      status: 'ok',
      url: 'https://checkout.example/cs_1',
    })
    expect(topup.returnUrls).toEqual(['https://cloud.comfy.org/?topup=return'])
  })

  it.for([true, false])(
    'passes the served hosted checkout fact %s through the quote',
    async (hostedCheckoutRequired) => {
      const topup = topupAnswering(
        {
          status: 'ok',
          value: {
            amountCents: 2000,
            credits: 4220,
            expiresAt: '2027-01-01',
            hostedCheckoutRequired,
          },
        },
        { status: 'ok', url: 'https://checkout.example/cs_1' },
      )
      const ports = addCreditsClientPorts({ topup }, () => '')

      expect(await ports.quote(2000, signal)).toStrictEqual({
        status: 'ok',
        credits: 4220,
        hostedCheckoutRequired,
      })
    },
  )

  it('keeps a tax refusal distinct from an unavailable quote and a retryable checkout', async () => {
    const serverCode = readBillingErrorCode({
      code: 'TOPUP_TAX_CLASSIFICATION_REQUIRED',
      message: 'refused',
    })
    assert.exists(serverCode)
    const failure = {
      status: 'error',
      code: 'REQUEST_FAILED',
      serverCode,
    } as const
    const topup = topupAnswering(failure, failure)
    const ports = addCreditsClientPorts({ topup }, () => '')
    const refusal = {
      status: 'error',
      refusal: { kind: 'tax_classification_required' },
    }

    expect(await ports.quote(2000, signal)).toStrictEqual(refusal)
    expect(await ports.createCheckout(2000, signal)).toStrictEqual(refusal)
  })

  it('turns a 429 into the rate-limit refusal with its wait', async () => {
    const serverCode = readBillingErrorCode({
      code: 'TOPUP_RATE_LIMITED',
      message: 'limit',
    })
    assert.exists(serverCode)
    const topup = topupAnswering(
      { status: 'error', code: 'REQUEST_FAILED' },
      {
        status: 'error',
        code: 'REQUEST_FAILED',
        httpStatus: 429,
        serverCode,
        retryAfterSeconds: 2400,
      },
    )
    const ports = addCreditsClientPorts(
      { topup },
      () => 'https://cloud.comfy.org/',
    )

    expect(await ports.quote(5000, signal)).toStrictEqual({ status: 'error' })
    expect(await ports.createCheckout(5000, signal)).toStrictEqual({
      status: 'error',
      refusal: { kind: 'rate_limited', retryAfterSeconds: 2400 },
    })
  })
})

async function continueOnceQuoted(
  dialog: ReturnType<typeof useAddCreditsDialog>,
) {
  await vi.waitFor(() =>
    expect(dialog.amountView.value?.canContinue).toBe(true),
  )
  await dialog.continueToCheckout()
}

describe('useAddCreditsDialog', () => {
  it('ignores an auto top-up offer read that settles after its scope is disposed', async () => {
    let landed = () => {}
    let answerOffer: (url: string | null) => void = () => {}
    const onLanded = vi.fn()
    const scope = effectScope()
    const dialog = scope.run(() =>
      useAddCreditsDialog({
        ports: {
          quote: () => Promise.resolve({ status: 'error' }),
          createCheckout: () =>
            Promise.resolve({ status: 'ok', url: 'https://checkout.test' }),
          reserveTab: () => ({ navigate: () => {}, close: () => {} }),
          watchPayment: (onPayment) => {
            landed = onPayment
            return () => {}
          },
          autoTopUpSetupUrl: () =>
            new Promise((resolve) => {
              answerOffer = resolve
            }),
        },
        facts: { bounds: ADD_CREDITS_FALLBACK_BOUNDS, canTopUp: true },
        initialAmount: initialAddCreditsAmount(null),
        onLanded,
      }),
    )
    assert(dialog)
    await continueOnceQuoted(dialog)
    await vi.waitFor(() =>
      expect(dialog.state.value.step).toBe('checkout_opened'),
    )

    landed()
    scope.stop()
    answerOffer(null)
    await new Promise((resolve) => setTimeout(resolve))

    expect(onLanded).not.toHaveBeenCalled()
    expect(dialog.state.value.step).toBe('checkout_opened')
  })
})

describe('a single-use checkout', () => {
  function singleUseDialog(tabs: (AddCreditsCheckoutTab | null)[]) {
    const quoteScope = ref('workspace-a')
    const createCheckout = vi.fn<AddCreditsPorts['createCheckout']>(
      async () => ({
        status: 'ok' as const,
        url: 'https://billing.test/handoff#token=once',
      }),
    )
    const scope = effectScope()
    const dialog = scope.run(() =>
      useAddCreditsDialog({
        ports: {
          quote: async () => ({ status: 'error' }),
          createCheckout,
          reserveTab: () => tabs.shift() ?? null,
          watchPayment: () => () => {},
          singleUseCheckout: true,
        },
        quoteScope,
        facts: { bounds: ADD_CREDITS_FALLBACK_BOUNDS, canTopUp: true },
        initialAmount: initialAddCreditsAmount(null),
      }),
    )
    assert(dialog)
    return { dialog, createCheckout, quoteScope }
  }

  it('creates none while the browser blocks the tab, and never keeps its URL', async () => {
    const { dialog, createCheckout } = singleUseDialog([null])

    await continueOnceQuoted(dialog)

    expect(createCheckout).not.toHaveBeenCalled()
    expect(dialog.state.value).toStrictEqual({
      step: 'checkout_blocked',
      amount: { kind: 'preset', cents: 5000 },
      amountCents: 5000,
      origin: 'amount',
    })
  })

  it('requires a fresh quote when switching away and back during an opening', async () => {
    const navigate = vi.fn()
    const { dialog, createCheckout, quoteScope } = singleUseDialog([
      { navigate, close: () => {} },
      { navigate, close: () => {} },
    ])
    let settle: ((result: AddCreditsCheckoutResult) => void) | undefined
    createCheckout.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          settle = resolve
        }),
    )
    await vi.waitFor(() =>
      expect(dialog.amountView.value?.canContinue).toBe(true),
    )
    const opening = dialog.continueToCheckout()
    assert.exists(settle)
    quoteScope.value = 'workspace-b'
    quoteScope.value = 'workspace-a'
    dialog.pickPreset(5000)

    expect(dialog.quote.value?.status).toBe('loading')
    await continueOnceQuoted(dialog)
    settle({ status: 'ok', url: 'https://billing.test/old' })
    await opening

    expect(navigate).toHaveBeenCalledExactlyOnceWith(
      'https://billing.test/handoff#token=once',
    )
  })

  it('ignores a blocked retry immediately after a workspace switch', async () => {
    const navigate = vi.fn()
    const { dialog, createCheckout, quoteScope } = singleUseDialog([
      null,
      { navigate, close: () => {} },
    ])
    await continueOnceQuoted(dialog)

    quoteScope.value = 'workspace-b'
    await dialog.reopenCheckout()

    expect(createCheckout).not.toHaveBeenCalled()
    expect(navigate).not.toHaveBeenCalled()
    expect(dialog.canReopen.value).toBe(false)
  })

  it('creates a fresh one in the blocked step click and opens it in that tab', async () => {
    const navigate = vi.fn()
    const { dialog, createCheckout } = singleUseDialog([
      null,
      { navigate, close: () => {} },
    ])
    await continueOnceQuoted(dialog)

    await dialog.reopenCheckout()

    expect(createCheckout).toHaveBeenCalledOnce()
    expect(navigate).toHaveBeenCalledExactlyOnceWith(
      'https://billing.test/handoff#token=once',
    )
    expect(dialog.state.value.step).toBe('checkout_opened')
  })
})

describe('the payment watch', () => {
  const OPENED = { status: 'ok' as const, url: 'https://billing.test/1' }
  const tab = (): AddCreditsCheckoutTab => ({
    navigate: () => {},
    close: () => {},
  })

  function watchedDialog(options: {
    tabs: (AddCreditsCheckoutTab | null)[]
    checkouts: AddCreditsCheckoutResult[]
    owns?: () => boolean
    checkoutOpened?: () => void
    singleUseCheckout?: boolean
  }) {
    let landed: (() => void) | undefined
    const watchPayment = vi.fn((onPayment: () => void) => {
      landed = onPayment
      return () => {}
    })
    const onLanded = vi.fn()
    const scope = effectScope()
    const dialog = scope.run(() =>
      useAddCreditsDialog({
        ports: {
          quote: async () => ({ status: 'error' }),
          createCheckout: async () =>
            options.checkouts.shift() ?? { status: 'error', refusal: FAILED },
          reserveTab: () => options.tabs.shift() ?? null,
          watchPayment,
          singleUseCheckout: options.singleUseCheckout ?? true,
          ...(options.owns ? { ownsCheckout: options.owns } : {}),
          ...(options.checkoutOpened
            ? { checkoutOpened: options.checkoutOpened }
            : {}),
        },
        facts: { bounds: ADD_CREDITS_FALLBACK_BOUNDS, canTopUp: true },
        initialAmount: initialAddCreditsAmount(null),
        onLanded,
      }),
    )
    assert(dialog)
    return { dialog, watchPayment, onLanded, land: () => landed?.() }
  }

  const FAILED = { kind: 'checkout_failed' } as const

  it('tells the host a checkout opened only when its tab navigated or the blocked link was followed', async () => {
    const checkoutOpened = vi.fn()
    const { dialog } = watchedDialog({
      tabs: [tab(), null],
      checkouts: [OPENED, OPENED],
      checkoutOpened,
      singleUseCheckout: false,
    })

    await continueOnceQuoted(dialog)
    expect(checkoutOpened).toHaveBeenCalledOnce()

    await dialog.reopenCheckout()
    expect(dialog.state.value).toMatchObject({
      step: 'checkout_blocked',
      checkoutUrl: OPENED.url,
    })
    expect(checkoutOpened).toHaveBeenCalledOnce()

    dialog.followBlockedLink()
    expect(checkoutOpened).toHaveBeenCalledTimes(2)
  })

  it('still closes the dialog when the first checkout is paid after a blocked reopen is refused', async () => {
    const { dialog, onLanded, land } = watchedDialog({
      tabs: [tab(), null, tab()],
      checkouts: [OPENED, { status: 'error', refusal: FAILED }],
    })
    await continueOnceQuoted(dialog)
    await dialog.reopenCheckout()
    expect(dialog.state.value.step).toBe('checkout_blocked')

    await dialog.reopenCheckout()
    expect(dialog.state.value).toMatchObject({
      step: 'checkout_opened',
      refusal: FAILED,
    })

    land()

    await vi.waitFor(() => expect(onLanded).toHaveBeenCalledOnce())
    expect(dialog.state.value.step).toBe('landed')
  })

  it('stops retrying a tax-refused reopen while watching the original payment', async () => {
    const navigate = vi.fn()
    const { dialog, land, onLanded } = watchedDialog({
      tabs: [tab(), tab(), { navigate, close: () => {} }],
      checkouts: [
        OPENED,
        { status: 'error', refusal: { kind: 'tax_classification_required' } },
        OPENED,
      ],
    })
    await continueOnceQuoted(dialog)
    await dialog.reopenCheckout()
    await dialog.reopenCheckout()

    expect(navigate).not.toHaveBeenCalled()
    expect(dialog.canReopen.value).toBe(false)
    expect(dialog.state.value).toMatchObject({
      step: 'checkout_opened',
      refusal: { kind: 'tax_classification_required' },
    })

    land()
    await vi.waitFor(() => expect(onLanded).toHaveBeenCalledOnce())
  })

  it('watches again for a later checkout after a landing it dropped', async () => {
    let owns = false
    const { dialog, watchPayment, land } = watchedDialog({
      tabs: [tab(), tab()],
      checkouts: [OPENED, OPENED],
      owns: () => owns,
    })
    await continueOnceQuoted(dialog)
    land()
    await vi.waitFor(() =>
      expect(dialog.state.value.step).toBe('checkout_opened'),
    )
    owns = true

    await dialog.reopenCheckout()

    expect(watchPayment).toHaveBeenCalledTimes(2)
  })
})
