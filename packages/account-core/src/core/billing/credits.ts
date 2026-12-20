import { zBillingBalanceResponse } from '@comfyorg/ingest-types/zod'
import type { z } from 'zod'

import type { BillingResult, BillingTransport } from './billingContracts'
import type { BillingScope, BillingScopeSource } from './billingScope'
import type { ScopedReadOptions } from './scopedReader'
import { createScopedReader } from './scopedReader'
import { wireCents } from './wireCents'

export const CREDITS_ROUTE = '/billing/balance'

const BillingBalanceSchema = zBillingBalanceResponse.extend({
  suggested_topup_amount_cents: wireCents.nullish(),
})

export type BillingBalance = z.infer<typeof BillingBalanceSchema>

export type CreditsScope = BillingScope

export interface CreditsSnapshot {
  readonly balance: BillingBalance
  readonly scope: CreditsScope
  readonly readAt: number
}

export interface CreditsReadOptions extends ScopedReadOptions {
  readonly fresh?: boolean
}

export interface CreditsReader {
  read: (
    options?: CreditsReadOptions,
  ) => Promise<BillingResult<CreditsSnapshot>>
  getSnapshot: () => CreditsSnapshot | undefined
  dispose: () => void
}

export interface CreditsReaderOptions {
  readonly transport: BillingTransport
  readonly scopeSource: BillingScopeSource
  readonly now?: () => number
}

export function createCreditsReader(
  options: CreditsReaderOptions,
): CreditsReader {
  const { transport, scopeSource, now = Date.now } = options

  const reader = createScopedReader<
    BillingBalance,
    CreditsSnapshot,
    CreditsReadOptions
  >({
    transport,
    scopeSource,
    route: CREDITS_ROUTE,
    parse: (body) => BillingBalanceSchema.safeParse(body),
    project: ({ data }, scope) => ({
      status: 'ok',
      value: { balance: data, scope, readAt: now() },
    }),
    publish: (value, fenced) => (fenced ? undefined : value),
  })

  return {
    read: (readOptions) => {
      if (readOptions?.fresh === true) reader.fenceInFlight()
      return reader.read(readOptions)
    },
    getSnapshot: reader.getSnapshot,
    dispose: reader.dispose,
  }
}
