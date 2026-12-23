import { zGetBillingEventsResponse } from '@comfyorg/ingest-types/zod'
import type { z } from 'zod'

import type { BillingResult, BillingTransport } from './billingContracts'
import type { BillingScope, BillingScopeSource } from './billingScope'
import type { ScopedReadOptions } from './scopedReader'
import { createScopedReader } from './scopedReader'

export const BILLING_EVENTS_ROUTE = '/billing/events'

export type BillingEventsData = z.infer<typeof zGetBillingEventsResponse>
export type BillingEvent = BillingEventsData['events'][number]

export type BillingEventsScope = BillingScope

export interface BillingEventsSnapshot {
  readonly events: readonly BillingEvent[]
  readonly page: number
  readonly limit: number
  readonly total: number
  readonly totalPages: number
  readonly scope: BillingEventsScope
  readonly readAt: number
}

export interface BillingEventsReadOptions extends ScopedReadOptions {
  readonly page?: number
  readonly limit?: number
}

export interface BillingEventsReader {
  read: (
    options?: BillingEventsReadOptions,
  ) => Promise<BillingResult<BillingEventsSnapshot>>
  getSnapshot: () => BillingEventsSnapshot | undefined
  dispose: () => void
}

export interface BillingEventsReaderOptions {
  readonly transport: BillingTransport
  readonly scopeSource: BillingScopeSource
  readonly now?: () => number
}

function billingEventsRoute(
  options: BillingEventsReadOptions | undefined,
): string {
  const query = new URLSearchParams()
  if (options?.page !== undefined) query.set('page', String(options.page))
  if (options?.limit !== undefined) query.set('limit', String(options.limit))
  const search = query.toString()
  return search === ''
    ? BILLING_EVENTS_ROUTE
    : `${BILLING_EVENTS_ROUTE}?${search}`
}

export function createBillingEventsReader(
  options: BillingEventsReaderOptions,
): BillingEventsReader {
  const { transport, scopeSource, now = Date.now } = options

  const reader = createScopedReader<
    BillingEventsData,
    BillingEventsSnapshot,
    BillingEventsReadOptions
  >({
    transport,
    scopeSource,
    route: billingEventsRoute,
    parse: (body) => zGetBillingEventsResponse.safeParse(body),
    project: ({ data }, scope) => ({
      status: 'ok',
      value: { ...data, scope, readAt: now() },
    }),
  })

  return {
    read: reader.read,
    getSnapshot: reader.getSnapshot,
    dispose: reader.dispose,
  }
}
