/**
 * How long the deployment listing request may take once sent. Ingest
 * answers it with several upstream calls in a row (deployments, builds,
 * then each Build's Releases).
 */
export const DEPLOYMENT_LISTING_TIMEOUT_MS = 30_000

/**
 * How long the editor's missing-model check waits for the boot listing
 * before it checks the library as on Comfy Cloud. The request timeout only
 * starts once the sign-in step before it has answered, and that step can
 * hang (the token exchange is a plain fetch), so this ceiling sits above
 * it: a listing that answers within the request timeout is still waited
 * for, and a hung sign-in never holds the check forever.
 */
export const DEPLOYMENT_LISTING_BACKSTOP_MS =
  DEPLOYMENT_LISTING_TIMEOUT_MS + 15_000

/**
 * The pauses before each retry of the page's boot listing when it fails
 * without a definite answer (a 5xx, a 408 or 429, a network error, a
 * request timeout): three attempts in all. The editor's boot waits no
 * longer than `DEPLOYMENT_LISTING_BACKSTOP_MS` for them.
 */
export const DEPLOYMENT_LISTING_RETRY_DELAYS_MS: readonly number[] = [
  1_000, 2_000,
]

/** How long the boot waits for the listing when this browser has no deployment hint or link. */
export const DEPLOYMENT_LISTING_NO_HINT_WAIT_MS = 5_000

/** How long Comfy Cloud's Extensions button waits for the listing before it opens the custom-node survey. */
export const DEPLOYMENT_LISTING_EXTENSIONS_WAIT_MS = 5_000

/** How long opening a workflow with missing nodes waits for the listing before it stops offering the custom deployment dialog. */
export const DEPLOYMENT_LISTING_MISSING_NODES_WAIT_MS = 5_000

/** How long ingest answers a caller's listing from its cache (deploymentListFresh). */
export const DEPLOYMENT_LISTING_CACHE_MS = 30_000

/** Minimum gap between focus-triggered listing retries. */
export const DEPLOYMENT_LISTING_FOCUS_RETRY_MS = 60_000

/** How long a Start request may take once sent. */
export const DEPLOYMENT_START_TIMEOUT_MS = 30_000

/** How often the open menu refreshes the listing while a deployment starts. */
export const DEPLOYMENT_START_POLL_MS = 5_000

export const DEPLOYMENT_VERSION_WATCH_MS = 30_000

export const DEPLOYMENT_VERSION_FOCUS_GAP_MS = 10_000

/** How long the compatibility check may take once sent: Cloud lists deployments and then release labels one after the other, each with its own 10 s limit, so this covers both plus a margin. */
export const DEPLOYMENT_COMPATIBILITY_TIMEOUT_MS = 25_000
