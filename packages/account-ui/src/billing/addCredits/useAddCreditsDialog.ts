import { computed, onScopeDispose, shallowRef, toValue, watch } from 'vue'
import type { MaybeRefOrGetter } from 'vue'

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
  addCreditsRefusalFor,
  reduceAddCredits,
  startAddCredits,
  viewAddCreditsAmount,
} from '@comfyorg/account-core/billing'

import type { AddCreditsAutoTopUpRequest } from './useAddCreditsAutoTopUp'

type CheckoutPayment = 'processing' | 'paid' | 'failed'

export type AddCreditsQuoteResult =
  | {
      readonly status: 'ok'
      readonly credits: number
      readonly balanceAfter?: TopupBalanceAfter
      readonly hostedCheckoutRequired?: boolean
    }
  | { readonly status: 'error' }

export type AddCreditsCheckoutResult =
  | { readonly status: 'ok'; readonly url: string }
  | { readonly status: 'error'; readonly refusal: AddCreditsRefusal }

export interface AddCreditsCheckoutTab {
  readonly navigate: (url: string) => void
  readonly close: () => void
}

export interface AddCreditsPorts {
  readonly quote: (
    amountCents: number,
    signal: AbortSignal,
  ) => Promise<AddCreditsQuoteResult>
  readonly createCheckout: (
    amountCents: number,
    signal: AbortSignal,
    autoTopUp?: AutoTopUpActivation,
  ) => Promise<AddCreditsCheckoutResult>
  readonly reserveTab: () => AddCreditsCheckoutTab | null
  readonly watchPayment: (
    landed: (activation?: AutoTopUpActivationOutcome) => void,
    paymentChanged: (payment: CheckoutPayment) => void,
  ) => () => void
  readonly singleUseCheckout?: boolean
  readonly activatesAutoTopUp?: boolean
  readonly autoTopUpSetupUrl?: () => Promise<string | null>
  readonly ownsCheckout?: () => boolean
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
  readonly balanceCredits?: MaybeRefOrGetter<number | undefined>
  readonly quoteScope?: MaybeRefOrGetter<string | undefined>
  readonly onLanded?: () => void
}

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
      if (quoted.status !== 'ok') return { status: 'error' }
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

  const pickedView = computed(() =>
    state.value.step === 'amount' || state.value.step === 'opening'
      ? viewAddCreditsAmount(state.value, toValue(options.facts))
      : undefined,
  )

  const amountView = computed(() => {
    const view = pickedView.value
    return view && autoTopUpRequest().kind === 'invalid'
      ? { ...view, canContinue: false }
      : view
  })

  const quotedCents = computed(() =>
    amountView.value
      ? amountView.value.amountCents
      : 'amountCents' in state.value
        ? state.value.amountCents
        : undefined,
  )

  const quoteKey = computed(() =>
    quotedCents.value === undefined
      ? undefined
      : `${toValue(options.quoteScope)}:${quotedCents.value}:${toValue(options.balanceCredits)}`,
  )
  const quoteRead = shallowRef<{
    readonly key: string
    readonly quote: AddCreditsQuote
  }>()
  const quote = computed<AddCreditsQuote | undefined>(() => {
    const key = quoteKey.value
    if (key === undefined) return undefined
    return quoteRead.value?.key === key
      ? quoteRead.value.quote
      : { status: 'loading' }
  })

  let quoteScope: AbortController | undefined
  watch(
    quoteKey,
    async (key) => {
      quoteScope?.abort()
      const cents = quotedCents.value
      if (key === undefined || cents === undefined) return
      const scope = new AbortController()
      quoteScope = scope
      const result = await ports
        .quote(cents, scope.signal)
        .catch((): AddCreditsQuoteResult => ({ status: 'error' }))
      if (scope.signal.aborted) return
      quoteRead.value = {
        key,
        quote: result.status === 'ok' ? result : { status: 'unavailable' },
      }
    },
    { immediate: true },
  )

  let checkoutScope: AbortController | undefined
  let stopWatch: (() => void) | undefined
  let disposed = false
  let acceptedRequest: AddCreditsAutoTopUpRequest = { kind: 'not_offered' }
  const acceptedQuote = shallowRef<AddCreditsQuote>()
  const acceptedKey = shallowRef<string>()

  const payment = shallowRef<CheckoutPayment>()
  const canReopen = computed(
    () =>
      toValue(options.facts).canTopUp &&
      (payment.value === undefined ||
        payment.value === 'failed' ||
        ports.ownsCheckout?.() === false),
  )

  function paymentChanged(status: CheckoutPayment) {
    if (ports.ownsCheckout?.() === false || payment.value === 'paid') return
    payment.value = status
    if (status !== 'failed') checkoutScope?.abort()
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
    checkoutScope = scope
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
    if (scope.signal.aborted) {
      tab?.close()
      dispatch({ type: 'checkout_abandoned' })
      return
    }
    if (session.status === 'error') {
      tab?.close()
      dispatch({ type: 'checkout_refused', refusal: session.refusal })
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
    const current = state.value
    if (
      (current.step !== 'checkout_opened' &&
        current.step !== 'checkout_blocked') ||
      !canReopen.value
    )
      return
    return openCheckout(current.amountCents, acceptedRequest)
  }

  onScopeDispose(() => {
    disposed = true
    quoteScope?.abort()
    checkoutScope?.abort()
    stopWatch?.()
  })

  return {
    state,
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
