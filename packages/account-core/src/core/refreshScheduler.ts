import type {
  AccountCredential,
  AccountUser,
  MintHandle,
  RefreshSchedulerOptions,
  SessionFailure,
} from './sessionContracts'
import { isPermanentSessionError } from './sessionContracts'

export const DEFAULT_BUFFER_MS = 5 * 60 * 1000

interface RefreshGuards {
  readonly epoch: number
  readonly invalidation: number
}

export interface RefreshHost {
  now: () => number
  getCurrentUser: () => AccountUser | null
  getCredential: () => AccountCredential | undefined
  captureGuards: () => RefreshGuards
  guardsHold: (
    guards: RefreshGuards,
    user: AccountUser,
    mintId: number,
  ) => boolean
  mint: (user: AccountUser) => MintHandle
  commitRefreshed: (
    session: AccountCredential,
    mintId: number,
  ) => SessionFailure | undefined
  commitPermanentFailure: (failure: SessionFailure) => void
  commitExpired: (expiring: AccountCredential) => SessionFailure | undefined
  parseAdopted: (message: unknown) => AccountCredential | undefined
  commitAdopted: (session: AccountCredential) => void
}

export interface RefreshScheduler {
  armAfterCommit: (session: AccountCredential, now: number) => void
  stop: () => void
}

function disposeQuietly(
  dispose: (() => void) | undefined,
  label: string,
): void {
  try {
    dispose?.()
  } catch (error) {
    console.warn(`Cross-tab refresh ${label} teardown failed:`, error)
  }
}

export function createRefreshScheduler(
  options: RefreshSchedulerOptions,
  host: RefreshHost,
): RefreshScheduler {
  const bufferMs = options.bufferMs ?? DEFAULT_BUFFER_MS
  const retryBaseMs = options.retryBaseMs ?? 5000
  const maxRetries = options.maxRetries ?? 3
  const reportOutcome = options.onScheduledOutcome
  const crossTab = options.crossTab
  const followerJitterMs = crossTab?.followerJitterMs ?? 15_000

  let scheduledTimer: ReturnType<typeof setTimeout> | undefined
  let expiryTimer: ReturnType<typeof setTimeout> | undefined
  let scheduledRetryCount = 0
  let isRefreshLeader = crossTab === undefined
  let coordinationKey: string | undefined
  let coordinationGeneration = 0
  let armingScheduledRefresh = false
  let releaseLeadership: (() => void) | undefined
  let stopCredentialFeed: (() => void) | undefined

  function stopScheduledRefresh(): void {
    if (scheduledTimer !== undefined) {
      clearTimeout(scheduledTimer)
      scheduledTimer = undefined
    }
  }

  function clearExpiry(): void {
    if (expiryTimer !== undefined) {
      clearTimeout(expiryTimer)
      expiryTimer = undefined
    }
  }

  function teardownCoordination(): void {
    coordinationGeneration += 1
    disposeQuietly(releaseLeadership, 'leadership release')
    releaseLeadership = undefined
    disposeQuietly(stopCredentialFeed, 'credential feed')
    stopCredentialFeed = undefined
    coordinationKey = undefined
    isRefreshLeader = crossTab === undefined
  }

  function ensureCoordination(): void {
    const credential = host.getCredential()
    if (crossTab === undefined || credential === undefined) return
    const key = `comfy-account-refresh:${credential.uid}:${credential.workspace.id}`
    if (key === coordinationKey) return
    teardownCoordination()
    coordinationKey = key
    const generationAtRequest = coordinationGeneration
    try {
      stopCredentialFeed = crossTab.port.onCredential(
        key,
        adoptPublishedCredential,
      )
      releaseLeadership = crossTab.port.requestLeadership(key, () => {
        if (generationAtRequest !== coordinationGeneration) return
        isRefreshLeader = true
        const live = host.getCredential()
        if (live !== undefined && !armingScheduledRefresh) {
          armScheduledRefresh(live.expiresAt, host.now())
        }
      })
    } catch (error) {
      console.warn('Cross-tab refresh coordination setup failed:', error)
      teardownCoordination()
      isRefreshLeader = true
    }
  }

  function publishToSiblings(session: AccountCredential): void {
    if (coordinationKey === undefined) return
    try {
      crossTab?.port.publishCredential(coordinationKey, session)
    } catch (error) {
      console.warn('Cross-tab refresh credential publish failed:', error)
    }
  }

  function adoptPublishedCredential(message: unknown): void {
    const next = host.parseAdopted(message)
    if (next === undefined) return
    if (host.getCurrentUser()?.uid !== next.uid) return
    const credential = host.getCredential()
    if (credential === undefined) return
    if (next.workspace.id !== credential.workspace.id) return
    if (next.expiresAt <= credential.expiresAt) return
    clearExpiry()
    host.commitAdopted(next)
    armScheduledRefresh(next.expiresAt, host.now())
    crossTab?.onCredentialAdopted?.(next)
  }

  function armScheduledRefresh(expiresAt: number, now: number): void {
    stopScheduledRefresh()
    scheduledRetryCount = 0
    armingScheduledRefresh = true
    try {
      ensureCoordination()
    } finally {
      armingScheduledRefresh = false
    }
    const jitter = isRefreshLeader ? 0 : Math.random() * followerJitterMs
    scheduledTimer = setTimeout(
      () => {
        scheduledTimer = undefined
        void runScheduledRefresh()
      },
      Math.max(retryBaseMs, expiresAt - bufferMs - now) + jitter,
    )
  }

  function armClearAtExpiry(expiring: AccountCredential): void {
    const now = host.now()
    clearExpiry()
    expiryTimer = setTimeout(
      () => {
        expiryTimer = undefined
        const committed = host.commitExpired(expiring)
        if (!committed) return
        stopScheduledRefresh()
        reportOutcome?.({ outcome: 'expired', failure: committed })
      },
      Math.max(0, expiring.expiresAt - now),
    )
  }

  async function runScheduledRefresh(): Promise<void> {
    const user = host.getCurrentUser()
    if (!user) return
    const guards = host.captureGuards()
    const { mintId, response } = host.mint(user)
    let result
    try {
      result = await response
    } catch {
      result = { status: 'error', code: 'TOKEN_EXCHANGE_FAILED' } as const
    }
    if (!host.guardsHold(guards, user, mintId)) return
    if (result.status === 'ok') {
      const rejected = host.commitRefreshed(result.session, mintId)
      if (rejected) {
        reportOutcome?.({ outcome: 'permanent_failure', failure: rejected })
        return
      }
      clearExpiry()
      armScheduledRefresh(result.session.expiresAt, host.now())
      publishToSiblings(result.session)
      reportOutcome?.({ outcome: 'succeeded' })
      return
    }
    if (isPermanentSessionError(result.code)) {
      host.commitPermanentFailure(result)
      reportOutcome?.({ outcome: 'permanent_failure', failure: result })
      return
    }
    if (scheduledRetryCount >= maxRetries) {
      const live = host.getCredential()
      if (live !== undefined) armClearAtExpiry(live)
      teardownCoordination()
      ensureCoordination()
      reportOutcome?.({ outcome: 'retries_exhausted' })
      return
    }
    const delay = retryBaseMs * 2 ** scheduledRetryCount
    scheduledRetryCount += 1
    stopScheduledRefresh()
    scheduledTimer = setTimeout(() => {
      scheduledTimer = undefined
      void runScheduledRefresh()
    }, delay)
    reportOutcome?.({ outcome: 'retry_scheduled' })
  }

  return {
    armAfterCommit(session, now) {
      clearExpiry()
      armScheduledRefresh(session.expiresAt, now)
      publishToSiblings(session)
    },
    stop() {
      stopScheduledRefresh()
      clearExpiry()
      teardownCoordination()
    },
  }
}
