import type {
  AddCreditsAmount,
  AddCreditsEvent,
  AddCreditsFacts,
  AddCreditsRefusal,
  AddCreditsState,
  AutoTopUpActivation,
  AutoTopUpActivationOutcome,
  TopupBalanceAfter,
  TopupCommand,
} from '@comfyorg/account-core/billing'
import {
  addCreditsRefusalBlocks,
  addCreditsRefusalFor,
  isTopupTaxRefusal,
  reduceAddCredits,
  startAddCredits,
  TOPUP_TAX_REFUSAL,
  viewAddCreditsAmount,
} from '@comfyorg/account-core/billing'
import { computed, onScopeDispose, shallowRef, toValue, watch } from 'vue'
import type { MaybeRefOrGetter } from 'vue'

import type { AddCreditsAutoTopUpRequest } from './useAddCreditsAutoTopUp'

type CheckoutPayment = 'processing' | 'paid' | 'failed'

export type AddCreditsQuoteResult =
  | {
      readonly status: 'ok'
      readonly credits: number
      readonly balanceAfter?: TopupBalanceAfter
      /** Served `hosted_checkout_required`: Stripe adds tax at checkout, so the amount is pre-tax. */
      readonly hostedCheckoutRequired?: boolean
    }
  | {
      readonly status: 'error'
      readonly refusal?: typeof TOPUP_TAX_REFUSAL.refusal
    }

export type AddCreditsCheckoutResult =
  | { readonly status: 'ok'; readonly url: string }
  | { readonly status: 'error'; readonly refusal: AddCreditsRefusal }

/** A tab opened inside the click, so a pop-up blocker lets it through. */
export interface AddCreditsCheckoutTab {
  readonly navigate: (url: string) => void
  readonly close: () => void
}

/** Everything the dialog reaches outside itself for; the host owns each one. */
export interface AddCreditsPorts {
  /** Holds Continue until it settles; after 10 seconds its signal aborts and it counts as failed. */
  readonly quote: (
    amountCents: number,
    signal: AbortSignal,
  ) => Promise<AddCreditsQuoteResult>
  /** `autoTopUp` turns auto top-up on once this purchase is paid. */
  readonly createCheckout: (
    amountCents: number,
    signal: AbortSignal,
    autoTopUp?: AutoTopUpActivation,
  ) => Promise<AddCreditsCheckoutResult>
  readonly reserveTab: () => AddCreditsCheckoutTab | null
  /** Calls `landed` once the server reports the top-up went through, with the activation outcome when one was requested; returns its stop. */
  readonly watchPayment: (
    landed: (activation?: AutoTopUpActivationOutcome) => void,
    paymentChanged: (payment: CheckoutPayment) => void,
  ) => () => void
  /** True when a checkout URL works once: none is created without a reserved tab, and the blocked step requests one again in its own click. */
  readonly singleUseCheckout?: boolean
  /** True when `createCheckout` sends `autoTopUp` and `watchPayment` reports its outcome; the checkbox shows only then. */
  readonly activatesAutoTopUp?: boolean
  /** After a top-up lands, Platform's Turn on auto top-up link when the served facts offer it, else null. */
  readonly autoTopUpSetupUrl?: () => Promise<string | null>
  /** False once the host no longer owns the watched checkout; a landing still reading its setup link is then dropped. */
  readonly ownsCheckout?: () => boolean
  /** Called once the customer reaches a created checkout: its reserved tab navigated, or they followed the blocked step's link. */
  readonly checkoutOpened?: () => void
}

export type AddCreditsQuote =
  | { readonly status: 'loading' }
  | Extract<AddCreditsQuoteResult, { status: 'ok' }>
  | { readonly status: 'unavailable' }

export interface AddCreditsDialogOptions {
  readonly ports: AddCreditsPorts
  readonly facts: MaybeRefOrGetter<AddCreditsFacts>
  readonly initialAmount: AddCreditsAmount
  readonly autoTopUp?: MaybeRefOrGetter<AddCreditsAutoTopUpRequest>
  /** The balance a quote is read against; a change requests a fresh quote. */
  readonly balanceCredits?: MaybeRefOrGetter<number | undefined>
  /** Names the account behind the quote; a change requests a fresh quote. */
  readonly quoteScope?: MaybeRefOrGetter<string | undefined>
  readonly onUnissuedCheckoutReset?: (amount: 'keep' | 'clear') => void
  readonly onLanded?: () => void
}

/** Quote and checkout session from a billing client; the host still supplies the tab and the payment watch. */
export function addCreditsClientPorts(
  client: {
    readonly topup: Pick<
      TopupCommand,
      'quoteTopup' | 'createHostedTopupCheckout'
    >
  },
  returnUrl: () => string,
): Pick<AddCreditsPorts, 'quote' | 'createCheckout'> {
  return {
    async quote(amountCents, signal) {
      const quoted = await client.topup.quoteTopup({ amountCents, signal })
      if (quoted.status !== 'ok')
        return isTopupTaxRefusal(quoted)
          ? TOPUP_TAX_REFUSAL
          : { status: 'error' }
      const { credits, balanceAfter, hostedCheckoutRequired } = quoted.value
      return {
        status: 'ok',
        credits,
        ...(balanceAfter === undefined ? {} : { balanceAfter }),
        ...(hostedCheckoutRequired === undefined
          ? {}
          : { hostedCheckoutRequired }),
      }
    },
    async createCheckout(amountCents, signal) {
      const session = await client.topup.createHostedTopupCheckout({
        amountCents,
        returnUrl: returnUrl(),
        signal,
      })
      return session.status === 'ok'
        ? { status: 'ok', url: session.url }
        : { status: 'error', refusal: addCreditsRefusalFor(session) }
    },
  }
}

/** `window.open` inside the click; null when the browser blocks it. */
export function reserveBrowserTab(): AddCreditsCheckoutTab | null {
  const opened = window.open('', '_blank')
  if (!opened) return null
  opened.opener = null
  return {
    navigate: (url) => opened.location.replace(url),
    close: () => opened.close(),
  }
}

function landedEvent(
  setupUrl: string | null,
  activation: AutoTopUpActivationOutcome | undefined,
): AddCreditsEvent {
  return {
    type: 'payment_landed',
    ...(setupUrl === null ? {} : { autoTopUpSetupUrl: setupUrl }),
    ...(activation === undefined ? {} : { activation }),
  }
}

const QUOTE_TIMEOUT_MS = 10_000

async function readQuote(
  ports: AddCreditsPorts,
  amountCents: number,
  signal: AbortSignal,
): Promise<AddCreditsQuoteResult> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timedOut = new Promise<AddCreditsQuoteResult>((resolve) => {
    timer = setTimeout(() => resolve({ status: 'error' }), QUOTE_TIMEOUT_MS)
  })
  try {
    return await Promise.race([ports.quote(amountCents, signal), timedOut])
  } catch {
    return { status: 'error' }
  } finally {
    clearTimeout(timer)
  }
}

export function useAddCreditsDialog(options: AddCreditsDialogOptions) {
  const { ports } = options
  const state = shallowRef<AddCreditsState>(
    startAddCredits(options.initialAmount),
  )
  const dispatch = (event: AddCreditsEvent) => {
    state.value = reduceAddCredits(state.value, event)
  }

  const autoTopUpRequest = (): AddCreditsAutoTopUpRequest =>
    toValue(options.autoTopUp) ?? { kind: 'not_offered' }

  const taxClassificationRefused = shallowRef(false)
  const visibleState = computed<AddCreditsState>(() => {
    const current = state.value
    if (!taxClassificationRefused.value) return current
    if (
      current.step === 'amount' ||
      current.step === 'checkout_opened' ||
      (current.step === 'checkout_blocked' && current.checkoutUrl === undefined)
    )
      return { ...current, refusal: TOPUP_TAX_REFUSAL.refusal }
    return current
  })

  const pickedView = computed(() => {
    const current = visibleState.value
    return current.step === 'amount' || current.step === 'opening'
      ? viewAddCreditsAmount(current, toValue(options.facts))
      : undefined
  })

  const quotedCents = computed(() =>
    pickedView.value
      ? pickedView.value.amountCents
      : 'amountCents' in state.value
        ? state.value.amountCents
        : undefined,
  )

  const quoteKey = computed(() => {
    const amountCents = quotedCents.value
    if (amountCents === undefined) return
    return {
      amountCents,
      workspace: toValue(options.quoteScope),
      balanceCredits: toValue(options.balanceCredits),
    }
  })
  const quoteRead = shallowRef<{
    readonly key: NonNullable<typeof quoteKey.value>
    readonly quote: AddCreditsQuote
  }>()
  const quote = computed<AddCreditsQuote | undefined>(() => {
    const key = quoteKey.value
    if (key === undefined) return undefined
    if (taxClassificationRefused.value) return { status: 'unavailable' }
    return quoteRead.value?.key === key
      ? quoteRead.value.quote
      : { status: 'loading' }
  })

  const amountView = computed(() => {
    const view = pickedView.value
    return view &&
      (autoTopUpRequest().kind === 'invalid' ||
        quote.value?.status === 'loading')
      ? { ...view, canContinue: false }
      : view
  })

  let acceptedRequest: AddCreditsAutoTopUpRequest = { kind: 'not_offered' }
  const acceptedQuote = shallowRef<AddCreditsQuote>()
  const acceptedKey = shallowRef<typeof quoteKey.value>()
  let cancelOpening: (() => void) | undefined
  let quoteScope: AbortController | undefined
  watch(
    () => toValue(options.quoteScope),
    () => {
      quoteScope?.abort()
      taxClassificationRefused.value = false
      const current = state.value
      cancelOpening?.()
      const unissuedOpening =
        (current.step === 'opening' ||
          (current.step === 'checkout_blocked' &&
            current.checkoutUrl === undefined)) &&
        current.origin === 'amount'
      if (current.step === 'amount' || unissuedOpening) {
        if (unissuedOpening)
          state.value = startAddCredits({ kind: 'custom', input: '' })
        acceptedRequest = { kind: 'not_offered' }
        acceptedQuote.value = undefined
        acceptedKey.value = undefined
        options.onUnissuedCheckoutReset?.(unissuedOpening ? 'clear' : 'keep')
        return
      }
      dispatch({ type: 'checkout_scope_changed' })
    },
    { flush: 'sync' },
  )

  watch(
    quoteKey,
    async (key) => {
      quoteScope?.abort()
      quoteRead.value = undefined
      if (key === undefined) return
      const scope = new AbortController()
      quoteScope = scope
      const result = await readQuote(ports, key.amountCents, scope.signal)
      if (scope.signal.aborted || key !== quoteKey.value) return
      scope.abort()
      if (
        result.status === 'error' &&
        result.refusal?.kind === 'tax_classification_required'
      ) {
        taxClassificationRefused.value = true
        cancelOpening?.()
      }
      quoteRead.value = {
        key,
        quote: result.status === 'ok' ? result : { status: 'unavailable' },
      }
    },
    { immediate: true },
  )

  let stopWatch: (() => void) | undefined
  let disposed = false

  const payment = shallowRef<CheckoutPayment>()
  const reopenAmountCents = computed(() => {
    const current = state.value
    return current.step === 'checkout_opened' ||
      current.step === 'checkout_blocked'
      ? current.amountCents
      : undefined
  })
  const canReopen = computed(
    () =>
      reopenAmountCents.value !== undefined &&
      toValue(options.facts).canTopUp &&
      !taxClassificationRefused.value &&
      !(
        state.value.step === 'checkout_opened' &&
        addCreditsRefusalBlocks(state.value.refusal)
      ) &&
      (payment.value === undefined ||
        payment.value === 'failed' ||
        ports.ownsCheckout?.() === false),
  )

  function paymentChanged(status: CheckoutPayment) {
    if (ports.ownsCheckout?.() === false || payment.value === 'paid') return
    payment.value = status
    if (status !== 'failed') cancelOpening?.()
  }

  function armPaymentWatch() {
    if (stopWatch) return
    stopWatch = ports.watchPayment((activation) => {
      paymentChanged('paid')
      stopWatch?.()
      stopWatch = undefined
      void land(activation)
    }, paymentChanged)
  }

  async function setupUrl(): Promise<string | null> {
    return ports.autoTopUpSetupUrl
      ? ports.autoTopUpSetupUrl().catch(() => null)
      : null
  }

  function setupUrlAfterPaying(
    activation: AutoTopUpActivationOutcome | undefined,
  ): Promise<string | null> {
    if (activation?.status === 'consent_changed') return Promise.resolve(null)
    const asks =
      activation?.status === 'failed' || acceptedRequest.kind === 'not_offered'
    return asks ? setupUrl() : Promise.resolve(null)
  }

  async function land(activation?: AutoTopUpActivationOutcome) {
    const url =
      activation?.status === 'on' ? null : await setupUrlAfterPaying(activation)
    if (disposed || ports.ownsCheckout?.() === false) return
    dispatch(landedEvent(url, activation))
    if (state.value.step === 'landed') options.onLanded?.()
  }

  function refuseCheckout(refusal: AddCreditsRefusal) {
    if (
      refusal.kind === 'tax_classification_required' &&
      state.value.step === 'opening' &&
      state.value.origin === 'amount'
    ) {
      taxClassificationRefused.value = true
      dispatch({ type: 'checkout_abandoned' })
      return
    }
    dispatch({ type: 'checkout_refused', refusal })
  }

  async function openCheckout(
    amountCents: number,
    request: AddCreditsAutoTopUpRequest,
  ) {
    const tab = ports.reserveTab()
    if (tab === null && ports.singleUseCheckout) {
      dispatch({ type: 'tab_blocked', amountCents })
      return
    }
    dispatch({
      type: 'checkout_requested',
      amountCents,
      tabReserved: tab !== null,
    })
    const scope = new AbortController()
    payment.value = undefined
    cancelOpening = () => {
      cancelOpening = undefined
      scope.abort()
      tab?.close()
      dispatch({ type: 'checkout_abandoned' })
    }
    const session = await ports
      .createCheckout(
        amountCents,
        scope.signal,
        request.kind === 'checked' ? request.activation : undefined,
      )
      .catch((): AddCreditsCheckoutResult => ({
        status: 'error',
        refusal: { kind: 'checkout_failed' },
      }))
    if (scope.signal.aborted) return
    cancelOpening = undefined
    if (session.status === 'error') {
      tab?.close()
      refuseCheckout(session.refusal)
      return
    }
    if (tab) {
      tab.navigate(session.url)
      ports.checkoutOpened?.()
    }
    dispatch({ type: 'checkout_created', checkoutUrl: session.url })
    armPaymentWatch()
  }

  function continueToCheckout() {
    const view = amountView.value
    if (!view?.canContinue || view.amountCents === undefined) return
    acceptedRequest = autoTopUpRequest()
    acceptedQuote.value = quote.value
    acceptedKey.value = quoteKey.value
    return openCheckout(view.amountCents, acceptedRequest)
  }

  function reopenCheckout() {
    const cents = reopenAmountCents.value
    if (cents === undefined || !canReopen.value) return
    return openCheckout(cents, acceptedRequest)
  }

  onScopeDispose(() => {
    disposed = true
    quoteScope?.abort()
    cancelOpening?.()
    stopWatch?.()
  })

  return {
    state: visibleState,
    amountView,
    pickedCents: computed(() => pickedView.value?.amountCents),
    quote,
    openedQuote: computed(() =>
      acceptedQuote.value?.status === 'ok'
        ? acceptedQuote.value
        : quoteRead.value?.key === acceptedKey.value
          ? quoteRead.value?.quote
          : undefined,
    ),
    pickPreset: (cents: number) => dispatch({ type: 'preset_picked', cents }),
    typeAmount: (input: string) => dispatch({ type: 'amount_typed', input }),
    continueToCheckout,
    canReopen,
    reopenCheckout,
    followBlockedLink: () => {
      dispatch({ type: 'blocked_link_followed' })
      ports.checkoutOpened?.()
    },
  }
}
