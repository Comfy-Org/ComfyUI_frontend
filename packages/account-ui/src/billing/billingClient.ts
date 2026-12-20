import { inject, provide } from 'vue'
import type { InjectionKey } from 'vue'

import type {
  BillingCommands,
  BillingEventsReader,
  BillingOperationLifecycle,
  BillingStatusReader,
  CapabilitiesReader,
  CreditsReader,
  PaymentMethodsReader,
  PlansReader,
  TopupCommand,
} from '@comfyorg/account-core/billing'

export interface BillingClient {
  readonly lifecycle: BillingOperationLifecycle
  readonly capabilities: CapabilitiesReader
  readonly credits: CreditsReader
  readonly status: BillingStatusReader
  readonly plans: PlansReader
  readonly paymentMethods: PaymentMethodsReader
  readonly events: BillingEventsReader
  readonly topup: TopupCommand
  readonly commands: BillingCommands
}

export const BILLING_CLIENT_KEY: InjectionKey<BillingClient> = Symbol(
  'comfy:account-ui:billing-client',
)

export function provideBillingClient(client: BillingClient): void {
  provide(BILLING_CLIENT_KEY, client)
}

export function disposeBillingClient(client: BillingClient): void {
  client.lifecycle.dispose()
  client.capabilities.dispose()
  client.credits.dispose()
  client.status.dispose()
  client.plans.dispose()
  client.paymentMethods.dispose()
  client.events.dispose()
}

export function useBillingClient<K extends keyof BillingClient>(
  explicit: Pick<BillingClient, K> | undefined,
): Pick<BillingClient, K> {
  const client = explicit ?? inject(BILLING_CLIENT_KEY)
  if (client === undefined) {
    throw new Error(
      'No billing client: pass one to the composable or call provideBillingClient() in an ancestor',
    )
  }
  return client
}
