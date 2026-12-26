# Authentication notes

Constraints that code in the `authentication` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Workspace credentials (`workspaceAuthStore`)

- API-key sessions are bound to one server-resolved workspace, and a Desktop build without workspace switching keeps the host session's workspace; neither shows workspace discovery or switching.
- A workspace switch made in Desktop re-scopes the view's credential: the tab drops its old scope at once and adopts the new workspace only after the account's list confirms it.
- The tab's workspace is read at boot, before the snapshot subscriber can overwrite it with a boot-time personal mint; this per-tab boot workspace narrows the browser-wide `Comfy.Workspace.LastWorkspaceId` fallback of ADR-AUTH-WORKSPACE-workspace-deep-link-contract.
- Mint and refresh belong to the `@comfyorg/account-core` session client; the store keeps host policy only (telemetry, toasts, legacy media session cookie rotation, the issued-token grace map, teardown). The scheduler's proactive chain also keeps cookie-authenticated media loads alive past cookie expiry.
- The unified JWT is held in memory only, because a persisted JWT can outlive its server expiry; a reload re-mints.
- Only re-mints rotate the legacy media session cookie; the login mint and workspace switches establish it themselves. An adopted cross-tab rotation still notifies the cookie and `onAuthTokenRefreshed`. This cookie is not `__Host-comfy_session`, which is never rotated. (see ADR-AUTHENTICATION-one-tab-per-user-and-workspace-refreshes-the-session)
- Expired token contexts stay in a short grace window so a concurrent reactive-401 replay for the just-rotated token still resolves, then are evicted so the map stays bounded.
- The transport mints only for the store's own target, because the session client caches per target and any other target would re-mint on every request.
- `unifiedUser` waits for the identity port's user to equal the app's current user and fails closed on a ceiling, so observer order against `authStore` does not matter.
- Workspace auth has no Firebase fallback. A team workspace the server refused stays denied until a reload or a new selection, so requests never fall back to Personal; a workspace the login could not enter is not kept as the next login's target, so it cannot lock the user out of Personal.
- Permanent failures (revoked or invalid session, non-retryable refresh, exhausted retries with no token) are reported at `error` level with a `stage` naming the rail and moment, because RUM actions cannot alert. Death of the proactive refresh is reported because that is when the cookie rail dies. Each failure is reported and logged once (the `failure_refreshing_unified_auth_permanent` report sets `logToConsole: false` because the surface step writes the console line); the permanent-failure toast is one-shot until the next successful mint.
- `unifiedScheduledRetryCount` mirrors the scheduler's retry budget for telemetry and resets on every successful mint, as the budget does, or `retry_count` inflates.
- `SSO_REQUIRED` while `sso_enabled` is on opens the SSO screen, is not reported as a lost session, and does not reload, which would close that screen. `reportPermanentAuthFailure` drops it itself, because the legacy refresh path reports without going through `surfacePermanentAuthError`.

## Legacy workspace token rail (`legacyWorkspaceTokenRail.ts`)

- `requestToken` only does the `POST /auth/token` call and parse (an empty body mints the personal workspace): it writes no store state, schedules no timer and reads no flag.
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
- `authStoreAccess`, `currentUserAccess`, `sessionCookieAccess` and `provideUnifiedRemint` exist because modules that `authStore` and `workspaceAuthStore` depend on cannot import those stores back without an import cycle; the owner registers itself when it loads, and a call before that fails its assert (the re-mint finds nothing to call).
- `useAuthActions` sign-in methods resolve `undefined` after `wrapWithErrorHandlingAsync` has shown the failure, so callers such as `useSocialSignIn` treat `undefined` as handled.
- In `WebSessionEnd`, `lapsed` is the server's `signed_out` outcome, not a sign-out by a person.
- The Desktop host bridge's `switchWorkspace` and `getPartnerNodeToken` are optional, because Comfy-Desktop builds before #1671 and #1983 lack them.

## Reactive 401 re-mint (`remintRetry`)

- A cloud `fetch` or axios 401 re-mints once and retries exactly once; a persistent 401 surfaces the retry's response or error, and a failed re-mint surfaces the original 401. Axios requests with `__skipUnifiedRemint` surface their 401 untouched.
- `__unifiedRetried` latches the single retry so a replayed request cannot trigger a second re-mint; any new retry layer must honour it.
- A one-shot stream body cannot be replayed and is not retried.
- `remintUnifiedOnce` itself surfaces a permanent session error and ends the workspace session; the retry seams only turn its `null` into the original 401 and report an unexpected throw as `auth_unified_remint_unexpected`.
- The axios path clones the config so the new bearer never leaks into a caller's reference.
- The billing session transport shares this rule with two deliberate differences. (see ADR-BILLING-a-billing-write-is-retried-after-a-401-only-with-an-idempotency-key)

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
- An absent workspace target means the server-resolved personal workspace everywhere in account-core (the credential cache's `target`, the billing transport's `workspaceId`, `RequestAuthInput.workspaceId`, `SessionRequestOptions.workspaceId`); an explicit empty id fails closed with `WORKSPACE_NOT_FOUND` and never mints a personal session.
- The exchange (`exchange.ts`) owns no state, storage or identity: the caller passes the body (empty for the personal workspace, `{ workspace_id }` for one), an abort signal and a timeout.
- The exchange maps 401, 403 and 404 to their own permanent codes; everything else (5xx, network failure, abort, timeout, unparseable body) is `TOKEN_EXCHANGE_FAILED`, because a request that produced no usable credential is one failure bucket.
- On a `SessionFailure`, `httpStatus` is set only when a response arrived; `reason` is diagnostic only and keeps `TOKEN_EXCHANGE_FAILED` handling; `detail` is non-identifying (schema paths or `expires_in_ms=<n>[,clock_skew_ms=<n>]`).
- `SESSION_ERROR_CODES` lists the codes as keys only, because hosts own the copy (the cloud app's `workspaceAuth.errors.*`); it is exhaustive by type, so a new `SessionErrorCode` fails to compile until listed.
- `preserveCredentialOnTransientFailure` keeps the published credential when a re-mint fails transiently, while permanent failures always commit; `autoMint: false` publishes an identity event without a warm-up mint, for hosts that drive every mint.
- The snapshot's `pending` phase means the identity has not delivered once, so a host can tell "Firebase has not answered" from a delivered signed-out null.
- `getToken` returns the current uid's token only until expiry, with zero margin and no refresh; `remint` ignores the cache and exists for the single 401 retry a read allows.
- `invalidate` fails closed on a host scope change: it drops the published credential, cancels scheduled work and invalidates in-flight mints but keeps the port's identity, so a targeted re-mint can follow. `clearStoredCredential` drops only the persisted copy; ending the session also needs dispose or invalidate.
- Published time fields (`AccountCredential.expiresAt`, `WebSession.expiresAt` and `absoluteExpiresAt`, the OAuth token result's `expiresAt`) are epoch milliseconds.
- `clockSkewMs` is local time minus the response's `Date`, and 0 when absent, within tolerance or implausible. A `Deadline` counts down on both wall and monotonic clocks and the smaller remainder wins, so neither a reset wall clock nor a paused monotonic one extends it; when the clocks diverge, a cached token is not served.

## Refresh scheduler and cross-tab refresh

- The scheduler holds no session state and commits through the client, which stays the single owner of `credential` and `failure`.
- It arms at expiry minus buffer, retries transient failures with doubling backoff, commits permanent failures, and after exhausted retries serves the credential until expiry and then fails closed on its own timer, so re-arming never cancels the fail-close.
- Refresh reuses the target that produced the live credential so it coalesces with any reactive re-mint.
- The lease is keyed by the server-resolved workspace, because a personal `{}` mint resolves to a workspace the target string cannot name. (see ADR-AUTHENTICATION-one-tab-per-user-and-workspace-refreshes-the-session)
- A leadership grant is honoured only for the coordination generation that requested it; a grant that lands after the request was abandoned returns at once, releasing the lock to the next tab.
- Promotion re-arms the schedule unconditionally; a latch skips the redundant re-arm when the grant fires synchronously.
- Every committed mint is published once a coordination key exists (leadership changes only refresh timing; any tab, the leader included, adopts a strictly newer same-user, same-workspace credential, which is how a leader recovers from a sibling's fallback mint), so reactive re-mints reach siblings; adoption is itself a commit that supersedes any in-flight mint of this tab's own, never republishes, and the monotonic-expiry check prevents loops.
- Followers wait past the leader's refresh point by bounded random jitter, never less than one retry interval, so a token already inside the buffer cannot re-mint in a loop.
- A leader whose chain died releases the lease and re-queues as a follower; cross-tab setup or publication failures never propagate past a committed credential, and the tab falls back to leading itself.
- The cross-tab port resolves to undefined unless Web Locks and `BroadcastChannel` exist and a probe channel constructs. Subscribe and publish share one channel per key, because a channel never delivers to itself.
- `CrossTabRefreshPort.requestLeadership` queues for the key's lease: `onAcquired` fires if and when this tab leads, and the returned function abandons the request or releases leadership. `onCredential` messages crossed a serialization boundary and are unvalidated, so the client parses them.
- `crossTab.followerJitterMs` (default 15 s) bounds the follower's random hold. `onCredentialAdopted` fires when this tab commits a sibling's credential, because hosts that react to rotations (cookie refresh, extension hooks) did not perform this one. `onScheduledOutcome` reports only scheduled attempts, and a permanent failure or expiry carries the committed failure.

## Lazy identity and bounded operations

- A `LazyIdentity` has a single owner calling `activate()` and `deactivate()`, because a second consumer would share and tear down the same activation. `activate` resolves once the loaded identity delivers its current user, or at once when `deactivate` interrupts it, so the caller re-checks its liveness after the await; `deactivate` signs subscribers out only if a signed-in user was delivered.
- A load with no source (`createUnavailableIdentity`) or a failed load still delivers signed-out, so no subscriber waits in `pending` forever; a failed load rejects even when a listener throws on that delivery, and the listener error is logged.
- `createBoundedOperation` owns work that outlives an await: `capture()` snapshots a generation, the work re-checks `live()` after every await, and `abandon()` bumps the generation, so a stale sign-in, mint or fetch never publishes.
- `useGenerationGuard` abandons on scope dispose only inside a component `setup` or active effect scope, because `onScopeDispose` does nothing at module scope; module singletons use `createBoundedOperation` directly.
- A `LifecycleScope` is a detached effect scope a module singleton owns: `start` installs once and latches, `stop` disposes and reopens the latch, and on the server `start` is a no-op that does not latch. A synchronous throw from `setup` disposes the scope, reopens the latch and rethrows; asynchronous failures are the setup's to catch and `stop`.

## SSO and web-session precedence

- With SSO on, a signed-in web session outranks a stored API key; the key stays the fallback.
- A tab on the web session never adopts a unified credential from a token-rail fallback, which could carry a sibling tab's workspace.
- `presentSsoRequired` shows one screen; later refusals only add what they know, and a refusal naming no organization clears an earlier one.
- The SSO re-entry hint is a convenience, never proof of identity; unreadable storage counts as a recent re-entry so a tab that cannot remember never loops. `markSsoReentry` returns false when it cannot record the attempt, and the router then does not redirect to SSO.
- The sign-in dialog offers SSO only on hosts `isHostWhitelisted` accepts: `localhost` and `.localhost` subdomains, IPv4 `127.0.0.0/8`, IPv6 `::1`, comfy.org hosts and the source-level `HOST_WHITELIST`; no environment variable extends it.
- SSO `returnTo` values on `/api` routes go to `/`, because ingest API routes refuse cross-site navigation.
- SSO flow ids use `getRandomValues`, because `randomUUID` is unavailable outside a secure context.

## Web session client (`account-core`)

- `webSession` only sends and classifies requests to `/api/auth/session*`; retries, boot rules and sign-out belong to callers, and the identity proof is an opaque caller string so no provider leaks in. A failure to produce the proof in `createWebSession` propagates as the provider's error. `revokeAllWebSessions` is `ok` only on a body the contract recognises, because the caller then tells the user every device is signed out.
- `apiBaseUrl` is the ingest API root including `/api`, while `cloudBaseUrl` and the OAuth `issuer` are the bare Cloud origin. `timeoutMs` caps each request including the body read, surfaces as `SESSION_UNAVAILABLE`, and has no default.
- `sessionTokenMint` mints a workspace token at `POST /auth/token` for services that cannot read the cookie, reused per (session user, workspace) until `refreshBufferMs` (default 60 s) remains; nothing in the mint retries or signs out.
- `sessionTokenMint` sends nothing until a 429's `retryAfterMs` passes; `mint` and `remint` never throw, while `getWorkspaceToken` rejects with a `SessionTokenError` for `createRequestAuthorizer`. A 404 means the workspace is unknown, deleted or not the user's, which share one remedy and one code.
- A cookie session authorizes ingest directly; every other service takes a Bearer workspace token. `getInstallId` supplies the Desktop per-installation id sent as `X-Comfy-Install-Id`, and returns null on plain web.
- The web-session user is the principal behind the shared `__Host-comfy_session` cookie; an absent `hasPersonalWorkspace` reads as true. `expiresAt` is the sliding idle expiry and `absoluteExpiresAt` the hard cap.
- `webSessionIdentity` boots from `GET /auth/session`, follows the server's answer and keeps no record of past sessions. `getProof` returning null means the remembered login is unusable, while a throw is transient. A signed-out tab treats only a sibling's sign-in as news.
- `createWebSessionIdentity` is inert until `boot()`, which is a no-op unless idle. `subscribe` delivers the current state at once, then every change. `signedIn` is only for an interactive sign-in, never a token refresh. `refresh` reads as a heartbeat would and reads nothing unless signed in as `expectedUserId`. An answer started under an older `getEpoch` is stale, and `onAccountChanged` is where the host drops pending actions and user-scoped state.
- Web-session sign-out sends no CSRF token, because it must work against a dead session.
- `webSessionIdentity` adopts a sibling tab's heartbeat answer because every tab reads the same host-only cookie; per-tab session scoping would require removing this. After a newer sign-in owns the cookie, an older sign-out path must not delete it.
- `webSessionFlag`: a site with no sign-in of its own reads `web_session_probe` from the anonymous `/api/features` only to decide whether to ask; the answer is the credentialed `unified_web_session` (cloud#10689). The anonymous read is a plain GET with no cookie or custom header so it triggers no CORS preflight; every failure reads as `false`.
- `SESSION_UNAVAILABLE` is the only transient web-session code, so an outage never reads as a sign-out.
- `ssoRequired`: the organization an `sso_required` refusal names outranks the one the email domain would discover, because a workspace accepts only its own organization's SSO.
- Ingest answers `sso_required` (403) on every route, anonymous ones included, for an account or workspace an SSO organization holds when the credential is not an SSO sign-in; `account_outside_organization` (403) means the account is off the organization's verified domains and no sign-in admits it.

## Local web sign-in and partner-node tokens

- `localWeb` sign-in works only on loopback hosts whose origin Cloud allows to read `/oauth/token`; `[::1]` is a registered redirect without a CORS origin and is excluded.
- The local-web sign-in popup opens as `about:blank` inside the click and is sent to the authorize URL only after the asynchronous setup, so the browser treats it as user-opened; a `null` popup is reported as `popup-blocked`.
- Identity read from access-token claims is informational; Cloud verifies the signature on every request.
- Local-web tokens persist in origin storage, as Firebase does on that origin, so reloads and new tabs stay signed in.
- `oauthPkce` implements authorization code with PKCE (RFC 7636, S256 only) for a public browser client and holds no state; the caller keeps the verifier and `state` across the redirect and owns token storage. Token failures are `invalid_grant` (sign in again), `rejected` (any other OAuth error) or `unavailable` (network failure, timeout, non-OAuth response).
- The Cloud OAuth server rotates refresh tokens on every success and revokes the family on replay, so `oauthPkce` callers keep only the returned refresh token. `revokeRefreshToken` (RFC 7009) is sent with `keepalive` so it survives the page closing.
- Revoking with a sign-in credential ends every partner-node session of that login, including ones minted by earlier page loads; a partner-node token revokes only its own session.
- The local run gate never gates on the transient logged-out state before Firebase resolves and a stored API key validates; `partnerRunGateBlocksAutoQueue` is synchronous and unthrottled because every auto-queue path consults it.

## Firebase entry (`@comfyorg/account-core/firebase`)

- The entry is the only place the package touches the Firebase SDK; `importGuard.test.ts` keeps `./core` free of it. Provider scopes and `select_account` match the cloud app. (see ADR-AUTHENTICATION-sign-in-uses-firebase-popups-never-redirects)
- The package initializes a named app so it never contends with another script's default app; an existing app under that name must be the same project, compared on session-selecting fields excluding `appId`.
- Host `persistence` goes to `initializeAuth` as is (Firebase's default when omitted), so a conflicting initialization fails with `auth/already-initialized` instead of silently winning.
- A host that passes its own `Auth` gets no second app or persistence store, and may set `watchPopupSignIn` only if it created that `Auth` with `watchedPopupRedirectResolver`. When only the popup watch asked for `initializeAuth`, an existing `Auth` for the app is reused unwatched rather than failing sign-in.
- The host's `options` thunk runs before the existing-app lookup, so its unloaded-remote-config guard runs even when an app is reused.
- Firebase options, the Stripe key and PostHog settings come from the Cloud app's `/api/features` at runtime; one fetch per origin and timeout is shared, and a document with neither Firebase nor Stripe config is evicted like a failed fetch because the cache cannot tell the two apart.
- `/api/features` is unauthenticated and cross-origin-readable; every read resolves `undefined` on any problem and never throws. `stripePublishableKey` is absent rather than empty, and `webSessionProbe` and `ssoEnabled` are present only for a literal `true`. `fetchFirebaseConfig` and `fetchStripePublishableKey` each make their own request, so a host needing two fields uses `fetchCloudFeatures` or the shared `resolve*` functions.
- The runtime Firebase config parser and the build-time reader share one required-field rule (everything Firebase Auth needs is required, other fields carried through), so they change together.
- `resolveFirebaseIdentity` forces `Auth` to resolve at once so a config the SDK rejects surfaces there as `undefined`; it never rejects. It is memoized per `appName`/`cloudBaseUrl` pair, and an unsuccessful settle evicts its entry so a transient failure does not wedge sign-in; callers hold the promise, so eviction orphans none.
- `onUserChanged` fires with the restored user (or null) once Firebase settles, then on every change, and is what the session core binds to; `currentUser()` is null until `initialize()` or a subscribing or sign-in call has resolved `Auth`.
- Password reset for an unknown email resolves as sent, and `authErrorMessage` collapses user-not-found and wrong-password, because a distinct failure would be an email-enumeration oracle.

## Popup sign-in watch

- On a watched identity a popup the visitor closes rejects at once with `auth/popup-closed-by-user`, the error Firebase raises 8 to 10 s later, so a host's usual handling applies. A late result is finished only when `onResumed` is given, no other sign-in started since, the signed-in user is unchanged and `keepLateResult` does not return false; otherwise it is discarded before Firebase exchanges it, so no account is signed in or created. A late failure goes to Firebase to report, because the host already heard the close.
- A discarded late result is acknowledged to Firebase's event manager, so the handler page stops, but never delivered.
- The user at sign-in start is read after the session restore, so a restore landing after the popup opened is not taken for someone else signing in; that read stays off the sign-in path, and if it fails late results stay discarded.
- `watchedPopupRedirectResolver` is one resolver per page, so an `Auth` created again for the same app gets the same one. It is Firebase's own resolver when that cannot be extended, and the watch reports nothing when it cannot see results, because a closed window then proves nothing.
- `popupWatchSdkContract.test.ts` pins the Firebase Auth browser-build internals the watch depends on; a Firebase upgrade that changes one fails there, and the watch is rechecked against the auth emulator before it ships.

## Sign-in helpers (`account-core`)

- Errors are classified structurally, not with `instanceof FirebaseError`, so the module needs no Firebase dependency.
- A dismissed or blocked popup is an outcome to warn about and retry on a fresh gesture, never an app fault. An unauthorized domain (`auth/unauthorized-domain` or an unauthorized continue URI) cannot work until Firebase configuration changes, so the host says so instead of offering a retry.
- `AuthErrorCopy` is built by each host from its own i18n and carries the `generic` and `signupBlocked` fallbacks, because the package ships no strings; the host interpolates its domain and support address into unauthorized-domain copy.
- `createScriptLoader` shares one in-flight load between concurrent callers and resets on failure so a later caller can retry. A script tag already in the page may have fired `load` or `error` before the loader attached, so the loader polls for the global under the same timeout and never removes a tag it did not insert.
- `customerProvisioningRequest` is the `POST /customers` both hosts send: `signupSource` names the host for backend attribution, and the Turnstile token rides along only on email sign-up, where the server validates it. It sets body and headers only; a host that wants a bound passes its own `signal`.
- `AuthSchemaMessageKey` is the exact set of keys the schemas emit, so a host wires every one. `PASSWORD_RULES` is the one password policy, shared by the schema and the sign-up checklist. `createAuthSchemas` resolves messages when built, so a locale switch rebuilds the schemas.
- `PasswordRules` and `SocialAuthButtons` are shared and presentational so both hosts show the same rules and providers: copy is host-translated, styling comes through class props, and when to show the rules and what a social click does (popup, provisioning) stay with the host.
- Enterprise SSO helpers own no copy. `discoverSso` never throws: a network failure, timeout, unexpected status or unreadable body is `unavailable`, so a caller falls back to its usual sign-in. Discover is bounded (default 5 s) because a sign-in waits on it, and an empty `baseUrl` means same-origin. `required: false` marks an organization in optional mode, where only the SSO entry sends its people to SSO.
- `ssoStartUrl` is for a full-page navigation, never a fetch, because ingest answers with a redirect to the identity provider. `appOrigin` is the calling app's origin when it is not Cloud's (billing-web, platform): a `returnTo` on it is sent whole, and ingest returns there only for an https origin it trusts with the web session. An `?sso_error=` code this build predates reads as a generic sign-in failure.
- A blocked sign-up is detected from `error.message` containing `signup_blocked`, because `beforeUserCreated` rejections collapse to `auth/internal-error`; the token is a cross-repository contract with the backend blocking function.
- Email sign-up deletes the just-created Firebase user (one retried delete) if customer provisioning fails, or every retry fails "email already in use"; a cleanup failure never masks the original error.
- Social sign-in always runs customer find-or-create and never rolls back, because the user's first touch may be this host and the account may be long-standing.
- `safeInternalPath` rejects any C0 control character and re-parses against the origin, because the URL parser strips tab, LF and CR, so `/<TAB>//evil.com` passes a `startsWith('//')` check yet resolves cross-origin.
- Embedded app browsers block Google's popup, so every host shows the same webview notice.
- Auth event names match the cloud app's `TelemetryEvents` verbatim; the package never calls a telemetry API.
- `authRejectionTags` reports backend refusal codes, reasons and accepted methods only from fixed lists, else `other`, reading at most `MAX_REASON_TEXT_LENGTH` of the message and `MAX_ACCEPTED_METHODS` methods, because backend text can carry identifiers and unbounded cardinality; the generated ingest types list these codes only in prose.

## Sign-up gating: Turnstile and region gate

- An unknown Turnstile mode resolves to `off`, mirroring the server, so a widget is never rendered but unenforced.
- `getTurnstileSiteKey` decides by `__DISTRIBUTION__`, not hostname: cloud builds use the remote `turnstile_sitekey` or the baked per-environment key (baked so the widget renders during a remote-config gap), even on localhost. Non-cloud builds tree-shake cloud keys because the server exempts loopback signup; production gets an empty key, development gets Cloudflare's always-pass test key so `shadow` and `enforce` can be exercised.
- Turnstile tokens are single-use: after a failed submit the token is cleared and a new challenge requested. In the cloud app the parent calls `SignUpForm.resetTurnstile` only on failure, so an unrelated auth action cannot wipe a solved token and a widget about to unmount is not reset.
- A solved token can expire silently (about 300 s), so expiry requests a new challenge and re-arms the timeout.
- The widget reports `unavailable` when the script fails, the challenge errors, or nothing resolves within 9 s, so a broken widget never permanently blocks sign-up.
- `register` sends the Turnstile token only in the `POST /customers` body, so a rejected token fails customer creation and rolls back the just-created Firebase user.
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
