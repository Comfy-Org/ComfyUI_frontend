# ADR-AUTH-CREDENTIALS-workspace-auth-host-policies: Workspace auth host policies

Date: 2026-12-05

## Status

Accepted

## Context

Cloud auth derives workspace credentials from the Firebase identity, a web session, a Desktop host session, or a local-web OAuth session. ADR-AUTH-CREDENTIALS-cloud-credential-lifecycle-invariants states the general lifecycle invariants. The decisions below were recorded in code comments across `src/platform/auth`, `src/platform/account/auth` and the workspace auth stores. They moved here when the repository adopted a no-comments policy.

## Decision

### `WorkspaceAuthGate`

The gate waits for Firebase, loads authenticated remote config, then initializes the workspace token and store before it renders its slot, so no API call goes out on a Firebase token instead of a workspace token. It sits on the authenticated layout so it mounts fresh after login and unmounts on logout. The `index.html` splash covers the screen during this phase, so the gate shows no loader of its own. A tab signed in on the web session takes its workspace from the session.

### Workspace switching surfaces

An API-key session is bound to one server-resolved workspace, and a Desktop build without workspace switching keeps the host session's workspace. Neither shows workspace discovery or switching. A switch made in Desktop re-scopes the view's credential: the tab drops its old scope at once and adopts the new workspace only after the account's list confirms it.

### `workspaceAuthStore`

- Mint and refresh are delegated to the `@comfyorg/account-core` session client. Its scheduler runs the proactive chain, which also keeps cookie-authenticated media loads alive past the cookie expiry. The store keeps the host policies: telemetry, toasts, cookie rotation, the issued-token grace map and teardown.
- The unified JWT is held in memory only. A persisted JWT can outlive its server expiry, so a reload re-mints.
- One tab per (uid, workspace) refreshes proactively; the others adopt its credential, and an adopted rotation still notifies the session cookie and `onAuthTokenRefreshed`. Browsers without the needed APIs fall back to per-tab refresh.
- Only re-mints rotate the session cookie; the login mint and workspace switches establish it themselves.
- Expired token contexts are kept for a short grace window so a concurrent reactive-401 replay for the token just rotated still resolves, then evicted so the map cannot grow without bound.
- The transport mints only for the store's own target, because the session client caches per target and any other target would re-mint on every request.
- `unifiedUser` waits for the identity port's user to equal the app's current user and fails closed on a ceiling, so observer order against `authStore` does not matter.
- Workspace auth has no Firebase fallback. A team workspace the server refused is held as denied until a reload or a new selection, so requests never fall back to Personal. A workspace the login could not enter is not kept as the next login's target, so an unreachable workspace cannot lock the user out of Personal.
- The tab's workspace is read at boot before the snapshot subscriber can overwrite it with a boot-time personal mint.
- Permanent failures (revoked or invalid session, non-retryable refresh, exhausted retries with no token left) are reported to the error tracker at `error` level with a `stage` naming the rail and moment. RUM actions cannot raise alerts, which is why these went unnoticed. The death of the proactive refresh is reported because it is when the cookie rail dies, hours before the user notices. Each failure is reported once and logged once; the permanent-failure toast is guarded by a one-shot flag reset by the next successful mint.
- An `SSO_REQUIRED` refusal while `sso_enabled` is on opens the SSO screen; it is a prompt the user can complete, so it is not reported as a lost session, and the store does not reload, which would close that screen.

### Legacy workspace token rail

`ensureWorkspaceToken` coalesces callers onto one in-flight mint, backs off after failure and returns null so callers fail closed rather than downgrade to the personal identity. `NOT_AUTHENTICATED` while still signed in is a transient network failure and does not tear down a valid context. The persisted identity schema is picked from the generated schema, because a hand-written enum that lags the spec would reject a valid identity and clear the session.

### Reactive 401 re-mint (`remintRetry`)

A cloud `fetch` or axios request that gets a 401 re-mints once and retries exactly once, except an axios request that sets `__skipUnifiedRemint`, which surfaces its 401 untouched; a persistent 401 surfaces the retry's response (fetch) or the retry's error (axios), and a failed re-mint surfaces the original 401, with no loop. A one-shot stream body cannot be replayed and is not retried. The axios path clones the config so the new bearer never leaks into a caller's reference.

### Auth telemetry tags (`authRejection`)

Backend refusal codes and reasons are reported only when they are on fixed lists; anything else is `other`. Backend text can carry user, workspace or key identifiers and would make tag cardinality unbounded. The generated ingest types list these codes only in prose, so this module is their one list.

### Firebase persistence (`firebaseIdentity`)

The `[DEFAULT]` app name keeps the storage key that persisted sign-ins and the e2e seed use. Firebase reads a user from each listed persistence and migrates it into the first available one, so a session persisted in IndexedDB is restored and settles in localStorage.

### Local web sign-in (`localWeb`)

Only loopback hosts whose origin Cloud allows to read `/oauth/token` can sign in; `[::1]` is a registered redirect without a CORS origin, so it is excluded. Identity read from access-token claims is informational; Cloud verifies the signature on every request. Tokens persist in origin storage, the same persistence Firebase uses on that origin, so reloads and new tabs stay signed in.

### Partner-node tokens and run gate

Revoking with a sign-in credential ends every partner-node session of that login, including ones earlier page loads minted; a partner-node token revokes only its own session. The local run gate never gates on the transient logged-out state before Firebase resolves and a stored API key validates. `partnerRunGateBlocksAutoQueue` is synchronous and unthrottled because every auto-queue path consults it before submitting.

### Web session and SSO re-entry

With SSO on, a signed-in web session outranks a stored API key; the key stays the fallback. A tab on the web session does not adopt a unified credential from a token-rail fallback, which could carry a sibling tab's workspace. The SSO re-entry hint is a convenience, never proof of identity, and unreadable storage counts as a recent re-entry so a tab that cannot remember never loops. `presentSsoRequired` shows one screen; later refusals only add what they know, and a refusal naming no organization clears an earlier one.

### Desktop host bridge

`switchWorkspace` and `getPartnerNodeToken` are optional because older Comfy-Desktop builds (before #1671 and #1983) do not provide them.

## Consequences

Auth changes must keep failing closed instead of downgrading identity, keep one report per lost session, and keep host policy in the store while the session client owns mint and refresh. Removing the legacy rail (tracked separately) removes its section here.
