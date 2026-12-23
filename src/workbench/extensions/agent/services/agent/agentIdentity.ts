import { readonly, ref } from 'vue'
import type { Ref } from 'vue'

const RETRY_BASE_MS = 1_000
const RETRY_MAX_MS = 30_000
const MAX_ATTEMPTS_BEFORE_REJECTING = 8
const MAX_REPORTED_FAILURES = MAX_ATTEMPTS_BEFORE_REJECTING

export interface AgentIdentityDeps {
  getIdentity(): Promise<{ userId: string }>
  onSocketOpen(listener: () => void): () => void
  isRetryable(error: unknown): boolean
  onFailure(error: unknown): void
}

export type AgentIdentityState =
  | { status: 'pending' }
  | { status: 'resolved'; userId: string }
  | { status: 'rejected' }

export interface ResolvedAgentIdentity {
  reset(): void
  state: Readonly<Ref<AgentIdentityState>>
  stop(): void
}

export function resolveAgentIdentity(
  deps: AgentIdentityDeps,
): ResolvedAgentIdentity {
  const state = ref<AgentIdentityState>({ status: 'pending' })
  let inFlight = false
  let stopped = false
  let failuresSinceSocketOpen = 0
  let reported = 0
  let suppressed = false
  let failuresSinceReset = 0
  let retryTimer: ReturnType<typeof setTimeout> | null = null
  let generation = 0
  let exhausted = false

  function cancelRetry(): void {
    if (retryTimer === null) return
    clearTimeout(retryTimer)
    retryTimer = null
  }

  function retryDelay(): number {
    return Math.min(
      RETRY_BASE_MS * 2 ** (failuresSinceSocketOpen - 1),
      RETRY_MAX_MS,
    )
  }

  function scheduleRetry(): void {
    if (stopped) return
    retryTimer = setTimeout(() => {
      retryTimer = null
      void attempt()
    }, retryDelay())
  }

  function settleFailure(error: unknown): void {
    failuresSinceSocketOpen += 1
    failuresSinceReset += 1
    if (!deps.isRetryable(error)) {
      deps.onFailure(error)
      state.value = { status: 'rejected' }
      return
    }
    if (reported < MAX_REPORTED_FAILURES) {
      reported += 1
      deps.onFailure(error)
    } else if (!suppressed) {
      suppressed = true
      deps.onFailure(
        new Error(
          `Agent identity lookup still failing after ${failuresSinceReset} attempts; further failure reports suppressed`,
          { cause: error },
        ),
      )
    }
    if (failuresSinceSocketOpen >= MAX_ATTEMPTS_BEFORE_REJECTING) {
      exhausted = true
      state.value = { status: 'rejected' }
      return
    }
    scheduleRetry()
  }

  async function attempt(): Promise<void> {
    if (stopped || inFlight || state.value.status !== 'pending') return
    cancelRetry()
    inFlight = true
    const started = generation
    try {
      const identity = await deps.getIdentity()
      if (started === generation)
        state.value = { status: 'resolved', userId: identity.userId }
    } catch (error) {
      if (started === generation) settleFailure(error)
    } finally {
      if (started === generation) inFlight = false
    }
  }

  function retryNow(): void {
    if (exhausted) {
      exhausted = false
      failuresSinceSocketOpen = 0
      state.value = { status: 'pending' }
    } else if (retryTimer === null) return
    void attempt()
  }

  const stopListening = deps.onSocketOpen(retryNow)
  void attempt()

  return {
    state: readonly(state),
    reset() {
      generation += 1
      state.value = { status: 'pending' }
      failuresSinceSocketOpen = 0
      failuresSinceReset = 0
      reported = 0
      suppressed = false
      exhausted = false
      inFlight = false
      cancelRetry()
      void attempt()
    },
    stop() {
      stopped = true
      generation += 1
      stopListening()
      cancelRetry()
    },
  }
}
