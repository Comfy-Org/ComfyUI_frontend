import { describe, expect, it } from 'vitest'

import {
  addCreditsRefusalFor,
  readBillingErrorCode,
} from '@comfyorg/account-core/billing'

import { topupCheckoutFailure } from '@/platform/billing/addCredits/addCreditsFacts'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'

import { failedTopup, pendingTopup, settledTopup } from './billingSdkTestUtils'
import {
  projectHostedTopupCheckoutResult,
  projectTopupOperation,
  projectTopupResult,
} from './topupOperationView'

describe('projectTopupOperation', () => {
  it('hands the dialog the hosted verification link', () => {
    const view = projectTopupOperation(
      pendingTopup({ actionUrl: 'https://verify.example/op-1' }),
    )

    expect(view).toMatchObject({
      opId: 'op-1',
      status: 'pending',
      actionUrl: 'https://verify.example/op-1',
      errorMessage: null,
    })
  })

  it.for([
    ['required', { canRetryAuthentication: true, isAuthenticating: false }],
    ['in_progress', { canRetryAuthentication: false, isAuthenticating: true }],
  ] as const)('reflects a %s in-page challenge', ([status, expected]) => {
    expect(
      projectTopupOperation(
        pendingTopup({
          presentation: 'embedded',
          authenticationState: 'requires_action',
          challenge: { clientSecret: 'pi_secret', status },
        }),
      ),
    ).toMatchObject(expected)
  })

  it('explains a declined retry with the coded reason, never server text', () => {
    const view = projectTopupOperation(
      pendingTopup({
        authenticationState: 'failed_retryable',
        declineReason: 'insufficient_funds',
      }),
    )

    expect(view?.errorMessage).toBe(
      'This payment method has insufficient funds. Try another payment method or contact your bank.',
    )
  })

  it('surfaces an operation support must reconcile by its id', () => {
    const view = projectTopupOperation(settledTopup('reconciliation_needed'))

    expect(view).toMatchObject({
      opId: 'op-1',
      status: 'reconciliation_needed',
    })
  })

  it.for(['succeeded', 'timed_out', 'superseded'] as const)(
    'drops a %s operation from the dialog',
    (phase) => {
      expect(projectTopupOperation(settledTopup(phase))).toBeUndefined()
    },
  )
})

describe('projectTopupResult', () => {
  it('reports a settled purchase as the completed response', () => {
    expect(
      projectTopupResult(
        {
          status: 'ok',
          operation: settledTopup('succeeded'),
          creditsReconciled: true,
        },
        1000,
      ),
    ).toEqual({
      billing_op_id: 'op-1',
      topup_id: '',
      status: 'completed',
      amount_cents: 1000,
    })
  })

  it('reports a decline as the failed response', () => {
    expect(
      projectTopupResult(
        { status: 'declined', operation: failedTopup() },
        1000,
      ),
    ).toMatchObject({ billing_op_id: 'op-1', status: 'failed' })
  })

  it('reports a purchase this tab stopped observing as still pending', () => {
    expect(
      projectTopupResult(
        { status: 'unsettled', operation: settledTopup('timed_out') },
        1000,
      ),
    ).toMatchObject({ billing_op_id: 'op-1', status: 'pending' })
  })

  it('throws the API error whose code the dialog already handles', () => {
    expect(() =>
      projectTopupResult(
        {
          status: 'error',
          code: 'NO_PAYMENT_METHOD',
          recoveryAction: 'replace_payment_method',
        },
        1000,
      ),
    ).toThrow(
      expect.objectContaining({
        name: 'WorkspaceApiError',
        code: 'NO_PAYMENT_METHOD',
      }),
    )
  })

  it('names the earlier top-up still settling instead of an unknown error', () => {
    expect(() =>
      projectTopupResult(
        { status: 'error', code: 'OPERATION_ALREADY_PENDING' },
        1000,
      ),
    ).toThrow(
      expect.objectContaining({
        name: 'WorkspaceApiError',
        code: 'OPERATION_ALREADY_PENDING',
        failureCategory: 'stale_operation',
        message:
          'A top-up you started earlier is still going through. Finish verifying it or wait for it to complete before adding more credits.',
      }),
    )
  })

  it('carries the sentence the server wrote for a refused purchase', () => {
    expect(() =>
      projectTopupResult(
        {
          status: 'error',
          code: 'REQUEST_FAILED',
          httpStatus: 429,
          serverCode: readBillingErrorCode({
            code: 'TOPUP_RATE_LIMITED',
            message: 'Too many top-ups in a short time.',
          }),
          serverMessage: 'Too many top-ups in a short time.',
        },
        1000,
      ),
    ).toThrow(
      expect.objectContaining({
        name: 'WorkspaceApiError',
        code: 'TOPUP_RATE_LIMITED',
        message: 'Too many top-ups in a short time.',
      }),
    )
  })

  it('carries the HTTP status of a transport failure', () => {
    let thrown: unknown
    try {
      projectTopupResult(
        { status: 'error', code: 'REQUEST_FAILED', httpStatus: 503 },
        1000,
      )
    } catch (error) {
      thrown = error
    }

    expect(thrown).toBeInstanceOf(WorkspaceApiError)
    expect(thrown).toMatchObject({ status: 503, code: 'REQUEST_FAILED' })
  })
})

describe('projectHostedTopupCheckoutResult', () => {
  it.for([
    {
      name: 'a local refusal',
      failure: {
        status: 'error',
        code: 'INVALID_AMOUNT',
        details: { reason: 'above_max' },
      },
    },
    {
      name: 'a server refusal',
      failure: {
        status: 'error',
        code: 'INVALID_AMOUNT',
        httpStatus: 400,
        serverCode: readBillingErrorCode({
          code: 'INVALID_AMOUNT',
          message: 'Amount is above the workspace limit.',
        }),
        details: { reason: 'above_max' },
      },
    },
  ] as const)(
    'keeps $name above-max through the SDK-to-Cloud error conversion',
    ({ failure }) => {
      let thrown: unknown
      try {
        projectHostedTopupCheckoutResult(failure)
      } catch (error) {
        thrown = error
      }

      expect(addCreditsRefusalFor(topupCheckoutFailure(thrown))).toEqual({
        kind: 'amount_above_max',
      })
    },
  )

  it.for([
    [{ status: 'error', code: 'INVALID_RETURN_URL' }, 'validation'],
    [{ status: 'error', code: 'NOT_AVAILABLE' }, 'api_rejected'],
    [{ status: 'error', code: 'REQUEST_FAILED' }, 'network'],
  ] as const)('throws %o as a %s API error', ([failure, failureCategory]) => {
    expect(() => projectHostedTopupCheckoutResult(failure)).toThrow(
      expect.objectContaining({
        name: 'WorkspaceApiError',
        code: failure.code,
        failureCategory,
      }),
    )
  })
})
