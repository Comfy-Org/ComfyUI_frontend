import type { FirebaseIdentity } from '@comfyorg/account-core/firebase'
import { authErrorMessage } from '@comfyorg/account-core/firebaseAuthError'
import type { AuthErrorCopy } from '@comfyorg/account-core/firebaseAuthError'
import type {
  SessionErrorCode,
  SessionFailure,
} from '@comfyorg/account-core/session'
import type { User, UserCredential } from 'firebase/auth'
import { computed, ref, watch } from 'vue'
import type { Ref } from 'vue'

import type {
  SignInEvent,
  SignInProvider,
  SignInState,
} from '@/auth/signInState'
import { signInTransition } from '@/auth/signInState'
import { resolveBillingWebIdentity } from '@/config/firebase'
import { boundWorkspaceId } from '@/entry/workspaceBinding'
import en from '@/locales/en/main.json' with { type: 'json' }
import {
  billingWebSessionClient,
  useBillingWebSession,
} from '@/session/billingWebSession'

const AUTH_ERROR_COPY: AuthErrorCopy = en.auth.errors

export type SessionRefusal = Pick<SessionFailure, 'code' | 'organizationId'>

type IdentityStatus = 'resolving' | 'ready' | 'unavailable'

export type SessionEstablishment =
  | { readonly status: 'ok' }
  | { readonly status: 'error'; readonly code: SessionErrorCode }

export interface SignInPort {
  readonly user: Readonly<Ref<unknown>>
  readonly failure: Readonly<Ref<SessionRefusal | undefined>>
  readonly loadIdentity: () => Promise<FirebaseIdentity | undefined>
  readonly establish: (user?: User) => Promise<SessionEstablishment>
}

export function sessionClientPort(): SignInPort {
  const { user, failure } = useBillingWebSession()
  return {
    user,
    failure,
    loadIdentity: resolveBillingWebIdentity,
    establish: async (requestedUser) => {
      const result = await billingWebSessionClient().ensureFresh(
        requestedUser,
        { workspaceId: boundWorkspaceId() },
      )
      return result?.status === 'ok'
        ? { status: 'ok' }
        : { status: 'error', code: result?.code ?? 'NOT_AUTHENTICATED' }
    },
  }
}

export function useSignInController(
  onSignedIn: () => void,
  port: SignInPort = sessionClientPort(),
) {
  const { user } = port
  const state = ref<SignInState>({ step: 'idle' })
  const identity = ref<FirebaseIdentity>()
  const identityResolving = ref(true)
  async function loadIdentity(): Promise<void> {
    identityResolving.value = true
    identity.value = await port.loadIdentity()
    identityResolving.value = false
  }
  void loadIdentity()

  const busy = computed(
    () => state.value.step === 'pending' || state.value.step === 'minting',
  )
  const leaving = computed(() => {
    const current = state.value
    if (current.step === 'minting') return current.origin === 'restored'
    if (current.step === 'signedIn')
      return current.origin === 'restored' && !current.mintFailed
    return false
  })
  const errorMessage = computed(() =>
    state.value.step === 'error'
      ? authErrorMessage(state.value.classification, AUTH_ERROR_COPY)
      : '',
  )

  function dispatch(event: SignInEvent): SignInState {
    const before = state.value
    const next = signInTransition(before, event)
    state.value = next
    if (
      before.step === 'minting' &&
      next.step === 'signedIn' &&
      !next.mintFailed
    )
      onSignedIn()
    return next
  }

  async function mint(requestedUser?: User): Promise<void> {
    const held = await port.establish(requestedUser)
    dispatch(
      held.status === 'ok' ? { type: 'mintSucceeded' } : { type: 'mintFailed' },
    )
  }

  async function completeSignIn(
    provider: SignInProvider,
    authenticate: (identity: FirebaseIdentity) => Promise<UserCredential>,
  ): Promise<void> {
    if (!identity.value || busy.value) return
    dispatch({ type: 'signInStarted', provider })
    let credential: UserCredential
    try {
      credential = await authenticate(identity.value)
    } catch (error) {
      dispatch({ type: 'signInFailed', error })
      return
    }
    dispatch({ type: 'credentialSucceeded' })
    await mint(credential.user)
  }

  function signInWith(provider: 'google' | 'github'): Promise<void> {
    return completeSignIn(provider, (identity) =>
      provider === 'google'
        ? identity.signInWithGoogle()
        : identity.signInWithGitHub(),
    )
  }

  function submitEmail(credentials: {
    email: string
    password: string
  }): Promise<void> {
    return completeSignIn('email', (identity) =>
      identity.signInWithEmail(credentials.email, credentials.password),
    )
  }

  async function retryMint(): Promise<void> {
    dispatch({ type: 'mintRetried' })
    await mint()
  }

  async function retryAvailability(): Promise<void> {
    await loadIdentity()
  }

  watch(
    user,
    (restored) => {
      if (!restored) {
        dispatch({ type: 'signedOut' })
        return
      }
      const wasIdle = state.value.step !== 'minting'
      const restoring = dispatch({ type: 'userRestored' })
      if (wasIdle && restoring.step === 'minting') void mint()
    },
    { immediate: true },
  )

  return {
    state,
    busy,
    leaving,
    errorMessage,
    sessionFailureCode: computed(() => port.failure.value?.code),
    ssoOrganizationId: computed(() => port.failure.value?.organizationId),
    identityStatus: computed<IdentityStatus>(() => {
      if (identity.value) return 'ready'
      return identityResolving.value ? 'resolving' : 'unavailable'
    }),
    signInWith,
    submitEmail,
    retryMint,
    retryAvailability,
  }
}
