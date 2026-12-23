import type { EmbeddedChallengePort } from '@comfyorg/account-core/billing'
import type { Stripe } from '@stripe/stripe-js'
import { loadStripe } from '@stripe/stripe-js/pure'

const IN_PAGE_NEXT_ACTION = 'use_stripe_sdk'

export interface CheckoutChallengePort extends EmbeddedChallengePort {
  leavesPage: (clientSecret: string) => Promise<boolean>
}

const isSetupIntentSecret = (clientSecret: string) =>
  clientSecret.startsWith('seti_')

async function retrieveIntent(provider: Stripe, clientSecret: string) {
  if (!isSetupIntentSecret(clientSecret))
    return (await provider.retrievePaymentIntent(clientSecret)).paymentIntent
  return (await provider.retrieveSetupIntent(clientSecret)).setupIntent
}

export function createStripeChallengePort(
  publishableKey: string,
): CheckoutChallengePort {
  const stripe = loadStripe(publishableKey).catch(() => null)
  return {
    handleNextAction: async (clientSecret) => {
      const provider = await stripe
      if (!provider) return { error: 'provider_unavailable' }
      try {
        const result = await provider.handleNextAction({ clientSecret })
        return result.setupIntent
          ? { paymentIntent: result.setupIntent }
          : result
      } catch (error) {
        const intent = await retrieveIntent(provider, clientSecret)
        if (intent) return { paymentIntent: intent }
        throw error
      }
    },
    leavesPage: async (clientSecret) => {
      const provider = await stripe
      if (!provider) return true
      const intent = await retrieveIntent(provider, clientSecret)
      return intent?.next_action?.type !== IN_PAGE_NEXT_ACTION
    },
  }
}

export function createDeferredStripeChallengePort(
  getPublishableKey: () => string | undefined | Promise<string | undefined>,
): CheckoutChallengePort {
  let cached: { key: string; port: CheckoutChallengePort } | undefined

  async function current(): Promise<CheckoutChallengePort | undefined> {
    const publishableKey = await getPublishableKey()
    if (!publishableKey) return undefined
    if (cached?.key !== publishableKey) {
      cached = {
        key: publishableKey,
        port: createStripeChallengePort(publishableKey),
      }
    }
    return cached.port
  }

  return {
    handleNextAction: async (clientSecret) => {
      const port = await current()
      return port === undefined
        ? { error: 'provider_unavailable' }
        : port.handleNextAction(clientSecret)
    },
    leavesPage: async (clientSecret) => {
      const port = await current()
      return port === undefined ? true : port.leavesPage(clientSecret)
    },
  }
}
