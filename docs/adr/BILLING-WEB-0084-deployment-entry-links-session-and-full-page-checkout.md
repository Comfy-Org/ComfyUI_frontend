# ADR-BILLING-WEB-0084: billing-web Deployment, Entry Links, Session and Full-Page Checkout

Date: 2026-12-05

## Status

Accepted

## Context

billing-web (`apps/billing-web`) is one static build served on several
hostnames (ADR-BILLING-WEB-0031). It must talk to the matching Cloud family and
Firebase project, and read rollout flags without showing a customer two
different checkouts. Products open it with an entry link defined by
`@comfyorg/billing-contract` that names an intent, a product, a return target
and usually a workspace (ADR-AUTH-WORKSPACE-0036). It signs customers in on its
own Firebase identity or on the shared web session (ADR-AUTH-SESSION-0037) and
mints a workspace-scoped credential; Firebase listeners, popup flows and entry
links that rebind the workspace race each other.

Its full-page checkout takes real payments. A reload, a return from a
provider's site, a back-forward cache restore, a sibling tab, a 3DS challenge
window and a slow bank can each leave the page showing something the server no
longer agrees with. It reports to Datadog RUM and PostHog alongside the cloud
app, on shared `*.comfy.org` identity, and handles client secrets and emails.

Shared billing core rules are in ADR-BILLING-0083; journey instrumentation is
in ADR-BILLING-CHECKOUT-0031; plan selection stays in host apps per
ADR-BILLING-WEB-0038.

Its decisions were recovered from code comments in the comment purge.

## Decision

### Deployment config

- **Backend family (`env.ts`).** The family comes from the serving hostname,
  the one fact guaranteed to match the deployment. A mismatch is silent and
  total: wrong backend, CORS-blocked, no fallback. Only exact hostnames match,
  because a suffix or substring match would let a lookalike domain claim
  production; a new production hostname requires a code change. An
  unrecognised hostname resolves to `test`. `VITE_BILLING_ENV` is meant for
  what the hostname cannot express, such as staging and preview, but
  `resolveDeployedBillingWebEnv` checks it first: any recognised value wins
  over the hostname, including on a production hostname.
- **Firebase (`firebase.ts`).** The Firebase identity comes only from the Cloud
  origin's `/api/features`, with no build-time fallback. A usable session comes
  only from token exchange at that same origin, so a fallback buys nothing
  during an outage, and a stale baked-in config would fail silently after a
  project rotation.
- **Shared features fetch.** The Stripe key, SSO flag and web-session probe all
  read the same `/api/features` document through account-core, which dedupes
  by origin and timeout. account-core keeps its memo once the document has
  either field, so a retry reuses the resolved fetch and refetches only after a
  real load failure. A new field from `/api/features` must use the same fetch
  options, or it costs a second request.
- **Stripe key timing (`awaitBillingWebStripeKey`,
  `createDeferredStripeChallengePort`).** `useCheckout` captures its challenge
  port once, so the port reads the key only when a challenge needs it. Callers
  that can run before any key exists, such as a challenge recovered on reload,
  await the in-flight resolution instead of reading a snapshot. Ports are
  cached per key, and the comparison and cache write happen with no `await`
  between them, so a newer key always wins. No key reports the challenge
  unavailable.
- **Checkout UI flag (`checkoutUi.ts`).** One answer per user per tab, failures
  included. The memo holds only the most recent user, so signing in as another
  user and back fetches the flag again and can get a different answer. A
  remount (such as a workspace switch) settles to the same variant, so a
  customer never sees the other checkout. The authenticated flag read is
  pinned to the workspace the session already holds, because a target-less
  `ensureFresh` would mint for the personal workspace and remount the view.

### Billing URL contract (`@comfyorg/billing-contract`)

- The entry URL is routing input only. It never carries a token, JWT, provider
  secret, authoritative price, or caller-chosen return URL. A workspace id is a
  requested scope, never an authorization. Embedded versus hosted payment is
  decided by the SDK core, not here.
- `BILLING_CONTRACT_VERSION` lets names change without stranding deployed
  products; renaming a parameter after launch requires a version bump.
- The package stays dependency-free and framework-free so products, the
  billing app and non-Vue hosts share one definition.
- `entryFields.ts` holds one table so the builder and parser cannot drift. The
  exception is `promo`: an unreadable promo code is reported to its field
  instead of refusing the link, because it only prefills a field.
- Every free-form identifier shares a charset narrower than URLs allow, so
  nothing that passes it can carry a path separator, query delimiter or
  percent escape into another URL.
- Return destinations are a closed registry keyed by identifier, resolved per
  environment, so a crafted entry URL cannot make billing an open redirect. A
  target with no confirmed origin in a family stays absent rather than derived
  from a sibling hostname, because an unresolved target fails closed; adding a
  destination requires a confirmed origin for each environment it supports.
  Localhost and desktop return targets are out of scope.
- There are three deployment families (production, staging, test), and a host
  picks its family by origin, not build label: the cloud app's "staging"
  distribution points at `testcloud.comfy.org` and maps to `test`; `staging`
  means `stagingcloud.comfy.org`.
- The return URL's outcome is deliberately coarse. A consumer routes on it but
  reads authoritative state from its own next billing read, and must work when
  the outcome and reference are missing, since a customer can close the tab or
  arrive by bookmark.

### Entry links, routing and scope lifetime

- **Entry errors (`router.ts`, `App.vue`).** A URL the contract does not
  describe is an entry error, never a redirect, because redirecting would hide
  the misdirected link; routes must not redirect on parse failure. The entry is
  parsed before the auth guard, so a bad link explains itself even to a
  signed-out visitor: signing in would not repair it, and an entry error
  outranks the session. The sign-in page keeps the link in `returnTo`. The
  catch-all route only keeps the table total. Full-page checkout and top-up
  links that cannot be read are their route's own 404, which needs the variant
  and therefore a signed-in session.
- **Access.** Only `public` return pages open without a session. `pending` is
  not a session. A restored identity that mints later is carried back by the
  sign-in page's redirect.
- **Planless checkout links.** Only a tab that is already signed in when the
  link is routed, and whose customer has the full-page flag, keeps a planless
  checkout. Everyone else is sent synchronously to plan selection. The tab
  stays unbound until the flag answers, and an answer that arrives after a
  newer navigation does nothing. (Recorded as an amendment to
  ADR-BILLING-WEB-0038 rule 3.)
- **Workspace binding (`workspaceBinding.ts`).** The binding is tab-scoped and
  outlives routes, because the route-scoped entry is overwritten by the app's
  own navigations. It is read from `window.location` at import time, because
  `App` constructs the session client in `setup()` before the router's first
  navigation resolves.
- **Entry state (`billingEntry.ts`).** A module ref, not a store: the app has
  no Pinia, the router guard writes the entry once per navigation, and every
  surface only reads it.
- **Scope lifetime (`BillingShell`).** `App` keys the shell by uid and
  workspace, and the shell's unmount disposes the billing client
  (ADR-PACKAGES-ACCOUNT-UI-0034). A sign-out or a switch can never keep serving
  the previous account's balance, plans or cards. Any new per-account reader
  must live under `BillingShell`.
- **Subscription actions.** Cancel and resubscribe stay disabled until the
  capabilities behind them have been read again, so a second click never acts
  on stale answers.
- **Leaving.** Products open billing in a new tab, so returning means closing
  this tab. A tab the customer opened directly cannot close itself and goes to
  the product URL instead (`returnToHost`). Only a tab that a script opened
  counts down to close. Invoices live in the provider's portal, as in the
  cloud app.

### Sign-in and session ownership

- **Mode decision (`billingWebAuth.ts`).** The mode is decided once per page
  load. Routing never waits for it: until it lands every phase reads
  `pending`, and neither side is initialised. An absent or false probe settles
  it at once. Otherwise the credentialed read decides, bounded by its own
  timeout. It is never cut short, because falling back to this origin's
  Firebase would sign in whoever last signed in here instead of the Cloud
  session user. On the shared session (`unifiedBillingSession.ts`), Firebase is
  touched only after the cookie session reports that there is no session.
- **Sign-in state (`signInState.ts`).** The sign-in page is one union with a
  pure transition, so popup and restore races are decided in one tested place.
  Firebase's restore listener also fires while a popup is open; the in-flight
  attempt owns the outcome then. Adding a sign-in path means adding events to
  the reducer, not handler timing.
- **Minting (`billingWebSession.ts`, `useSignInController`).** The session
  client runs with `autoMint: false`. A warm-up mint would target the workspace
  bound at construction, and the binding can change while the tab is signed
  out, so `useSignInController` is the only mint driver and reads the entry
  binding live at the moment it mints. Nothing else may mint. The client
  publishes the credential before the mint promise resolves, so leaving the
  page is driven by the state transition, not by the caller.
- **Workspace pinning (`billingWebClient.ts`, `onBillingWebEntryWorkspace`).**
  A request runs against the workspace its JWT was minted for. The entry
  binding is read live on every call. A target-less mint resolves the personal
  workspace and would look like the account switching itself, so mints pin the
  workspace the session already holds. When a rebind changes the binding, the
  workspace is re-established immediately, so nothing meant for the new
  workspace is answered for the old one.
- **Credential storage.** The credential cache and the operation pointer live
  in tab-scoped `sessionStorage`. The credential cache is keyed by uid;
  `operationPointerKey` keys the pointer by uid and workspace. Script-readable
  storage is accepted on purpose: an injected script could mint a fresh
  credential from the identity anyway. What limits the damage is the
  credential's short, tab-scoped lifetime, which matches how the Cloud app
  caches it.
- **Refusals.** For `SSO_REQUIRED` while `sso_enabled` is on, the page offers
  the SSO sign-in and signs Firebase out before leaving; otherwise the page
  would restore the refused account on return. A workspace refusal sends the
  customer back to the product to pick another workspace. The refused
  workspace is left off the return link and never swapped for the personal
  one.

### Full-page checkout: reconciliation

- One URL is re-read from the live operation on every mount. Capture never
  renders until reconciliation has answered. A reload, a return from a
  provider, a bfcache restore and a sibling's notice all land on the page the
  server state implies, never on a fresh form over a pending charge.
- Every reconcile run reads the server fresh. A run that a later run overtakes
  drops its answer.
- If the lifecycle refuses a recovery, the result is unknown, not "nothing
  pending". While resolving, the page ends on a screen that claims nothing
  about money; elsewhere it keeps what it has.
- A page restored from the bfcache reconciles. A page that had left for a
  method's own site reloads instead, because the challenge it handed over
  froze and never settles.
- A return from a provider's site goes to the checkout's own URL as a fresh
  mount, never to a result page (`checkoutReturnUrl`). On `ResultView`, nothing
  about the payment travels in the URL. The page recovers the server's pending
  operation first, then the tab's pointer. A `recover` refusal is shown, never
  swallowed, because a customer who may have paid must not be told no payment
  exists. A recovered operation carries no `subscribe` input, so retry goes
  back to the form.
- The lifecycle stops polling an operation the server parked for a human, or a
  success whose credits have not been recorded yet. The "couldn't confirm" and
  "Payment received" screens promise to update, so the page re-reads them
  itself on the parked cadence. A watch whose poll budget ran out also
  re-reads, because a bank debit can take hours.

### Full-page checkout: page states and ownership

- `waiting` is money in flight that this page did not send: no fresh form,
  only the locked rail its quote asks for. `unconfirmed` is money whose outcome
  cannot be learned: no form and no claimed charge. `unavailable` means a
  failed read left the page unable to say whether money is moving.
- An operation parked on a card, or a challenge the bank refused, belongs to
  capture and is not money in flight. The operation stays pending and the next
  Pay resubmits it.
- Attribution decides what a success screen may claim. Only this page's own
  Pay (`started`) may name the plan it quoted when the server reports none.
  `returned`, `followed` and `settled` name a plan only from the server's
  receipt.
- Only the tab that sent a payment shows its verdict. A tab that arrived on the
  money (reload, provider return) or re-opened the challenge counts as the
  sender. A decline in a sibling tab sends other tabs back to a plain form. An
  outcome nobody can vouch for is never a card and never a claim.
- A terminal reached before its operation arrived takes the operation. A later
  read of the same operation replaces it, because the server may since have
  recorded the credits it added.
- A Pay refused because an operation is already pending or settled, one that
  got no answer, or one that was rate-limited becomes `reconciling`: the page
  stays locked and re-reads, and never shows a decline. `unanswered` may have
  moved money; `rate_limited` was refused before any money was taken.
- The attempt keeps the quote the Pay was priced on, because a stale-quote
  answer re-prices the page after money may already have settled. A refused
  quote is never paid again, so a failed mandatory re-quote leaves capture.
- `allowed: false` is shown without its free-text reason. A coded 4xx refusal
  is shown in the server's own words.
- A top-up link is always for sale, so revisiting a top-up this tab already
  saw succeed ends on Already completed.
- **Embedded checkout (`CheckoutView`).** A payment in flight outranks a new
  link that reuses the view; the reprice is deferred until the operation is
  dismissed. The operation the page found before its own subscribe keeps that
  provenance: Pay joins it and never replaces it.

### Full-page checkout: challenge and cancel

- A challenge is pending only when the server says so
  (`authentication_state: requires_action`). An operation parked on a card
  sends neither `action_url` nor `authentication_state`, and a link alone is
  the hosted invoice page.
- The server reports an unconfirmed intent as `processing`, the same as one
  past the bank. This page's own Pay counts as past a challenge only once the
  customer was asked for one. Phase A (challenge) charges nothing and can be
  re-opened. Phase B (processing) cannot be called back. `unknown` claims
  neither.
- A non-card method authenticates on its own site, so the page leaves while it
  pays. `leavesPage` asks Stripe where the next step runs; anything Stripe
  cannot vouch for counts as leaving. An embedded challenge that money is
  waiting on re-opens automatically once per challenge. A hosted page never
  opens without a click, because that would send a customer who just came back
  straight out again.
- Cancel payment is navigation, never an outcome: this page's own Pay returns
  to the form as typed. Cancel is not offered for operations the server never
  cancels (top-ups), or while Stripe's window covers the page; closing that
  window is how the customer cancels. The page then asks the server to drop the
  plan change that the server keeps holding, and a later Pay waits for that
  answer.
- One cancel per challenge. A cancel the server has not settled is asked again
  while the page waits. A read of a canceled operation that lands after the
  cancel says nothing new, because a poll taken before the cancel committed can
  arrive later.
- A challenge the bank refused leaves the operation pending, so that attempt's
  subscribe never resolves. Only the newest Pay's result may settle the page.

### Full-page checkout: what Pay sends

- The quote's identity travels with the charge, so the server charges what the
  customer saw. Only an immediate quote pins `proration_at`.
- A plan change charges the server-side default method and never accepts a new
  card (#18684). The method on file is always the default; no request can name
  another.
- An unanswered, pending, conflicting, rate-limited or 5xx top-up is resent
  unchanged under its idempotency key. Only a definitive answer makes the next
  Pay a new purchase.
- A Pay started before this origin holds its Stripe key goes to the hosted
  invoice, which never returns here.
- Auto top-up with no default card saves the new card for off-session use.

### Promo codes

- The code may change only while the customer is choosing. From the Pay click
  onward, and during a collision re-read, the total the customer consented to
  holds. A code still typed when Pay is clicked is priced first, and that click
  ends there.
- A code carried on the entry URL opens the field typed, never applied. An
  applied code survives a reload or provider return through tab-scoped
  `sessionStorage`, tagged with its checkout. It is never written to a URL.
- The server refuses codes on changes that charge nothing today.

### Summary ledger (`buildSummaryLedger`)

- Every number shown is one the server reported. A slot the quote lacks is left
  out, never derived. The family is the server's too.
- Money rows render only when they reconcile with the total; otherwise the
  total stands alone. Future events render under the total and never in the
  dollar column.
- Credit counts come from the server's whole counts. The rounded `_cents`
  siblings are never converted back. A `plan` discount is already inside the
  item amount and never gets a row.
- A grant smaller than the allowance (a legacy upgrade quoted without a
  proration instant) is dated, not presented as the recurring allowance.
- The keep-subscription consent names the renewal the quote reports, never a
  number computed on the client.
- A top-up's ending lists what was added and paid, never a balance that may be
  stale.

### Cross-tab notices and presentation

- A notice (`operationChannel.ts`) is a nudge, never state. The receiving tab
  re-reads the server, so a forged or stale notice costs at most one read. Only
  operations this page sent are announced, so no tab re-broadcasts what it
  heard. The `storage` fallback fires only when the value changes, so every
  notice is stamped.
- Only the visible pay action carries the submit phase, and the footnote stays
  mounted while empty, so the page has exactly one live region.

### Telemetry

- **Attempts (`createAttemptTelemetry`).** One business attempt at a time: its
  start is reported once, immediately before the command, and at most one
  terminal follows. A press while an attempt is open joins it. A server demand
  for reactivation consent continues the attempt instead of failing it. Only
  an attempt this tab started gets a terminal. For cancel, `failed` means only
  a refusal before any operation exists; after that, the SDK's operation
  events own the outcome. New events go through the attempt and journey
  helpers to keep the one-start, one-terminal invariant.
- **Identity (`billingWebTelemetry.ts`).** PostHog identity lives in a cookie
  that every `*.comfy.org` page shares. The app identifies only when the cookie
  does not already name the user, and signs out only a user who signed in on
  this page, including one the cookie already named, so a visitor never signed
  in here keeps the identity another page set. PostHog stamps
  `$feature/<flag>` only after flags load, so events wait for the load
  (bounded) to stay in the rollout cohort. Exit events are sent after PostHog
  drains its queue on `pagehide`. The RUM user is the opaque uid only.
- **Isolation.** Telemetry must never break the billing flow: sinks and
  `reportBillingWebError` swallow their own failures.
- **RUM scope and scrubbing (`rum.ts`).** Only the three billing hosts report,
  each under its Cloud family, so preview and local builds never reach
  deployed environments. Stripe returns put client secrets in the query, and
  element text can contain the email, so both are scrubbed; new URL parameters
  that carry secrets must be added to the masking lists. RUM ignores
  `beforeSend` writes to an error's causes, so an error with a sensitive cause
  is dropped entirely.

## Consequences

- Every screen that mentions money depends on a server read. Slow or failing
  reads show neutral or locked states, not optimistic ones.
- New page states or events must preserve ownership and attribution. Tests
  should cover sibling-tab, reload and bfcache paths.
- Server behaviours listed here (processing semantics, parked operations,
  cancel settling, promo refusal on zero-charge changes) are dependencies. If
  the server changes them, this ADR must be revisited.
