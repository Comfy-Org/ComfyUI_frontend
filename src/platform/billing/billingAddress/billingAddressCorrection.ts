/** The server's answer to whether this workspace's owner must correct the Stripe billing address. */
export type BillingAddressStatus =
  | 'correction_required'
  | 'verified'
  | 'not_required'
  | 'unavailable'

/** One address status answer; `skippedReloadId` names the skipped auto top-up that alone authorizes the correction, absent when a billing address review does. */
export type BillingAddressRead =
  | {
      readonly status: 'correction_required'
      readonly skippedReloadId?: string
    }
  | { readonly status: Exclude<BillingAddressStatus, 'correction_required'> }

export type BillingAddressCorrection =
  | { readonly kind: 'hidden'; readonly workspaceId: string | null }
  | {
      readonly kind: 'required'
      readonly workspaceId: string
      readonly launch: 'idle' | 'opening' | 'opened'
      readonly skippedReloadId?: string
    }
  | { readonly kind: 'corrected'; readonly workspaceId: string }

export type BillingAddressCorrectionEvent =
  | { readonly type: 'workspaceChanged'; readonly workspaceId: string | null }
  | { readonly type: 'withdrawn' }
  | {
      readonly type: 'statusRead'
      readonly workspaceId: string
      readonly read: BillingAddressRead
    }
  | { readonly type: 'launchStarted'; readonly workspaceId: string }
  | { readonly type: 'launchOpened'; readonly workspaceId: string }
  | { readonly type: 'launchFailed'; readonly workspaceId: string }

function statusRead(
  state: BillingAddressCorrection,
  workspaceId: string,
  read: BillingAddressRead,
): BillingAddressCorrection {
  switch (read.status) {
    case 'unavailable':
      return state
    case 'correction_required':
      return {
        kind: 'required',
        workspaceId,
        launch: state.kind === 'required' ? state.launch : 'idle',
        skippedReloadId: read.skippedReloadId,
      }
    case 'verified':
      return state.kind === 'required' && state.launch === 'opened'
        ? { kind: 'corrected', workspaceId }
        : { kind: 'hidden', workspaceId }
    case 'not_required':
      return { kind: 'hidden', workspaceId }
  }
}

function launchStep(
  state: BillingAddressCorrection,
  type: 'launchStarted' | 'launchOpened' | 'launchFailed',
): BillingAddressCorrection {
  if (state.kind !== 'required') return state
  if (type === 'launchStarted')
    return state.launch === 'opening' ? state : { ...state, launch: 'opening' }
  if (state.launch !== 'opening') return state
  return { ...state, launch: type === 'launchOpened' ? 'opened' : 'idle' }
}

/** Applies one event; anything about a workspace other than the current one leaves the state untouched. */
export function reduceBillingAddressCorrection(
  state: BillingAddressCorrection,
  event: BillingAddressCorrectionEvent,
): BillingAddressCorrection {
  if (event.type === 'workspaceChanged')
    return event.workspaceId === state.workspaceId
      ? state
      : { kind: 'hidden', workspaceId: event.workspaceId }
  if (event.type === 'withdrawn')
    return { kind: 'hidden', workspaceId: state.workspaceId }
  if (event.workspaceId !== state.workspaceId) return state
  if (event.type === 'statusRead')
    return statusRead(state, event.workspaceId, event.read)
  return launchStep(state, event.type)
}
