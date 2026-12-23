import { zListSavedPaymentMethodsResponse } from '@comfyorg/ingest-types/zod'
import type { zSavedPaymentMethod } from '@comfyorg/ingest-types/zod'
import type { z } from 'zod'

import type { BillingResult, BillingTransport } from './billingContracts'
import type { BillingScope, BillingScopeSource } from './billingScope'
import type { ScopedReadOptions } from './scopedReader'
import { createScopedReader } from './scopedReader'

export const PAYMENT_METHODS_ROUTE = '/billing/payment-methods'

export type SavedPaymentMethod = z.infer<typeof zSavedPaymentMethod>

export type PaymentMethodsScope = BillingScope

export interface PaymentMethodsSnapshot {
  readonly scope: PaymentMethodsScope
  readonly methods: readonly SavedPaymentMethod[]
  readonly readAt: number
}

export interface PaymentMethodsReadOptions extends ScopedReadOptions {
  readonly timeoutMs?: number
}

export interface PaymentMethodsReader {
  read: (
    options?: PaymentMethodsReadOptions,
  ) => Promise<BillingResult<PaymentMethodsSnapshot>>
  getSnapshot: () => PaymentMethodsSnapshot | undefined
  invalidate: () => void
  dispose: () => void
}

export interface PaymentMethodsReaderOptions {
  readonly transport: BillingTransport
  readonly scopeSource: BillingScopeSource
  readonly now?: () => number
}

export function createPaymentMethodsReader(
  options: PaymentMethodsReaderOptions,
): PaymentMethodsReader {
  const { transport, scopeSource, now = Date.now } = options

  const reader = createScopedReader<
    readonly SavedPaymentMethod[],
    PaymentMethodsSnapshot,
    PaymentMethodsReadOptions
  >({
    transport,
    scopeSource,
    route: PAYMENT_METHODS_ROUTE,
    parse: (body) => zListSavedPaymentMethodsResponse.safeParse(body),
    timeoutMs: (readOptions) => readOptions?.timeoutMs,
    project: ({ data }, scope) => ({
      status: 'ok',
      value: { scope, methods: data, readAt: now() },
    }),
    publish: (value, fenced) => (fenced ? undefined : value),
  })

  return {
    read: reader.read,
    getSnapshot: reader.getSnapshot,
    invalidate: () => {
      reader.setSnapshot(undefined)
      reader.fenceInFlight()
    },
    dispose: reader.dispose,
  }
}
