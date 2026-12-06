# Authentication notes

Constraints that code in the `authentication` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Workspace credentials (`workspaceAuthStore`)

- API-key sessions are bound to one server-resolved workspace, and a Desktop build without workspace switching keeps the host session's workspace; neither shows workspace discovery or switching.
- A workspace switch made in Desktop re-scopes the view's credential: the tab drops its old scope at once and adopts the new workspace only after the account's list confirms it.
- The tab's workspace is read at boot, before the snapshot subscriber can overwrite it with a boot-time personal mint; this per-tab boot workspace narrows the browser-wide `Comfy.Workspace.LastWorkspaceId` fallback of ADR-AUTH-WORKSPACE-0036.
- Mint and refresh belong to the `@comfyorg/account-core` session client; the store keeps host policy only (telemetry, toasts, legacy media session cookie rotation, the issued-token grace map, teardown). The scheduler's proactive chain also keeps cookie-authenticated media loads alive past cookie expiry.
- The unified JWT is held in memory only, because a persisted JWT can outlive its server expiry; a reload re-mints.
- Only re-mints rotate the legacy media session cookie; the login mint and workspace switches establish it themselves. An adopted cross-tab rotation still notifies the cookie and `onAuthTokenRefreshed`. This cookie is not `__Host-comfy_session`, which is never rotated. (see ADR-AUTHENTICATION-0079)
- Expired token contexts stay in a short grace window so a concurrent reactive-401 replay for the just-rotated token still resolves, then are evicted so the map stays bounded.
- The transport mints only for the store's own target, because the session client caches per target and any other target would re-mint on every request.
- `unifiedUser` waits for the identity port's user to equal the app's current user and fails closed on a ceiling, so observer order against `authStore` does not matter.
- Workspace auth has no Firebase fallback. A team workspace the server refused stays denied until a reload or a new selection, so requests never fall back to Personal; a workspace the login could not enter is not kept as the next login's target, so it cannot lock the user out of Personal.
- Permanent failures (revoked or invalid session, non-retryable refresh, exhausted retries with no token) are reported at `error` level with a `stage` naming the rail and moment, because RUM actions cannot alert. Death of the proactive refresh is reported because that is when the cookie rail dies. Each failure is reported and logged once; the permanent-failure toast is one-shot until the next successful mint.
- `SSO_REQUIRED` while `sso_enabled` is on opens the SSO screen, is not reported as a lost session, and does not reload, which would close that screen.

## Legacy workspace token rail (`legacyWorkspaceTokenRail.ts`)

- `ensureWorkspaceToken` coalesces callers onto one in-flight mint, backs off after failure and returns null, so callers fail closed rather than downgrade to the personal identity.
- `NOT_AUTHENTICATED` while still signed in is a transient network failure and does not tear down a valid context.
- The persisted identity schema comes from the generated schema, because a hand-written enum lagging the spec would reject a valid identity and clear the session.
- The package session client and this rail share an error taxonomy and change together until the cloud app migrates.

## App auth stores and composables

- `useCurrentUser.isApiKeyLogin`: a signed-in identity outranks a stored API key on every rail, so a key behind one is not an API-key session.
- `apiKeyAuthStore` treats the stored key and its validated user as one value; replacing the key ends the previous user's session at once instead of exposing it while the new key validates.
- `authStore.resetAccountState` re-handshakes the realtime socket on Cloud after an account switch or sign-out so the tab stops receiving the old account's events; the first connect belongs to `api.init()`, so only a change after a recorded identity triggers it.
- Off Cloud, the store loads a Desktop host account's workspaces itself and drops any store loaded for a Firebase or API-key account, because Desktop owns the credential.
- `preferDesktopHost`: while Desktop shares its session every credential comes from Desktop, always requested for an explicit workspace (the tab's active one, else Desktop's); Desktop releases nothing on a mismatch. New credential paths must go through it.
- `awaitUnifiedMint` can outlast an account switch; a `true` result means the identity changed and the caller must not read the new identity's tokens.
- Customer provisioning is pinned to the completed credential, so a concurrent switch cannot provision or roll back another account, and is gated on a mintable ID token.
- `localizedAuthErrorCopy` reads the app's `auth.errors` table through vue-i18n at resolution time, so new codes in `main.json` render without the account package knowing them. A token matched in the message wins over the `auth.errors.${code}` fallback because the backend wraps some rejections in a generic code. Non-`auth/` `FirebaseError`s still get localized copy, never raw SDK text.
- The Desktop host bridge's `switchWorkspace` and `getPartnerNodeToken` are optional, because Comfy-Desktop builds before #1671 and #1983 lack them.

## Reactive 401 re-mint (`remintRetry`)

- A cloud `fetch` or axios 401 re-mints once and retries exactly once; a persistent 401 surfaces the retry's response or error, and a failed re-mint surfaces the original 401. Axios requests with `__skipUnifiedRemint` surface their 401 untouched.
- `__unifiedRetried` latches the single retry so a replayed request cannot trigger a second re-mint; any new retry layer must honour it.
- A one-shot stream body cannot be replayed and is not retried.
- The axios path clones the config so the new bearer never leaks into a caller's reference.
- The billing session transport shares this rule with two deliberate differences. (see ADR-BILLING-0081)

## Session client (`@comfyorg/account-core`)

- The exchange contract, response schema and error taxonomy match the cloud app's `requestToken`; the client is valid-on-read (`ensureFresh` never resolves a cached credential with less than `freshMarginMs` left; a token it just minted is returned with any positive lifetime) because background tabs throttle timers. Hosts that read tokens synchronously must opt into the refresh scheduler.
- Concurrent callers share one mint; a later caller's signal releases only that caller.
- An explicit-user call before the identity port first fires (the popup path) commits the credential but keeps the snapshot signed-out until the port delivers that user.
- The exchange echoes the requested workspace (non-members get 404), so a mismatched workspace is a backend regression and fails closed.
- `sessionState` is the only commit boundary and runs effects in a fixed order (persist, arm scheduler, publish), so a host reacting to a snapshot never reads state a later step would change.
- `mintSequence` is target-agnostic: only the newest mint commits, so a slow mint for the previous workspace cannot revert a switch.
- `identityEpoch` separates "listener not settled yet" (the one mint allowed across an identity event) from "identity changed while in flight", which invalidates; sign-out or a different user, including a same-uid re-auth, makes a running mint unjoinable.
- A caller-initiated permanent failure retires the scheduler and target so an old timer cannot resurrect the session.
- `sessionContracts.ts` is dependency-neutral so no module reads a top-level binding before it initializes.
- Each client sees only its own storage; signing out in one tab leaves another tab's session live until the server revokes it and the next re-mint returns 401.
- The live credential is authoritative and storage is recovery state; candidates (memory, then storage) are checked for exact uid and target and the first fresh one wins. Expiry never decides, because a rejected token can outlive its shorter-lived replacement. A target-less read never adopts a team session.

## Refresh scheduler and cross-tab refresh

- The scheduler holds no session state and commits through the client, which stays the single owner of `credential` and `failure`.
- It arms at expiry minus buffer, retries transient failures with doubling backoff, commits permanent failures, and after exhausted retries serves the credential until expiry and then fails closed on its own timer, so re-arming never cancels the fail-close.
- Refresh reuses the target that produced the live credential so it coalesces with any reactive re-mint.
- The lease is keyed by the server-resolved workspace, because a personal `{}` mint resolves to a workspace the target string cannot name. (see ADR-AUTHENTICATION-0079)
- A leadership grant is honoured only for the coordination generation that requested it; a grant that lands after the request was abandoned returns at once, releasing the lock to the next tab.
- Promotion re-arms the schedule unconditionally; a latch skips the redundant re-arm when the grant fires synchronously.
- Every committed mint is published once a coordination key exists (leadership gates adoption, not publication), so reactive re-mints reach siblings; adoption never republishes, and the monotonic-expiry check prevents loops.
- Followers wait past the leader's refresh point by bounded random jitter, never less than one retry interval, so a token already inside the buffer cannot re-mint in a loop.
- A leader whose chain died releases the lease and re-queues as a follower; cross-tab setup or publication failures never propagate past a committed credential, and the tab falls back to leading itself.
- The cross-tab port resolves to undefined unless Web Locks and `BroadcastChannel` exist and a probe channel constructs. Subscribe and publish share one channel per key, because a channel never delivers to itself.

## SSO and web-session precedence

- With SSO on, a signed-in web session outranks a stored API key; the key stays the fallback.
- A tab on the web session never adopts a unified credential from a token-rail fallback, which could carry a sibling tab's workspace.
- `presentSsoRequired` shows one screen; later refusals only add what they know, and a refusal naming no organization clears an earlier one.
- The SSO re-entry hint is a convenience, never proof of identity; unreadable storage counts as a recent re-entry so a tab that cannot remember never loops.
- SSO `returnTo` values on `/api` routes go to `/`, because ingest API routes refuse cross-site navigation.
- SSO flow ids use `getRandomValues`, because `randomUUID` is unavailable outside a secure context.

## Web session client (`account-core`)

- `sessionTokenMint` mints a workspace token at `POST /auth/token` for services that cannot read the cookie, reused per (session user, workspace) until near expiry; nothing in the mint retries or signs out.
- A cookie session authorizes ingest directly; every other service takes a Bearer workspace token.
- Web-session sign-out sends no CSRF token, because it must work against a dead session.
- `webSessionIdentity` adopts a sibling tab's heartbeat answer because every tab reads the same host-only cookie; per-tab session scoping would require removing this. After a newer sign-in owns the cookie, an older sign-out path must not delete it.
- `webSessionFlag`: a site with no sign-in of its own reads `web_session_probe` from the anonymous `/api/features` only to decide whether to ask; the answer is the credentialed `unified_web_session` (cloud#10689). The anonymous read is a plain GET with no cookie or custom header so it triggers no CORS preflight; every failure reads as `false`.
- `SESSION_UNAVAILABLE` is the only transient web-session code, so an outage never reads as a sign-out.
- `ssoRequired`: the organization an `sso_required` refusal names outranks the one the email domain would discover, because a workspace accepts only its own organization's SSO.

## Local web sign-in and partner-node tokens

- `localWeb` sign-in works only on loopback hosts whose origin Cloud allows to read `/oauth/token`; `[::1]` is a registered redirect without a CORS origin and is excluded.
- Identity read from access-token claims is informational; Cloud verifies the signature on every request.
- Local-web tokens persist in origin storage, as Firebase does on that origin, so reloads and new tabs stay signed in.
- The Cloud OAuth server rotates refresh tokens on every success and revokes the family on replay, so `oauthPkce` callers keep only the returned refresh token.
- Revoking with a sign-in credential ends every partner-node session of that login, including ones minted by earlier page loads; a partner-node token revokes only its own session.
- The local run gate never gates on the transient logged-out state before Firebase resolves and a stored API key validates; `partnerRunGateBlocksAutoQueue` is synchronous and unthrottled because every auto-queue path consults it.

## Firebase entry (`@comfyorg/account-core/firebase`)

- The entry is the only place the package touches the Firebase SDK; `importGuard.test.ts` keeps `./core` free of it. Provider scopes and `select_account` match the cloud app. (see ADR-AUTHENTICATION-0080)
- The package initializes a named app so it never contends with another script's default app; an existing app under that name must be the same project, compared on session-selecting fields excluding `appId`.
- Host persistence goes through `initializeAuth`, so a conflicting initialization fails with `auth/already-initialized` instead of silently winning.
- Firebase options, the Stripe key and PostHog settings come from the Cloud app's `/api/features` at runtime; one fetch per origin and timeout is shared, and a document with neither Firebase nor Stripe config is evicted like a failed fetch because the cache cannot tell the two apart.
- Password reset for an unknown email resolves as sent, and `authErrorMessage` collapses user-not-found and wrong-password, because a distinct failure would be an email-enumeration oracle.

## Sign-in helpers (`account-core`)

- Errors are classified structurally, not with `instanceof FirebaseError`, so the module needs no Firebase dependency.
- A blocked sign-up is detected from `error.message` containing `signup_blocked`, because `beforeUserCreated` rejections collapse to `auth/internal-error`; the token is a cross-repository contract with the backend blocking function.
- Email sign-up deletes the just-created Firebase user (one retried delete) if customer provisioning fails, or every retry fails "email already in use"; a cleanup failure never masks the original error.
- Social sign-in always runs customer find-or-create and never rolls back, because the user's first touch may be this host and the account may be long-standing.
- `safeInternalPath` rejects any C0 control character and re-parses against the origin, because the URL parser strips tab, LF and CR, so `/<TAB>//evil.com` passes a `startsWith('//')` check yet resolves cross-origin.
- Embedded app browsers block Google's popup, so every host shows the same webview notice.
- Auth event names match the cloud app's `TelemetryEvents` verbatim; the package never calls a telemetry API.
- `authRejection` reports backend refusal codes and reasons only from fixed lists, else `other`, because backend text can carry identifiers and unbounded cardinality; the generated ingest types list these codes only in prose.

## Sign-up gating: Turnstile and region gate

- An unknown Turnstile mode resolves to `off`, mirroring the server, so a widget is never rendered but unenforced.
- `getTurnstileSiteKey` decides by `__DISTRIBUTION__`, not hostname: cloud builds use the remote `turnstile_sitekey` or the baked per-environment key (baked so the widget renders during a remote-config gap), even on localhost. Non-cloud builds tree-shake cloud keys because the server exempts loopback signup; production gets an empty key, development gets Cloudflare's always-pass test key so `shadow` and `enforce` can be exercised.
- Turnstile tokens are single-use: after a failed submit the token is cleared and a new challenge requested. In the cloud app the parent calls `SignUpForm.resetTurnstile` only on failure, so an unrelated auth action cannot wipe a solved token and a widget about to unmount is not reset.
- A solved token can expire silently (about 300 s), so expiry requests a new challenge and re-arms the timeout.
- The widget reports `unavailable` when the script fails, the challenge errors, or nothing resolves within 9 s, so a broken widget never permanently blocks sign-up.
- The submit gate waits for a token in shadow mode as well as enforce mode, so the shadow token cannot race the challenge.
- The region gate always leaves `pending` and is never raced against a timeout, which could decide `allowed` while a `blocked` answer is in flight. Probe requests have their own deadline covering the body read, because an abort signal does not settle a request the browser never resolves.

## Partner node scan

- `scanPartnerNodesInGraph` is synchronous and unthrottled because it gates queue decisions; the reactive partner node list is throttled leading and trailing, so the gate reacts immediately while drags rescan at most twice per burst.

## API client auth

- `@comfyorg/api-client` knows nothing about Firebase or workspace sessions; the composition root installs one `ApiAuthProvider` for the current distribution, and requests made before `setAuthProvider` are anonymous.
- `addCloudAuthHeader` reports the scheme actually used, because a caller announcing `cloud-auth-header` up front would misreport the unauthenticated case.
- `AuthScheme` stays three values: `none` covers both off-cloud and a cloud request without a header, which the deploy surface already distinguishes.
- `fetchOnWebSession` retries `csrf_invalid`, and a 401 when `retriesLapsedSession` is set, once on a refreshed session for the same user and workspace; `workspace_access_denied` drops that workspace and is never replayed against another one.

## account-core test fixtures

- `sessionClientFixture.ts` stays apart from `sessionFakes.ts` in `account-core/src/core/__fixtures__` so the pure-module suites (credential cache, mint coordinator, state machine) do not evaluate the whole client graph.
