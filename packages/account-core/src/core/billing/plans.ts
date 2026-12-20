import {
  zGetBillingPlansResponse,
  zPlanFeatureItem,
  zSubscriptionPaymentRecovery,
} from '@comfyorg/ingest-types/zod'
import { z } from 'zod'

import type { BillingResult, BillingTransport } from './billingContracts'
import type { BillingScope, BillingScopeSource } from './billingScope'
import type { ScopedReadOptions } from './scopedReader'
import { createScopedReader } from './scopedReader'

export const PLANS_ROUTE = '/billing/plans'

const CompatiblePlanSchema = z.looseObject({
  feature_items: z
    .array(z.unknown())
    .transform((items) =>
      items.filter((item) => zPlanFeatureItem.safeParse(item).success),
    )
    .optional(),
})

const RecognizedPaymentRecoverySchema = z
  .unknown()
  .transform((recovery) =>
    zSubscriptionPaymentRecovery.safeParse(recovery).success
      ? recovery
      : undefined,
  )
  .optional()

const BillingPlansBodySchema = z
  .looseObject({
    plans: z.array(CompatiblePlanSchema),
    subscription_payment_recovery: RecognizedPaymentRecoverySchema,
  })
  .pipe(zGetBillingPlansResponse)

export type BillingPlansData = z.infer<typeof BillingPlansBodySchema>

export type PlansScope = BillingScope

export interface PlansSnapshot {
  readonly scope: PlansScope
  readonly data: BillingPlansData
  readonly readAt: number
}

export interface PlansReadOptions extends ScopedReadOptions {
  readonly timeoutMs?: number
}

export interface PlansReader {
  read: (options?: PlansReadOptions) => Promise<BillingResult<PlansSnapshot>>
  getSnapshot: () => PlansSnapshot | undefined
  dispose: () => void
}

export interface PlansReaderOptions {
  readonly transport: BillingTransport
  readonly scopeSource: BillingScopeSource
  readonly now?: () => number
}

export function createPlansReader(options: PlansReaderOptions): PlansReader {
  const { transport, scopeSource, now = Date.now } = options

  const reader = createScopedReader<
    BillingPlansData,
    PlansSnapshot,
    PlansReadOptions
  >({
    transport,
    scopeSource,
    route: PLANS_ROUTE,
    parse: (body) => BillingPlansBodySchema.safeParse(body),
    timeoutMs: (readOptions) => readOptions?.timeoutMs,
    project: ({ data }, scope) => ({
      status: 'ok',
      value: { scope, data, readAt: now() },
    }),
  })

  return {
    read: reader.read,
    getSnapshot: reader.getSnapshot,
    dispose: reader.dispose,
  }
}
