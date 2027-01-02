const MAX_BACKOFF_EXPONENT = 5

/** Counter-based breaker that thins `/jobs` polling while auth keeps failing. */
export interface JobsAuthBackoff {
  /** Whether this fetch skips the network; advances the skip counter. */
  shouldSkip: () => boolean
  /** Records a 401/403; returns true only for the failure that opens an episode. */
  recordAuthFailure: () => boolean
  /** Ends the episode. */
  reset: () => void
}

export function createJobsAuthBackoff(): JobsAuthBackoff {
  let failureStreak = 0
  let callsSinceProbe = 0

  const suppressionWindow = () =>
    1 << Math.min(failureStreak, MAX_BACKOFF_EXPONENT)

  const reset = () => {
    failureStreak = 0
    callsSinceProbe = 0
  }

  return {
    shouldSkip() {
      if (failureStreak === 0) return false
      if (callsSinceProbe < suppressionWindow()) {
        callsSinceProbe++
        return true
      }
      callsSinceProbe = 0
      return false
    },
    recordAuthFailure() {
      const startsEpisode = failureStreak === 0
      failureStreak++
      return startsEpisode
    },
    reset,
  }
}

/** The breaker shared by every `/jobs` list fetch. */
export const jobsAuthBackoff = createJobsAuthBackoff()

/** Lets the next `/jobs` fetch reach the server; call when its credentials change. */
export function clearJobsAuthBackoff(): void {
  jobsAuthBackoff.reset()
}

/** A `throwOnError` fetch the breaker skipped: its failure was already reported. */
export class JobsAuthSuppressedError extends Error {
  constructor() {
    super('Jobs fetch suppressed by auth backoff')
  }
}
