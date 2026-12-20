import type { CredentialStorage } from './credentialCache'
import {
  DEFAULT_FRESH_MARGIN_MS,
  createCredentialCache,
  decodeAdopted,
  isCredentialFresh,
  selectFreshCredential,
} from './credentialCache'
import type { AccountIdentity } from './identity'
import { abortable, exchangeToken } from './exchange'
import type { MintDispatch } from './mintCoordinator'
import { createMintCoordinator } from './mintCoordinator'
import type { RefreshHost } from './refreshScheduler'
import { createRefreshScheduler } from './refreshScheduler'
import type {
  AccountCredential,
  AccountUser,
  RefreshSchedulerOptions,
  SessionErrorCode,
  SessionFailure,
  SessionResult,
} from './sessionContracts'
import type {
  SessionEffect,
  SessionEvent,
  SessionTransition,
} from './sessionState'
import {
  arbitrateMint,
  initialSessionState,
  scheduledMintHolds,
  transition,
} from './sessionState'

export type { AccountIdentity } from './identity'
export type {
  AccountCredential,
  AccountUser,
  CrossTabRefreshPort,
  MintHandle,
  RefreshSchedulerOptions,
  ScheduledRefreshReport,
  SessionErrorCode,
  SessionFailure,
  SessionRefreshOutcome,
  SessionResult,
} from './sessionContracts'
export { isPermanentSessionError } from './sessionContracts'
export type { CredentialStorage } from './credentialCache'
export { isCredentialFresh } from './credentialCache'

export const SESSION_ERROR_CODES: Readonly<Record<SessionErrorCode, true>> = {
  NOT_AUTHENTICATED: true,
  INVALID_FIREBASE_TOKEN: true,
  ACCESS_DENIED: true,
  WORKSPACE_NOT_FOUND: true,
  TOKEN_EXCHANGE_FAILED: true,
  SSO_REQUIRED: true,
}

export { SESSION_TELEMETRY_EVENT } from '#/telemetry'

export interface SessionRequestOptions {
  readonly fetchImpl?: typeof fetch
  readonly now?: () => number
  readonly signal?: AbortSignal
  readonly timeoutMs?: number
  readonly workspaceId?: string
  readonly preserveCredentialOnTransientFailure?: boolean
}

export interface SessionClientOptions extends SessionRequestOptions {
  readonly exchangeUrl: string
  readonly storage: CredentialStorage
  readonly freshMarginMs?: number
  readonly refreshScheduler?: RefreshSchedulerOptions
  readonly autoMint?: boolean
}

export type SessionSnapshot<TUser extends AccountUser = AccountUser> =
  | {
      readonly phase: 'pending'
      readonly user: null
      readonly session: undefined
    }
  | {
      readonly phase: 'signed-out'
      readonly user: null
      readonly session: undefined
    }
  | {
      readonly phase: 'minting'
      readonly user: TUser
      readonly session: undefined
    }
  | {
      readonly phase: 'authenticated'
      readonly user: TUser
      readonly session: AccountCredential
    }
  | {
      readonly phase: 'error'
      readonly user: TUser
      readonly session: undefined
      readonly failure: SessionFailure
    }

export interface SessionClient<TUser extends AccountUser = AccountUser> {
  dispose: () => void
  getSnapshot: () => SessionSnapshot<TUser>
  subscribe: (
    listener: (snapshot: SessionSnapshot<TUser>) => void,
  ) => () => void
  getToken: () => string | undefined
  ensureFresh: (
    requestedUser?: AccountUser,
    options?: SessionRequestOptions,
  ) => Promise<SessionResult | undefined>
  remint: (
    requestedUser?: AccountUser,
    options?: SessionRequestOptions,
  ) => Promise<SessionResult | undefined>
  invalidate: () => void
  clearStoredCredential: () => void
}

const DEFAULT_MINT_TIMEOUT_MS = 15_000

export function createSessionClient<TUser extends AccountUser = AccountUser>(
  clientOptions: SessionClientOptions,
  identity?: AccountIdentity<TUser>,
): SessionClient<TUser> {
  const {
    exchangeUrl,
    storage,
    freshMarginMs = DEFAULT_FRESH_MARGIN_MS,
    autoMint = true,
  } = clientOptions

  let state = initialSessionState<TUser>()
  const listeners = new Set<(snapshot: SessionSnapshot<TUser>) => void>()
  const cache = createCredentialCache(storage)
  const mints = createMintCoordinator()

  function getSnapshot(): SessionSnapshot<TUser> {
    const { user, identitySettled, credential, failure } = state
    if (!user) {
      return identitySettled
        ? { phase: 'signed-out', user: null, session: undefined }
        : { phase: 'pending', user: null, session: undefined }
    }
    if (credential) {
      return { phase: 'authenticated', user, session: credential }
    }
    if (failure) {
      return { phase: 'error', user, session: undefined, failure }
    }
    return { phase: 'minting', user, session: undefined }
  }

  function publish(): void {
    const snapshot = getSnapshot()
    listeners.forEach((listener) => listener(snapshot))
  }

  function targetMismatch(
    session: AccountCredential,
    target: string | undefined,
  ): SessionFailure | undefined {
    return target !== undefined && session.workspace.id !== target
      ? { status: 'error', code: 'ACCESS_DENIED' }
      : undefined
  }

  function mint(
    user: AccountUser,
    options: SessionRequestOptions,
  ): Promise<SessionResult> {
    const workspaceId = options.workspaceId ?? clientOptions.workspaceId
    if (workspaceId === '') {
      return Promise.resolve({ status: 'error', code: 'WORKSPACE_NOT_FOUND' })
    }
    return exchangeToken(user, {
      exchangeUrl,
      body: workspaceId ? { workspace_id: workspaceId } : {},
      fetchImpl:
        options.fetchImpl ?? clientOptions.fetchImpl ?? globalThis.fetch,
      signal: options.signal ?? clientOptions.signal,
      timeoutMs:
        options.timeoutMs ?? clientOptions.timeoutMs ?? DEFAULT_MINT_TIMEOUT_MS,
      now: () => options.now?.() ?? clientOptions.now?.() ?? Date.now(),
    })
  }

  function hostNow(): number {
    return clientOptions.now?.() ?? Date.now()
  }

  function runEffect(effect: SessionEffect, now: () => number): void {
    switch (effect.type) {
      case 'persist':
        cache.write(effect.session, effect.target)
        return
      case 'clearStorage':
        cache.clear()
        return
      case 'stopScheduler':
        scheduler?.stop()
        return
      case 'armScheduler':
        scheduler?.armAfterCommit(effect.session, now())
        return
      case 'abandonInFlight':
        mints.abandon()
        return
      case 'publish':
        publish()
        return
    }
  }

  function commit(
    event: SessionEvent<TUser>,
    now: () => number = hostNow,
  ): SessionTransition<TUser> {
    const next = transition(state, event)
    state = next.state
    for (const effect of next.effects) runEffect(effect, now)
    return next
  }

  function sharedMint(
    user: AccountUser,
    options: SessionRequestOptions,
    forced: boolean,
  ): MintDispatch {
    const target = options.workspaceId ?? clientOptions.workspaceId
    return mints.dispatch(user.uid, target, forced, () => {
      const { mintSequence } = commit({ type: 'mint-started' }).state
      return { mintId: mintSequence, response: mint(user, options) }
    })
  }

  function ensureCore(
    user: AccountUser,
    options: SessionRequestOptions,
  ): MintDispatch {
    const now = options.now?.() ?? clientOptions.now?.() ?? Date.now()
    const target = options.workspaceId ?? clientOptions.workspaceId
    const fresh = selectFreshCredential(
      [
        () => ({
          credential: state.credential,
          target: state.credentialTarget,
        }),
        () => cache.read(user.uid),
      ],
      user.uid,
      target,
      now,
      freshMarginMs,
    )
    if (fresh) {
      return {
        mintId: state.mintSequence,
        response: Promise.resolve({ status: 'ok', session: fresh }),
        joined: false,
      }
    }
    return sharedMint(user, options, false)
  }

  function remintCore(
    user: AccountUser,
    options: SessionRequestOptions,
  ): MintDispatch {
    cache.clear()
    return sharedMint(user, options, true)
  }

  const scheduler: ReturnType<typeof createRefreshScheduler> | undefined =
    clientOptions.refreshScheduler
      ? createRefreshScheduler(clientOptions.refreshScheduler, {
          now: hostNow,
          getCurrentUser: () => state.user,
          getCredential: () => state.credential,
          captureGuards: () => ({
            epoch: state.identityEpoch,
            invalidation: state.invalidationEpoch,
          }),
          guardsHold: (guards, user, mintId) =>
            scheduledMintHolds(state, guards, user.uid, mintId),
          mint: (user) =>
            sharedMint(user, { workspaceId: state.credentialTarget }, true),
          commitRefreshed: (session, mintId) => {
            const mismatch = targetMismatch(session, state.credentialTarget)
            if (mismatch) {
              commit({
                type: 'mint-rejected',
                origin: 'scheduler',
                failure: mismatch,
              })
              return mismatch
            }
            commit({
              type: 'mint-committed',
              origin: 'scheduler',
              session,
              mintId,
            })
            return undefined
          },
          commitPermanentFailure: (failure) => {
            commit({ type: 'mint-rejected', origin: 'scheduler', failure })
          },
          commitExpired: (expiring) =>
            state.credential === expiring
              ? commit({ type: 'credential-expired', expiring }).state.failure
              : undefined,
          parseAdopted: decodeAdopted,
          commitAdopted: (session) => {
            commit({ type: 'credential-adopted', session })
          },
        } satisfies RefreshHost)
      : undefined

  async function refreshWith(
    core: (user: AccountUser, options: SessionRequestOptions) => MintDispatch,
    requestedUser?: AccountUser,
    options: SessionRequestOptions = {},
  ): Promise<SessionResult | undefined> {
    const user = requestedUser ?? state.user
    if (!user) return undefined

    const startEpoch = state.identityEpoch
    const startInvalidation = state.invalidationEpoch
    const startedSignedOut = state.user === null
    const requestedTarget = options.workspaceId ?? clientOptions.workspaceId
    const { mintId, response, joined } = core(user, options)
    let result: SessionResult
    try {
      result = options.signal
        ? await abortable(response, options.signal)
        : await response
    } catch {
      return { status: 'error', code: 'TOKEN_EXCHANGE_FAILED' }
    }
    const arbitration = arbitrateMint(state, {
      mintId,
      joined,
      explicitUser: requestedUser !== undefined,
      userUid: user.uid,
      requestedTarget,
      startEpoch,
      startInvalidation,
      startedSignedOut,
    })
    if (arbitration.verdict === 'superseded') return undefined
    if (arbitration.verdict === 'reuse') {
      return { status: 'ok', session: arbitration.session }
    }
    return commitCallerMint(result, mintId, requestedTarget, options)
  }

  function commitCallerMint(
    result: SessionResult,
    mintId: number,
    requestedTarget: string | undefined,
    options: SessionRequestOptions,
  ): SessionResult {
    const rejectMint = (failure: SessionFailure): SessionFailure => {
      commit({
        type: 'mint-rejected',
        origin: 'caller',
        failure,
        preserveCredentialOnTransientFailure:
          options.preserveCredentialOnTransientFailure === true,
      })
      return failure
    }
    if (result.status !== 'ok') return rejectMint(result)
    const mismatch = targetMismatch(result.session, requestedTarget)
    if (mismatch) return rejectMint(mismatch)
    commit(
      {
        type: 'mint-committed',
        origin: 'caller',
        session: result.session,
        target: requestedTarget,
        mintId,
      },
      () => options.now?.() ?? hostNow(),
    )
    return result
  }

  function subscribeIdentity(port: AccountIdentity<TUser>): () => void {
    let active = true
    const unsubscribe = port.onUserChanged((next) => {
      if (!active) return
      commit({ type: 'identity-changed', user: next })
      const publishLeftThisDeliveryCurrent = state.user === next
      if (next && autoMint && publishLeftThisDeliveryCurrent) {
        void refreshWith(ensureCore, next)
      }
    })
    return () => {
      if (!active) return
      active = false
      unsubscribe()
      commit({ type: 'identity-detached' })
    }
  }

  const detachIdentity = identity ? subscribeIdentity(identity) : undefined

  return {
    dispose() {
      detachIdentity?.()
    },
    getSnapshot,
    subscribe(listener) {
      listeners.add(listener)
      try {
        listener(getSnapshot())
      } catch (error) {
        listeners.delete(listener)
        throw error
      }
      return () => listeners.delete(listener)
    },
    getToken() {
      const { user, credential } = state
      return credential !== undefined &&
        user?.uid === credential.uid &&
        isCredentialFresh(credential, hostNow(), 0)
        ? credential.token
        : undefined
    },
    ensureFresh: (requestedUser, options) =>
      refreshWith(ensureCore, requestedUser, options),
    remint: (requestedUser, options) =>
      refreshWith(remintCore, requestedUser, options),
    invalidate() {
      commit({ type: 'invalidated' })
    },
    clearStoredCredential() {
      cache.clear()
    },
  }
}
