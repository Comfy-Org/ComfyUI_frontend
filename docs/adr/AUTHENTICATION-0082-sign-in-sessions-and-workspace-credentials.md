# ADR-AUTHENTICATION-0082: Sign-In, Sessions and Workspace Credentials

Date: 2026-12-05

## Status

Accepted

## Context

Cloud auth derives workspace credentials from the Firebase identity, a web
session, a Desktop host session, or a local-web OAuth session. Several layers
own parts of a signed-in session: the cloud app's auth composables and stores
(`src/platform/auth`, `src/platform/account/auth`, the workspace auth stores),
the `@comfyorg/account-core` session client and sign-in helpers, the sign-up
pieces of `@comfyorg/account-ui`, and the Cloud onboarding routes
(`src/platform/cloud`). Their ordering and precedence rules come from Firebase,
the Desktop host, the cloud backend and the shared `__Host-comfy_session`
cookie.

This record builds on ADR-AUTH-CREDENTIALS-0011 (lifecycle invariants; its
invariant 5, the reactive 401 re-mint, is realized by the re-mint rules below),
ADR-AUTH-IDENTITY-0028 and ADR-AUTH-IDENTITY-0033 (identity ownership and the
Firebase entry), ADR-AUTH-SESSION-0037 (the shared web session and its client
rules), and ADR-AUTH-LOCAL-0043 (local sign-in). billing-web's own sign-in and
mint ownership are in ADR-BILLING-WEB-0084.

Its decisions were recovered from code comments in the comment purge.

## Decision

### Workspace auth gate and switching surfaces

- `WorkspaceAuthGate` waits for Firebase, loads authenticated remote config,
  then initializes the workspace token and store before it renders its slot, so
  no API call goes out on a Firebase token instead of a workspace token. It
  sits on the authenticated layout so it mounts fresh after login and unmounts
  on logout. The `index.html` splash covers the screen during this phase, so
  the gate shows no loader of its own. A tab signed in on the web session takes
  its workspace from the session.
- An API-key session is bound to one server-resolved workspace, and a Desktop
  build without workspace switching keeps the host session's workspace. Neither
  shows workspace discovery or switching.
- A switch made in Desktop re-scopes the view's credential: the tab drops its
  old scope at once and adopts the new workspace only after the account's list
  confirms it.
- The tab's workspace is read at boot, before the snapshot subscriber can
  overwrite it with a boot-time personal mint. This per-tab boot workspace
  narrows the browser-wide `Comfy.Workspace.LastWorkspaceId` fallback described
  in ADR-AUTH-WORKSPACE-0036.

### `workspaceAuthStore` host policy

- Mint and refresh are delegated to the `@comfyorg/account-core` session
  client. Its scheduler runs the proactive chain, which also keeps
  cookie-authenticated media loads alive past the cookie expiry. The store
  keeps the host policies: telemetry, toasts, rotation of the legacy media
  session cookie, the issued-token grace map and teardown.
- The unified JWT is held in memory only. A persisted JWT can outlive its
  server expiry, so a reload re-mints.
- Only re-mints rotate the legacy media session cookie; the login mint and
  workspace switches establish it themselves. An adopted cross-tab rotation
  still notifies the session cookie and `onAuthTokenRefreshed`. (This cookie is
  not `__Host-comfy_session`, which ADR-AUTH-SESSION-0037 never rotates.)
- Expired token contexts are kept for a short grace window so a concurrent
  reactive-401 replay for the token just rotated still resolves, then evicted
  so the map cannot grow without bound.
- The transport mints only for the store's own target, because the session
  client caches per target and any other target would re-mint on every request.
- `unifiedUser` waits for the identity port's user to equal the app's current
  user and fails closed on a ceiling, so observer order against `authStore`
  does not matter.
- Workspace auth has no Firebase fallback. A team workspace the server refused
  is held as denied until a reload or a new selection, so requests never fall
  back to Personal. A workspace the login could not enter is not kept as the
  next login's target, so an unreachable workspace cannot lock the user out of
  Personal.
- Permanent failures (revoked or invalid session, non-retryable refresh,
  exhausted retries with no token left) are reported to the error tracker at
  `error` level with a `stage` naming the rail and moment, because RUM actions
  cannot raise alerts. The death of the proactive refresh is reported because
  that is when the cookie rail dies, hours before the user notices. Each
  failure is reported once and logged once; the permanent-failure toast is
  guarded by a one-shot flag reset by the next successful mint.

### Legacy workspace token rail

`ensureWorkspaceToken` coalesces callers onto one in-flight mint, backs off
after failure and returns null, so callers fail closed rather than downgrade to
the personal identity. `NOT_AUTHENTICATED` while still signed in is a transient
network failure and does not tear down a valid context. The persisted identity
schema is picked from the generated schema, because a hand-written enum that
lags the spec would reject a valid identity and clear the session. The package
session client and `legacyWorkspaceTokenRail.ts` share an error taxonomy and
must change together until the cloud app migrates; removing the legacy rail
removes this subsection.

### App auth composables and stores

- `useCurrentUser.isApiKeyLogin`: a signed-in identity takes precedence on
  every auth rail, so a stored API key behind one is not an API-key session.
- `apiKeyAuthStore`: the stored key and its validated user are one session
  value; replacing the key ends the previous user's session at once rather
  than exposing it while the new key validates.
- `authStore.resetAccountState`: a direct account switch or sign-out
  re-handshakes the realtime socket on Cloud so the tab stops receiving the old
  account's events. The first connect belongs to `api.init()`, so only a change
  after an identity was recorded triggers it.
- Off Cloud, the store loads a Desktop host account's workspaces itself,
  dropping any store loaded for a Firebase or API-key account, because Desktop
  now owns the credential.
- `preferDesktopHost`: while Desktop shares its session every credential comes
  from Desktop. Desktop credentials are always requested for an explicit
  workspace (the tab's active one, else Desktop's); Desktop releases nothing on
  a mismatch. New credential paths must go through `preferDesktopHost`.
- `awaitUnifiedMint`: the wait can outlast an account switch; a `true` result
  means the identity changed and the caller must not read the new identity's
  tokens.
- Customer provisioning is pinned to the completed credential, so a concurrent
  switch cannot provision or roll back another account, and is gated on a
  mintable ID token.
- `useAuthActions` error copy: `localizedAuthErrorCopy` reads the app's own
  `auth.errors` table through vue-i18n at resolution time, so a code added to
  `main.json` renders without the account package knowing it. The backend wraps
  some rejections in a generic code, so a token matched in the message wins
  over the `auth.errors.${code}` fallback. A non-`auth/` `FirebaseError`
  (`app/`, `installations/`) still gets localized copy, never raw SDK text.
- The Desktop host bridge's `switchWorkspace` and `getPartnerNodeToken` are
  optional, because older Comfy-Desktop builds (before #1671 and #1983) do not
  provide them.

### Reactive 401 re-mint

- A cloud `fetch` or axios request that gets a 401 re-mints once and retries
  exactly once (`remintRetry`). An axios request that sets
  `__skipUnifiedRemint` surfaces its 401 untouched. A persistent 401 surfaces
  the retry's response (fetch) or the retry's error (axios); a failed re-mint
  surfaces the original 401. There is no loop.
- `__unifiedRetried` latches the single retry, so a replayed request cannot
  trigger a second re-mint. A new retry layer must honour it.
- A one-shot stream body cannot be replayed and is not retried.
- The axios path clones the config so the new bearer never leaks into a
  caller's reference.
- The `account-core` billing transport shares this rule with two deliberate
  differences recorded in ADR-BILLING-0083; the shared part changes together.

### Session client (`@comfyorg/account-core`)

#### Freshness and commit

- The exchange contract, response schema and error taxonomy match the cloud
  app's `requestToken`. Only freshness differs: the client is valid-on-read
  (`ensureFresh` never resolves with less than `freshMarginMs` left) rather
  than timer-driven, because background tabs throttle timers and package
  callers can await. A host that needs proactive refresh, including any host
  that reads tokens synchronously, opts into the refresh scheduler.
- Concurrent callers share one mint; a later caller's signal releases only that
  caller.
- An explicit-user call before the identity port first fires (the popup path)
  commits the credential but keeps the snapshot signed-out until the port
  delivers that user.
- The exchange echoes the requested workspace (a non-member gets 404), so a
  mismatched workspace is a backend regression and fails closed.
- The state module is the only commit boundary, and effects run in a fixed
  order: persist, then arm the scheduler, then publish, so a host reacting to a
  snapshot never reads state a later step would change.
- `mintSequence` is target-agnostic: only the newest mint may commit, so a slow
  mint for the previous workspace can never revert a switch.
- `identityEpoch` distinguishes "listener has not settled yet" (the popup path,
  the one mint allowed across an identity event) from "an identity event
  happened while I was in flight", which invalidates. Sign-out or a different
  user makes a running mint unjoinable, including for a same-uid re-auth.
- A caller-initiated permanent failure retires the scheduler and target so an
  old timer cannot resurrect the session.
- Contract modules (`sessionContracts.ts`, and `billingContracts.ts` in
  ADR-BILLING-0083) are dependency-neutral, so no module reads a top-level
  binding before it initializes.

#### Credential cache

- Each client sees only its own storage; signing out in one tab leaves another
  tab's session live until the server revokes it and the next re-mint returns 401.
- The live credential is authoritative and storage is recovery state.
  Candidates are checked in order (memory, then storage) for the exact uid and
  target, and the first fresh one wins. Expiry must not decide, because a
  rejected token can outlive its shorter-lived replacement. A target-less read
  never adopts a team session.

#### Refresh scheduler

- The scheduler is optional and holds no session state; it reads and commits
  through the client, which stays the single owner of `credential` and
  `failure`.
- It mirrors the cloud store's semantics: arm at expiry minus buffer, retry
  transient failures with doubling backoff, commit permanent failures, and
  after exhausted retries serve the credential until expiry and then fail
  closed. The fail-close uses its own timer, so re-arming a refresh never
  cancels it.
- Refresh reuses the target that produced the live credential so it coalesces
  with any reactive re-mint.

#### Cross-tab refresh

- One tab per (uid, workspace) refreshes proactively; the others adopt its
  credential. Browsers without Web Locks and `BroadcastChannel` fall back to
  per-tab refresh: the port resolves to undefined unless both APIs exist and a
  probe `BroadcastChannel` constructs, so it is fully usable or absent.
- The lease is keyed by the server-resolved workspace, not the requested
  target, because a personal `{}` mint resolves to a workspace the target
  string cannot name.
- A leadership grant is honoured only for the coordination generation that
  requested it; an abandoned request can win the lock race with a
  byte-identical key after a same-user round trip. A grant that lands after the
  tab abandoned the request returns immediately, releasing the lock to the next
  tab. The lock is held until released; the browser releases it when the tab
  dies, which promotes the next tab.
- Promotion re-arms the schedule unconditionally; a latch skips the redundant
  re-arm when the grant fires synchronously.
- Every committed mint is published once a coordination key exists
  (leadership gates adoption, not publication), so reactive re-mints reach
  siblings. Adoption never republishes, and the monotonic-expiry check prevents
  loops. Any tab, including the leader, adopts a strictly newer credential for
  the same uid and workspace.
- Followers wait past the leader's refresh point by a bounded random jitter,
  never less than one retry interval, so a token already inside the buffer
  cannot re-mint in a loop.
- A leader whose chain died releases the lease and re-queues as a follower.
- Cross-tab setup and publication failures never propagate past a committed
  credential; the tab falls back to leading itself.
- Subscribe and publish share one channel per key, because a channel never
  delivers to itself, so a tab does not hear its own broadcasts.
- Trust boundary: the JWT travels on a same-origin channel any page script can
  derive and forge. Same-origin script already holds the token and storage, so
  this widens what it can do to sibling tabs, not what it can reach. Hosts that
  load third-party scripts should not enable cross-tab refresh.

### SSO and web-session precedence

- With SSO on, a signed-in web session outranks a stored API key; the key stays
  the fallback.
- A tab on the web session does not adopt a unified credential from a
  token-rail fallback, which could carry a sibling tab's workspace.
- An `SSO_REQUIRED` refusal while `sso_enabled` is on opens the SSO screen. It
  is a prompt the user can complete, so it is not reported as a lost session,
  and the store does not reload, which would close that screen.
- `presentSsoRequired` shows one screen; later refusals only add what they
  know, and a refusal naming no organization clears an earlier one.
- The SSO re-entry hint is a convenience, never proof of identity. Unreadable
  storage counts as a recent re-entry, so a tab that cannot remember never
  loops.
- Firebase accepts accounts an SSO organization holds, but ingest refuses their
  session; on the Cloud sign-in pages such accounts are signed out and sent to
  SSO.
- SSO `returnTo` values on `/api` routes are sent to `/`, because ingest API
  routes refuse a cross-site navigation.
- SSO flow ids use `getRandomValues`, because `randomUUID` is unavailable
  outside a secure context.

### Local web sign-in and partner-node tokens

- Only loopback hosts whose origin Cloud allows to read `/oauth/token` can sign
  in (`localWeb`); `[::1]` is a registered redirect without a CORS origin, so
  it is excluded.
- Identity read from access-token claims is informational; Cloud verifies the
  signature on every request.
- Local-web tokens persist in origin storage, the same persistence Firebase
  uses on that origin, so reloads and new tabs stay signed in.
- The Cloud OAuth server rotates refresh tokens on every success and revokes
  the family when an old one is replayed, so callers keep only the returned
  refresh token (`oauthPkce`).
- Revoking with a sign-in credential ends every partner-node session of that
  login, including ones earlier page loads minted; a partner-node token
  revokes only its own session.
- The local run gate never gates on the transient logged-out state before
  Firebase resolves and a stored API key validates.
  `partnerRunGateBlocksAutoQueue` is synchronous and unthrottled because every
  auto-queue path consults it before submitting.

### Sign-in helpers (`@comfyorg/account-core`)

- **Error classification.** Errors are typed structurally, not via
  `instanceof FirebaseError`, so the module needs no Firebase dependency. A
  blocked sign-up is detected from `error.message` containing
  `signup_blocked`, because Firebase `beforeUserCreated` rejections collapse
  the code to `auth/internal-error`. `signup_blocked` is a cross-repository
  contract token; changing it requires a coordinated change in the backend
  blocking function.
- **Account creation.** Email sign-up deletes the just-created Firebase user if
  customer provisioning (where Turnstile is validated) fails, with one retried
  delete; otherwise every retry fails "email already in use". A cleanup
  failure never masks the original error. Social sign-in always runs
  find-or-create on the customer, because a social user's first touch may be
  this host, and never rolls back, because the signed-in user may be a
  long-standing account.
- **Redirects.** `safeInternalPath` rejects any C0 control character outright
  and re-parses against the origin, because the WHATWG URL parser strips tab,
  LF and CR before parsing, so `/<TAB>//evil.com` passes a `startsWith('//')`
  check yet resolves cross-origin.
- **Webviews.** Embedded app browsers block Google's popup sign-in, so every
  host shows the same notice.
- **Telemetry.** Auth event names match the cloud app's `TelemetryEvents`
  verbatim so an outcome is one queryable event across hosts; the package never
  calls a telemetry API.
- **Auth telemetry tags (`authRejection`).** Backend refusal codes and reasons
  are reported only when they are on fixed lists; anything else is `other`.
  Backend text can carry user, workspace or key identifiers and would make tag
  cardinality unbounded. The generated ingest types list these codes only in
  prose, so this module is their one list.

### Sign-up gating: Turnstile and region gate

- **Mode.** An unknown Turnstile mode resolves to `off`, mirroring the server,
  so a bad value never leaves a widget rendered but unenforced.
- **Sitekey (`getTurnstileSiteKey`).** The choice is made by
  `__DISTRIBUTION__`, not hostname: a cloud build uses the remote
  (`turnstile_sitekey`) or baked per-environment cloud key even on localhost.
  Public per-environment keys are baked into cloud builds so the widget renders
  during a remote-config gap; remote config still overrides them, so keys
  rotate without a rebuild. Non-cloud builds never get a cloud key and
  tree-shake the per-environment keys, because the server exempts loopback
  signup (the loopback-IP check in CreateCustomer): their production builds get
  an empty key and never render the widget; their development builds get
  Cloudflare's always-pass test key, so the widget renders there in `shadow`
  or `enforce` mode. `useTurnstile` binds the shared rules to the app's flag
  and sitekey.
- **Single-use tokens.** After a failed submit the token is cleared and a fresh
  challenge requested. In the cloud app the parent calls
  `SignUpForm.resetTurnstile` only after a failed signup, because the form
  cannot observe the submit outcome. Driving the reset from the result, rather
  than a store-wide loading flag, keeps an unrelated auth action from wiping a
  freshly solved token and avoids resetting a widget about to unmount on
  success. A new signup path must reset Turnstile only on failure.
- **Expiry.** A solved token can expire silently (about 300 s, for example in a
  backgrounded tab), so expiry requests a new challenge and re-arms the
  timeout.
- **Unavailable.** The widget reports `unavailable` when the script fails to
  load, the challenge errors, or nothing resolves within 9 s, so a broken or
  blocked widget never permanently blocks sign-up.
- **Submit gate.** The gate waits for a token in shadow mode as well as enforce
  mode, so shadow mode's token cannot race the challenge.
- **Region gate.** The gate always leaves `pending` and must not be raced
  against a timeout, which would decide `allowed` while a real `blocked`
  answer is in flight. Probe requests have an independent deadline because an
  abort signal alone does not settle a request the browser never resolves; the
  body read runs inside the deadline.

### Cloud sign-in routes and OAuth consent

- All OAuth calls are same-origin relative URLs. The session cookie is set on
  the frontend origin through the dev proxy or production ingress, and a
  cross-origin call would not carry it, so the consent challenge would
  redirect to login and fail as an apparent CORS error.
- The post-consent redirect is bound to the challenge's registered
  `redirect_uri`: scheme, authority and path must match, because the server
  only appends `code` and `state`. This stops an arbitrary custom scheme from
  routing the code to another app. Schemes that execute in the origin
  (`javascript:` and similar) are never navigable. No per-client scheme list
  lives in the frontend. The parsed URL is navigated, not the raw string.
- `oauth_request_id` is captured in the global router guard. Absence does not
  clear it, because the social-login return trip arrives without it; a present
  but malformed value clears it.
- An already-signed-in user bounced to login mid-OAuth goes straight to consent
  after minting the session cookie, a credential separate from the Firebase
  login. If minting fails, the user still lands on consent so it can report the
  failure. After SSO, a pending OAuth consent outranks `previousFullPath`.
- The onboarding-status check treats 401/403/5xx as completed and only 404 as
  not completed; the auth layer handles re-authentication.
- A bfcache restore after returning from the identity provider resets the
  in-flight SSO state.
- The legacy `/login` URL redirects to `cloud-login`, preserving query and
  hash, because unregistered it left the SPA on the splash screen.

### Desktop login code redemption

- The code is matched loosely (`dlc_` plus a bounded base64url body); the
  backend is the authority on its exact length.
- The user must approve each code for the current account, which defeats
  device-code phishing through a leaked link. If the account changes while the
  dialog is open, the approval is void and the user is asked again.
- 400/403/404/409/410 drop the code; 401 is transient. One delayed retry per
  code ensures a success or failure toast without looping.
- The preserved-query tracker strips the code from the URL, so the
  session-storage stash is its only copy. A newer stashed code is never cleared
  by an older code settling.
- Routes that hard-reload (`UserCheckView`) defer the prompt, which would be
  destroyed mid-dialog.

## Consequences

- Auth changes must keep failing closed instead of downgrading identity, keep
  one report per lost session, and keep host policy in the store while the
  session client owns mint and refresh.
- Account switches and Desktop-hosted sessions never leak a previous identity's
  credentials, events or workspace.
- Disabling the scheduler gives valid-on-read behaviour only.
- Hosts must not add a redirect sign-in path.
- Changes to the Cloud OAuth and desktop login flows must keep the consent
  redirect bound to the registered URI, keep same-origin OAuth calls, and keep
  per-code, per-account approval.
