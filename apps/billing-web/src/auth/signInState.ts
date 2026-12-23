import type { AuthErrorClassification } from '@comfyorg/account-core/firebaseAuthError'
import { classifyAuthError } from '@comfyorg/account-core/firebaseAuthError'

export type SignInProvider = 'google' | 'github' | 'email'

type SignInOrigin = 'interactive' | 'restored'

export type SignInState =
  | { readonly step: 'idle' }
  | { readonly step: 'pending'; readonly provider: SignInProvider }
  | { readonly step: 'minting'; readonly origin: SignInOrigin }
  | { readonly step: 'error'; readonly classification: AuthErrorClassification }
  | {
      readonly step: 'signedIn'
      readonly origin: SignInOrigin
      readonly mintFailed?: true
    }

export type SignInEvent =
  | { readonly type: 'signInStarted'; readonly provider: SignInProvider }
  | { readonly type: 'credentialSucceeded' }
  | { readonly type: 'signInFailed'; readonly error: unknown }
  | { readonly type: 'userRestored' }
  | { readonly type: 'mintSucceeded' }
  | { readonly type: 'mintFailed' }
  | { readonly type: 'mintRetried' }
  | { readonly type: 'signedOut' }

function attemptInFlight(state: SignInState): boolean {
  return state.step === 'pending' || state.step === 'minting'
}

function started(state: SignInState, provider: SignInProvider): SignInState {
  return attemptInFlight(state) ? state : { step: 'pending', provider }
}

function restored(state: SignInState): SignInState {
  return state.step === 'idle' || state.step === 'error'
    ? { step: 'minting', origin: 'restored' }
    : state
}

function minted(state: SignInState): SignInState {
  if (state.step === 'minting') {
    return { step: 'signedIn', origin: state.origin }
  }
  return state.step === 'signedIn' && state.mintFailed
    ? { step: 'signedIn', origin: state.origin }
    : state
}

function mintRefused(state: SignInState): SignInState {
  return state.step === 'minting'
    ? { step: 'signedIn', origin: state.origin, mintFailed: true }
    : state
}

function mintRetried(state: SignInState): SignInState {
  return state.step === 'signedIn' && state.mintFailed
    ? { step: 'minting', origin: state.origin }
    : state
}

function signedOut(state: SignInState): SignInState {
  return attemptInFlight(state) ? state : { step: 'idle' }
}

export function signInTransition(
  state: SignInState,
  event: SignInEvent,
): SignInState {
  switch (event.type) {
    case 'signInStarted':
      return started(state, event.provider)
    case 'credentialSucceeded':
      return { step: 'minting', origin: 'interactive' }
    case 'signInFailed':
      return { step: 'error', classification: classifyAuthError(event.error) }
    case 'userRestored':
      return restored(state)
    case 'mintSucceeded':
      return minted(state)
    case 'mintFailed':
      return mintRefused(state)
    case 'mintRetried':
      return mintRetried(state)
    case 'signedOut':
      return signedOut(state)
  }
}
