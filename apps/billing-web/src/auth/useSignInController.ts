/**
 * The sign-in flow in one owner: the reducer for the credential and mint
 * phases, the identity restore listener, and the commands the view calls. The
 * view reads the returned state and holds no flow logic of its own.
 */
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

/** Why the workspace session was refused, as far as the sign-in page acts on it. */
export type SessionRefusal = Pick<SessionFailure, 'code' | 'organizationId'>

/** Whether this origin can offer sign-in: still asking, able to, or refused its configuration. */
type IdentityStatus = 'resolving' | 'ready' | 'unavailable'

export type SessionEstablishment =
  | { readonly status: 'ok' }
  | { readonly status: 'error'; readonly code: SessionErrorCode }

/** What the flow signs in against: this origin's session client, or the shared web session. */
export interface SignInPort {
  /** Non-null once someone is signed in, restored or interactive. */
  readonly user: Readonly<Ref<unknown>>
  readonly failure: Readonly<Ref<SessionRefusal | undefined>>
  readonly loadIdentity: () => Promise<FirebaseIdentity | undefined>
  /** Establishes the workspace session; resolves whether it holds, and the code when it does not. */
  readonly establish: (user?: User) => Promise<SessionEstablishment>
}

export function sessionClientPort(): SignInPort {
  const { user, failure } = useBillingWebSession()
  return {
    user,
    failure,
    loadIdentity: resolveBillingWebIdentity,
    /**
     * The client no longer auto-mints (see `billingWebSession.ts`), so every
     * mint this app issues goes through here — the one place that reads the
     * entry binding at the moment it actually mints, not at construction, so
     * a rebind that lands while the tab is signed out is not lost to a stale
     * default.
     */
    establish: async (requestedUser) => {
      const session = billingWebSessionClient()
      let target = boundWorkspaceId()
      for (;;) {
        const result = await session.ensureFresh(requestedUser, {
          workspaceId: target,
        })
        const currentTarget = boundWorkspaceId()
        if (currentTarget !== target) {
          if (
            requestedUser &&
            (user.value as { uid?: string } | null)?.uid !== requestedUser.uid
          )
            return { status: 'error', code: 'NOT_AUTHENTICATED' }
          target = currentTarget
          continue
        }
        return result?.status === 'ok'
          ? { status: 'ok' }
          : { status: 'error', code: result?.code ?? 'NOT_AUTHENTICATED' }
      }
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
  /**
   * A returning visitor leaves without ever seeing the form: the
   * restored-origin mint stays hidden through its successful sign-in.
   */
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
    // The session client publishes the credential before the mint promise
    // resolves, so the transition, not the caller, is what leaves the page.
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

  /** For the "sign-in unavailable" notice: re-fetches instead of leaving the page dead. */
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
      // No user argument: `restored` is a readonly proxy, and the client
      // already holds the raw current user.
      if (wasIdle && restoring.step === 'minting') void mint()
    },
    { immediate: true },
  )

  return {
    state,
    busy,
    leaving,
    errorMessage,
    /** The mint's own refusal, e.g. naming a workspace this account is not in. */
    sessionFailureCode: computed(() => port.failure.value?.code),
    /** The organization an `SSO_REQUIRED` refusal names, when it names one. */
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
