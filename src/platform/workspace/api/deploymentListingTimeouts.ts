export const DEPLOYMENT_LISTING_TIMEOUT_MS = 30_000

export const DEPLOYMENT_LISTING_BACKSTOP_MS =
  DEPLOYMENT_LISTING_TIMEOUT_MS + 15_000

export const DEPLOYMENT_LISTING_RETRY_DELAYS_MS: readonly number[] = [
  1_000, 2_000,
]

export const DEPLOYMENT_LISTING_NO_HINT_WAIT_MS = 5_000

export const DEPLOYMENT_LISTING_EXTENSIONS_WAIT_MS = 5_000

export const DEPLOYMENT_LISTING_MISSING_NODES_WAIT_MS = 5_000

export const DEPLOYMENT_LISTING_CACHE_MS = 30_000

export const DEPLOYMENT_LISTING_FOCUS_RETRY_MS = 60_000

export const DEPLOYMENT_START_TIMEOUT_MS = 30_000

export const DEPLOYMENT_START_POLL_MS = 5_000

export const DEPLOYMENT_VERSION_WATCH_MS = 30_000

export const DEPLOYMENT_VERSION_FOCUS_GAP_MS = 10_000

/** How long the compatibility check may take once sent: Cloud lists deployments and then release labels one after the other, each with its own 10 s limit, so this covers both plus a margin. */
export const DEPLOYMENT_COMPATIBILITY_TIMEOUT_MS = 25_000
