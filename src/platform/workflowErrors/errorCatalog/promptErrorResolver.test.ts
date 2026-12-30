import { describe, expect, it } from 'vitest'

import { resolvePromptErrorMessage } from './promptErrorResolver'

const budgetCapError = {
  type: 'PAYMENT_REQUIRED',
  message: 'A workspace budget has been reached.',
  details: '',
  budget_cap: 'workspace',
  budget_resets_at: '2026-12-15T12:00:00Z',
}

describe('resolvePromptErrorMessage for a hard-cap refusal', () => {
  it('names the budget, its reset date and that running jobs may stop on Cloud', () => {
    expect(
      resolvePromptErrorMessage(budgetCapError, { isCloud: true }),
    ).toEqual({
      displayTitle: "Your workflow didn't run",
      displayMessage:
        'This workspace has used its budget for this month. You can run again on Dec 15, or contact a workspace owner to raise it. Jobs that are already running may also stop if they need more of this budget.',
      toastUnclamped: true,
    })
  })

  it.for([
    [7, 10, "7 of 10 runs queued. 3 didn't run."],
    [1, 2, "1 of 2 runs queued. 1 didn't run."],
  ] as const)(
    'heads the overlay with how much of a batch ran when %i of %i runs queued, and keeps the whole refusal below it',
    ([queued, requested, line]) => {
      const partialBatchRefusal = {
        ...budgetCapError,
        batch_queued: queued,
        batch_requested: requested,
      }
      const refusal =
        'This workspace has used its budget for this month. You can run again on Dec 15, or contact a workspace owner to raise it. Jobs that are already running may also stop if they need more of this budget.'
      expect(
        resolvePromptErrorMessage(partialBatchRefusal, { isCloud: true }),
      ).toEqual({
        displayTitle: "Your workflow didn't run",
        displayMessage: `${line}\n${refusal}`,
        toastUnclamped: true,
        toastTitle: line,
        toastMessage: refusal,
      })
    },
  )

  it('keeps the deployment sentence free of a reset date', () => {
    const deploymentCapError = { ...budgetCapError, budget_cap: 'deployment' }
    expect(
      resolvePromptErrorMessage(deploymentCapError, { isCloud: true })
        .displayMessage,
    ).toBe(
      "This deployment has used its budget for this month, so it's paused. Contact a workspace owner to raise the budget, then start it again. Jobs that are already running may also stop if they need more of this budget.",
    )
  })

  it('ignores the hard-cap fields off Cloud', () => {
    const unnamedCapError = { ...budgetCapError, message: 'Payment Required' }
    expect(
      resolvePromptErrorMessage(unnamedCapError, { isCloud: false })
        .displayTitle,
    ).toBeUndefined()
  })
})

it('preserves the Google sign-in reason when the plans dialog cannot open', () => {
  const error = {
    type: 'CLOUD_SUBSCRIPTION_REQUIRED',
    reason: 'google_sign_in_required',
    message: 'Subscription required',
    details: '',
  }
  expect(resolvePromptErrorMessage(error, { isCloud: true })).toMatchObject({
    catalogId: 'google_sign_in_required',
    displayTitle: 'Free runs need Google sign-in',
    displayMessage: expect.stringContaining('Sign in with Google'),
  })
})
