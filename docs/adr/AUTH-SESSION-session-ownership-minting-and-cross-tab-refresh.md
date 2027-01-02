# ADR-AUTH-SESSION-session-ownership-minting-and-cross-tab-refresh: Session Ownership, Minting, and Cross-Tab Refresh

Date: 2026-12-05

## Status

Accepted

## Context

Several layers own parts of a signed-in session: the app's auth composables and stores, the billing-web sign-in controller, and the `account-core` session and web-session clients. Their ordering and precedence rules come from Firebase, the Desktop host, the cloud backend, the account packages and the shared `__Host-comfy_session` cookie defined by ADR-AUTH-SESSION-shared-web-session-on-a-host-only-cookie.

The `account-core` session client mints short-lived workspace JWTs from the signed-in identity and can refresh them on a schedule coordinated across tabs. It was extracted from the cloud app's token store (now `requestToken` in `src/platform/auth/workspace/legacyWorkspaceTokenRail.ts`) and builds on ADR-AUTH-CREDENTIALS-cloud-credential-lifecycle-invariants and ADR-AUTH-IDENTITY-account-package-owns-identity-taken-at-construction. billing-web signs customers in either on its own Firebase identity or on the shared web session (`unified_web_session`), and mints a workspace-scoped credential; Firebase listeners, popup flows and entry links that rebind the workspace all race each other.

These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### App auth composables and stores

- `useAuthActions` error copy: `localizedAuthErrorCopy` reads the app's own `auth.errors` table through vue-i18n at resolution time, so a code added to `main.json` renders without the account package knowing it. The backend wraps some rejections in a generic code, so a token matched in the message wins over the `auth.errors.${code}` fallback. A non-`auth/` `FirebaseError` (`app/`, `installations/`) still gets localized copy, never raw SDK text.
- `useCurrentUser.isApiKeyLogin`: a signed-in identity takes precedence on every auth rail, so a stored API key behind one is not an API-key session.
- `useTurnstile`: binds the shared rules from `@comfyorg/account-core` to this app's flag and per-environment sitekey. OSS and local builds tree-shake the per-environment sitekeys via `__DISTRIBUTION__`, so their production builds never render the widget; their development builds use Cloudflare's always-pass test sitekey, so the widget renders there when the flag is `shadow` or `enforce`.
- `apiKeyAuthStore`: the stored key and its validated user are one session value; replacing the key ends the previous user's session at once rather than exposing it while the new key validates.
- `authStore.resetAccountState`: a direct account switch or sign-out re-handshakes the realtime socket on Cloud so the tab stops receiving the old account's events. The first connect belongs to `api.init()`, so only a change after an identity was recorded triggers it.
- Off Cloud, the store loads a Desktop host account's workspaces itself, dropping any store loaded for a Firebase or API-key account, because Desktop now owns the credential.
- `preferDesktopHost`: while Desktop shares its session every credential comes from Desktop. Desktop credentials are always requested for an explicit workspace (tab's active one, else Desktop's); Desktop releases nothing on a mismatch.
- `awaitUnifiedMint`: the wait can outlast an account switch; a `true` result means the identity changed and the caller must not read the new identity's tokens.
- Customer provisioning is pinned to the completed credential so a concurrent switch cannot provision or roll back another account, and is gated on a mintable ID token.

### billing-web sign-in and session ownership

- **Mode decision (`billingWebAuth.ts`).** The mode is decided once per page
  load. Routing never waits for it: until it lands every phase reads `pending`,
  and neither side is initialised. An absent or false probe settles it at once.
  Otherwise the credentialed read decides, bounded by its own timeout. It is
  never cut short, because falling back to this origin's Firebase would sign in
  whoever last signed in here instead of the Cloud session user. On the shared
  session (`unifiedBillingSession.ts`), Firebase is touched only after the
  cookie session reports that there is no session.
- **Sign-in state (`signInState.ts`).** The sign-in page is one union with a
  pure transition, so popup and restore races are decided in one tested place.
  Firebase's restore listener also fires while a popup is open. The in-flight
  attempt owns the outcome then.
- **Minting (`billingWebSession.ts`, `useSignInController`).** The session
  client runs with `autoMint: false`. A warm-up mint would target the workspace
  that was bound at construction. The binding can change while the tab is signed
  out, so `useSignInController` is the only mint driver, and it reads the entry
  binding live at the moment it mints. The client publishes the credential
  before the mint promise resolves, so leaving the page is driven by the state
  transition, not by the caller. A restored mint passes no user, because the
  reactive `restored` value is a readonly proxy and the client already holds the
  raw user.
- **Workspace pinning (`billingWebClient.ts`, `onBillingWebEntryWorkspace`).**
  A request runs against the workspace its JWT was minted for. The entry binding
  is read live on every call. A target-less mint resolves the personal
  workspace and would look like the account switching itself, so mints pin the
  workspace the session already holds. When a rebind changes the binding, the
  workspace is re-established immediately, so nothing meant for the new
  workspace is answered for the old one.
- **Credential storage.** The credential cache and the operation pointer live in
  tab-scoped `sessionStorage`. The credential cache is keyed by uid;
  `operationPointerKey` keys the pointer by uid and workspace. Script-readable
  storage is accepted on purpose: an injected script could mint a fresh credential from the
  identity anyway. What limits the damage is the credential's short, tab-scoped
  lifetime, which matches how the Cloud app caches it.
- **Refusals.** For `SSO_REQUIRED` while `sso_enabled` is on, the page offers the
  SSO sign-in and signs Firebase out before leaving. Otherwise the page would
  restore the refused account on return. A workspace refusal sends the customer
  back to the product to pick another workspace. The refused workspace is left
  off the return link and never swapped for the personal one.
- **Tests.** Regression tests drive the real account-core resolution chain
  instead of mocking `apps/billing-web/src/config/firebase.ts`, so account-core caching regressions
  show up. A session test builds the identity from the freshly reset module
  graph, because the client accepts only an identity branded by its own package
  instance.

### Session client minting and cross-tab refresh

#### Freshness model (`session.ts`)

The exchange contract, response schema and error taxonomy match the cloud app's `requestToken`. Only freshness differs: the client is valid-on-read (`ensureFresh` never resolves with less than `freshMarginMs` left) rather than timer-driven, because background tabs throttle timers and package callers can await. A host that needs proactive refresh opts into the refresh scheduler. Concurrent callers share one mint; a later caller's signal releases only that caller. An explicit-user call before the identity port first fires (the popup path) commits the credential but keeps the snapshot signed-out until the port delivers that user. The exchange echoes the requested workspace (a non-member gets 404), so a mismatched workspace is a backend regression and fails closed.

#### State and commit (`sessionState.ts`, `sessionContracts.ts`)

- The state module is the only commit boundary, and effects run in a fixed order: persist, then arm the scheduler, then publish, so a host reacting to a snapshot never reads state a later step would change.
- `mintSequence` is target-agnostic: only the newest mint may commit, so a slow mint for the previous workspace can never revert a switch.
- `identityEpoch` distinguishes "listener has not settled yet" (the popup path, the one mint allowed across an identity event) from "an identity event happened while I was in flight", which invalidates. Sign-out or a different user makes a running mint unjoinable, including for a same-uid re-auth.
- A caller-initiated permanent failure retires the scheduler and target so an old timer cannot resurrect the session.
- `sessionContracts.ts` is dependency-neutral so no module reads a top-level binding before it initializes.
- `ScheduledRefreshReport` uses `failure?: never` on the success variants so a report built in a variable cannot carry a failure; excess-property checks alone would only catch literals.
- `SESSION_UNAVAILABLE` is the only transient web-session code, so an outage never reads as a sign-out.

#### Credential cache and identity (`credentialCache.ts`, `identity.ts`, `lazyIdentity.ts`, `requestAuth.ts`)

- Each client sees only its own storage; signing out in one tab leaves another tab's session live until the server revokes it and the next re-mint returns 401.
- The live credential is authoritative and storage is recovery state. Candidates are checked in order (memory, then storage) for the exact uid and target, and the first fresh one wins; expiry must not decide, because a rejected token can outlive its shorter-lived replacement. A target-less read never adopts a team session.
- The identity brand is a compile-time gate only. The package's identity entries mint it, and `./testing` re-exports the minter as `createTestIdentity` on purpose.
- `createLazyIdentity` lets a host construct the session client at module load while the identity SDK stays a lazy chunk.
- A cookie session authorizes ingest directly; every other service takes a Bearer workspace token.

#### Refresh scheduler (`refreshScheduler.ts`)

- The scheduler is optional and holds no session state; it reads and commits through the client, which stays the single owner of `credential` and `failure`.
- It mirrors the cloud store's semantics: arm at expiry minus buffer, retry transient failures with doubling backoff, commit permanent failures, and after exhausted retries serve the credential until expiry and then fail closed. The fail-close uses its own timer so re-arming a refresh never cancels it.
- Refresh reuses the target that produced the live credential so it coalesces with any reactive re-mint.
- The lease is keyed by the server-resolved workspace, not the requested target, because a personal `{}` mint resolves to a workspace the target string cannot name.
- A leadership grant is honoured only for the coordination generation that requested it; an abandoned request can win the lock race with a byte-identical key after a same-user round trip.
- Promotion re-arms the schedule unconditionally; a latch skips the redundant re-arm when the grant fires synchronously.
- Every committed mint is published once a coordination key exists (leadership gates adoption, not publication), so reactive re-mints reach siblings. Adoption never republishes, and the monotonic-expiry check prevents loops. Any tab, including the leader, adopts a strictly newer credential for the same uid and workspace.
- Followers wait past the leader's refresh point by a bounded random jitter, never less than one retry interval, so a token already inside the buffer cannot re-mint in a loop.
- A leader whose chain died releases the lease and re-queues as a follower.
- Cross-tab setup and publication failures never propagate past a committed credential; the tab falls back to leading itself.

#### Web Locks and BroadcastChannel port (`web/crossTabRefresh.ts`)

- The port resolves to undefined unless both APIs exist and a probe `BroadcastChannel` constructs, so it is fully usable or absent.
- Trust boundary: the JWT travels on a same-origin channel any page script can derive and forge. Same-origin script already holds the token and storage, so this widens what it can do to sibling tabs, not what it can reach. Hosts loading third-party script accept this when they opt in.
- Subscribe and publish share one channel per key, because a channel never delivers to itself, so a tab does not hear its own broadcasts.
- A grant that lands after this tab abandoned the request returns immediately, releasing the lock to the next tab. The lock is held until released; the browser releases it when the tab dies, which promotes the next tab.

### Web session client

- `sessionTokenMint.ts`: services that cannot read the cookie get a workspace token minted at `POST /auth/token` on first use, reused per (session user, workspace) until near expiry. Nothing in the mint retries or signs out.
- `webSession.ts`: sign-out sends no CSRF token, because it must work against a dead session.
- `webSessionIdentity.ts`: every tab of a site reads the same host-only cookie, so a sibling's heartbeat answer is this tab's own session observed elsewhere, and adopting it is safe. A per-tab session scope would break this. After a newer sign-in owns the cookie, an older sign-out path must not delete it.
- `webSessionFlag.ts`: a site with no sign-in of its own asks the anonymous `/api/features` document's `web_session_probe` only whether to ask; the answer is the credentialed read's `unified_web_session` (cloud#10689). The anonymous read is a plain GET with no cookie and no custom header, so it triggers no CORS preflight. Every failure reads as `false`.
- `ssoRequired.ts`: a workspace accepts only its own organization's SSO sign-in, so the organization an `sso_required` refusal names outranks the one the email domain would discover.

## Consequences

- Account switches and Desktop-hosted sessions never leak a previous identity's credentials, events or workspace. New credential paths must go through `preferDesktopHost` and respect the identity pinning.
- In billing-web, nothing outside `useSignInController` may mint. New
  billing-web mint paths must read the binding live.
- Adding a sign-in path means adding events to the sign-in reducer, not handler
  timing.
- The package session client and the cloud app's `legacyWorkspaceTokenRail.ts` share an error taxonomy and must change together until the cloud app migrates.
- Hosts that load third-party scripts should not enable cross-tab refresh.
- Disabling the scheduler gives valid-on-read behaviour only; hosts that read tokens synchronously need it.
- Moving to per-tab session scoping would require removing heartbeat adoption.
- Adding a custom header to the anonymous features read would add a preflight to every site load.
