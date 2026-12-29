import { describe, expect, it } from 'vitest'

import { reduceBillingAddressCorrection } from './billingAddressCorrection'
import type {
  BillingAddressCorrection,
  BillingAddressCorrectionEvent,
  BillingAddressStatus,
} from './billingAddressCorrection'

const hidden: BillingAddressCorrection = { kind: 'hidden', workspaceId: 'ws-a' }
const required: BillingAddressCorrection = {
  kind: 'required',
  workspaceId: 'ws-a',
  launch: 'idle',
}
const opening: BillingAddressCorrection = { ...required, launch: 'opening' }
const opened: BillingAddressCorrection = { ...required, launch: 'opened' }
const corrected: BillingAddressCorrection = {
  kind: 'corrected',
  workspaceId: 'ws-a',
}

function read(
  status: BillingAddressStatus,
  workspaceId = 'ws-a',
): BillingAddressCorrectionEvent {
  return { type: 'statusRead', workspaceId, read: { status } }
}

function skipRead(skippedReloadId: string): BillingAddressCorrectionEvent {
  return {
    type: 'statusRead',
    workspaceId: 'ws-a',
    read: { status: 'correction_required', skippedReloadId },
  }
}

describe(reduceBillingAddressCorrection, () => {
  it.for<{
    name: string
    from: BillingAddressCorrection
    event: BillingAddressCorrectionEvent
    to: BillingAddressCorrection
  }>([
    {
      name: 'shows the banner for a confirmed correction',
      from: hidden,
      event: read('correction_required'),
      to: required,
    },
    {
      name: 'keeps the skipped reload that authorizes the correction',
      from: hidden,
      event: skipRead('skip-1'),
      to: { ...required, skippedReloadId: 'skip-1' },
    },
    {
      name: 'takes a skipped reload served after a review',
      from: required,
      event: skipRead('skip-1'),
      to: { ...required, skippedReloadId: 'skip-1' },
    },
    {
      name: 'takes a newer skipped reload without forgetting the opened editor',
      from: { ...opened, skippedReloadId: 'skip-1' },
      event: skipRead('skip-2'),
      to: { ...opened, skippedReloadId: 'skip-2' },
    },
    {
      name: 'drops the skipped reload once a review takes over',
      from: { ...required, skippedReloadId: 'skip-1' },
      event: read('correction_required'),
      to: required,
    },
    {
      name: 'stays hidden for an unaffected or member read',
      from: hidden,
      event: read('not_required'),
      to: hidden,
    },
    {
      name: 'stays hidden when the check is unavailable',
      from: hidden,
      event: read('unavailable'),
      to: hidden,
    },
    {
      name: 'keeps the banner when the check is unavailable after the editor opened',
      from: opened,
      event: read('unavailable'),
      to: opened,
    },
    {
      name: 'keeps the banner after a canceled or unchanged edit',
      from: opened,
      event: read('correction_required'),
      to: opened,
    },
    {
      name: 'reports a correction only after the editor opened and the server verified it',
      from: opened,
      event: read('verified'),
      to: corrected,
    },
    {
      name: 'clears without success when verified before this tab opened the editor',
      from: required,
      event: read('verified'),
      to: hidden,
    },
    {
      name: 'ignores a late read from another workspace',
      from: required,
      event: read('verified', 'ws-b'),
      to: required,
    },
    {
      name: 'drops the banner when the workspace changes',
      from: opened,
      event: { type: 'workspaceChanged', workspaceId: 'ws-b' },
      to: { kind: 'hidden', workspaceId: 'ws-b' },
    },
    {
      name: 'starts a launch from the banner',
      from: required,
      event: { type: 'launchStarted', workspaceId: 'ws-a' },
      to: opening,
    },
    {
      name: 'starts a fresh launch after returning from Stripe',
      from: opened,
      event: { type: 'launchStarted', workspaceId: 'ws-a' },
      to: opening,
    },
    {
      name: 'marks the editor opened',
      from: opening,
      event: { type: 'launchOpened', workspaceId: 'ws-a' },
      to: opened,
    },
    {
      name: 'returns to retry after a launch failure',
      from: opening,
      event: { type: 'launchFailed', workspaceId: 'ws-a' },
      to: required,
    },
    {
      name: 'ignores a launch event without a banner',
      from: hidden,
      event: { type: 'launchStarted', workspaceId: 'ws-a' },
      to: hidden,
    },
    {
      name: 'ignores a launch outcome for another workspace',
      from: opening,
      event: { type: 'launchOpened', workspaceId: 'ws-b' },
      to: opening,
    },
    {
      name: 'hides the banner when the feature is withdrawn',
      from: opened,
      event: { type: 'withdrawn' },
      to: hidden,
    },
    {
      name: 'does not repeat success on a later verified read',
      from: corrected,
      event: read('verified'),
      to: hidden,
    },
  ])('$name', ({ from, event, to }) => {
    expect(reduceBillingAddressCorrection(from, event)).toEqual(to)
  })
})
