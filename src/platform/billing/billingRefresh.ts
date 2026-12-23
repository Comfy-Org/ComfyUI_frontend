export type BillingRefreshScope = 'account' | 'subscription'

type BillingRefreshListener = (
  scope: BillingRefreshScope,
) => Promise<unknown> | void

type CheckoutOperationReader = () => Promise<boolean>

const listeners = new Set<BillingRefreshListener>()
let checkoutOperationReader: CheckoutOperationReader | undefined

export function onBillingRefresh(listener: BillingRefreshListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function refreshBilling(scope: BillingRefreshScope): Promise<unknown> {
  return Promise.allSettled(
    Array.from(listeners, (listener) => listener(scope)),
  )
}

export function provideCheckoutOperationReader(
  reader: CheckoutOperationReader,
): () => void {
  checkoutOperationReader = reader
  return () => {
    if (checkoutOperationReader === reader) checkoutOperationReader = undefined
  }
}

export async function readCheckoutOperation(): Promise<boolean> {
  return (await checkoutOperationReader?.()) ?? false
}
