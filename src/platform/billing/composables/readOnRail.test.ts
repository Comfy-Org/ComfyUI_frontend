import type { BillingResult } from '@comfyorg/account-core/billing'
import type { ErrorEvent } from '@sentry/vue'
import { describe, expect, it } from 'vitest'

import { sessionEndedReporting } from '@/platform/billing/composables/sessionEndedReporting'
import { isAccountScheduledForDeletion } from '@/platform/remote/ingest/ingestApiError'
import { sentryBeforeSend } from '@/platform/telemetry/sentryBeforeSend'

import { readOnRail } from './readOnRail'

const settle =
  <T>(result: BillingResult<T>) =>
  () =>
    Promise.resolve(result)

describe('readOnRail', () => {
  it('returns the value of a successful read', async () => {
    await expect(
      readOnRail(settle({ status: 'ok', value: 7 }), 'getBillingBalance'),
    ).resolves.toBe(7)
  })

  it('returns nothing for a superseded read', async () => {
    await expect(
      readOnRail(
        settle({ status: 'error', code: 'SUPERSEDED' }),
        'getBillingStatus',
      ),
    ).resolves.toBeUndefined()
  })

  it('reports a failed read in the Sentry group of the legacy method it replaces', async () => {
    const error = await readOnRail(
      settle({ status: 'error', code: 'REQUEST_FAILED', httpStatus: 400 }),
      'getBillingStatus',
    ).catch((caught: unknown) => caught)

    const event: ErrorEvent = { type: undefined }
    const reported = sentryBeforeSend(event, { originalException: error })

    expect(reported?.fingerprint).toEqual([
      'WorkspaceApiError',
      'getBillingStatus',
      '400',
      'REQUEST_FAILED',
    ])
    expect(reported?.tags).toMatchObject({
      workspace_api_operation: 'getBillingStatus',
    })
  })

  it('keeps a deletion-pending 403 recognizable so it stays out of Sentry', async () => {
    const error = await readOnRail(
      settle({
        status: 'error',
        code: 'REQUEST_FAILED',
        httpStatus: 403,
        serverMessage: 'Account has been scheduled for deletion',
      }),
      'getBillingBalance',
    ).catch((caught: unknown) => caught)

    expect(isAccountScheduledForDeletion(error)).toBe(true)
    expect(sessionEndedReporting(error)).toEqual({ sentryMode: 'never' })
  })

  it.for([
    {
      name: 'another 403 message',
      httpStatus: 403,
      serverMessage: 'Forbidden',
    },
    {
      name: 'the deletion text on a non-403',
      httpStatus: 400,
      serverMessage: 'Account has been scheduled for deletion',
    },
  ])(
    'keeps the billing code as the message for $name',
    async ({ httpStatus, serverMessage }) => {
      const error = await readOnRail(
        settle({
          status: 'error',
          code: 'REQUEST_FAILED',
          httpStatus,
          serverMessage,
        }),
        'getBillingBalance',
      ).catch((caught: unknown) => caught)

      expect(error).toMatchObject({ message: 'REQUEST_FAILED' })
      expect(sessionEndedReporting(error)).toEqual({})
    },
  )
})
