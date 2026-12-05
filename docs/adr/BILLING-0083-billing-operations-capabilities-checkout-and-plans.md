# ADR-BILLING-0083: Billing Operations, Capabilities, Checkout and Plans

Date: 2026-12-05

## Status

Accepted

## Context

`@comfyorg/account-core/billing` is the framework-free billing core shared by
the cloud app, billing-web and other hosts. Its transport, error codes and
readers (capabilities, credits, plans, payment methods, events, status) encode
rules about scope, retries and server facts that the types do not show. Every
billing command (subscribe, resubscribe, cancel, top-up) issues a server
operation identified by `billing_op_id` and observes it to a terminal state,
possibly across reloads, tab switches and workspace changes, and settling
through Stripe, sometimes in another tab. In the cloud app these commands run
on two rails: the legacy client with `billingOperationStore`, and the SDK rail,
whose lifecycle was ported from that store. The core also ships the copy keys
and state projections that hosts render, so every host shows the same states.

Billing surfaces (pricing table, subscription panel, banners, credits tile,
members panel) classify the served plan and decide what to show and offer.
ADR-API-SERVER-FACTS-0042 says server facts are rendered, not derived; the plan
section below records where classification still happens on the client and
why.

Related records: ADR-BILLING-0049 (billing and workspace ownership),
ADR-AUTH-BILLING-0014 (attempt context), ADR-BILLING-CHECKOUT-0031 (journey
instrumentation), ADR-PACKAGES-ACCOUNT-UI-0034 (payment views),
ADR-BILLING-WEB-0031 and ADR-BILLING-WEB-0038 (hosted billing),
ADR-BILLING-WEB-0084 (billing-web's own rules), ADR-AUTHENTICATION-0082 (the
re-mint rule the transport shares). The Agent panel's credit-exhaustion
paywall is recorded in ADR-AGENT-PANEL-0079.

Its decisions were recovered from code comments in the comment purge.

## Decision

### Contracts and error codes

- `billingContracts.ts` is dependency-neutral: the transport and the typed
  operations depend on it, never on each other.
- Failures are coded results, never thrown errors, and codes carry no text;
  copy belongs to the core and is localized by the host.
- `BillingErrorCode` buckets mirror what the cloud app's callers distinguish.
  `REQUEST_FAILED` is the single transient bucket for 5xx, network failure,
  abort and timeout, as `TOKEN_EXCHANGE_FAILED` is for the session.
- `CONFLICT` is a business-level 409 only; a missing customer self-heals and
  never surfaces as `CONFLICT`.
- `OPERATION_ALREADY_PENDING` refuses rather than joins a pending operation the
  caller did not issue (see the lifecycle rules).
- `serverCode` is branded: only `readBillingErrorCode` mints one,
  `matchesServerCode` compares it, and `unwrapServerCode` is the single
  widening for a host's error store. It is never rendered.
- `serverMessage` is the customer-facing sentence the server wrote; a host may
  show it as the legacy client does, and nothing in the core branches on it.
- A 401 the transport re-minted and retried is a real refusal. A 401 left alone
  because the write had no idempotency key joins `REQUEST_FAILED`, because the
  next attempt mints a fresh token. A 401 on a transport that holds no
  credential (`authenticationNotRenewable`) is `NOT_AUTHENTICATED`, because
  `ACCESS_DENIED` tells the user not to try again.
- Generated schemas decode int64 as `bigint` while the generated and host types
  say `number`; billing amounts and credit counts are read as safe integers,
  and a value past 2^53 fails the read as malformed rather than being rounded,
  so no price is published rounded.
- Strings in a plan-change quote (`discounts[]`, `promotion`) are product copy
  to render, not machine identifiers to match.

### Transport

- The transport returns any HTTP status as `ok`; only a failure with no
  response is an error, so status-to-code mapping lives in one place.
- The session transport shares the re-mint-once, retry-once rule of the cloud
  app's `remintRetry` (ADR-AUTHENTICATION-0082) with two deliberate
  differences. A GET is always eligible for the retry, but a write is eligible
  only with an idempotency key, not merely a replayable body, because a write
  the backend does not deduplicate must never be replayed. And scope comes from
  the minted credential, so a response that arrives after a workspace switch
  or sign-out is `SUPERSEDED`. The shared part changes together, and the
  differences are kept, until the cloud app consumes the package transport.
- An idempotency key both lets the backend deduplicate a write and makes the
  401 retry safe.
- The credentialed transport (BFF or cookie host) never holds a credential, so
  it never retries a 401. Without a web session it sends no CSRF header; the
  JSON content type makes every request non-simple, so cross-site callers must
  pass a preflight. That protection depends on the cookie's `SameSite` and the
  backend CORS allowlist, which this code does not enforce, so hosts using it
  must keep both in place; sending a CORS-simple request from it removes the
  protection. With a web session, a `csrf_invalid` refusal is retried once
  after re-reading the session, only for the same user, because the server
  refused before acting.
- An undefined scope from a scope source means the scope is gone (sign-out or
  teardown), not "still minting", so it supersedes the response.
- The browser's `fetch` refuses any receiver but its own global
  (`Illegal invocation`); it is always called detached. happy-dom does not
  enforce this, so the tests use a fake that does.
- `X-Capability-Revision` is absent whenever CORS is bypassed (local desktop
  origins), so a missing header means "no revision reported", never
  "invalidate".
- **Scope port.** The core needs only user, workspace, role and change
  notifications. A browser host adapts its session client with
  `sessionBillingScopeSource`; a host whose credentials live server-side reads
  scope from its bootstrap payload and never hands the core a session client.

### Scoped reads

- Every read captures the scope, issues a validated request, and refuses to
  attribute the answer to a scope that has since taken over: showing one
  workspace's billing under another's name is worse than showing nothing. A
  new billing read gets scope fencing, request sharing and publish rules by
  building on `createScopedReader` and must not reimplement them.
- One in-flight request per scope and route. The resolved route is part of the
  key so callers asking for different pages each get their own answer; one
  slot is enough for a feed read one page at a time.
- The shared request carries no caller signal and is bounded by its own
  timeout; each caller's signal releases only that caller, matching
  `SessionClient.ensureFresh`. A signal already aborted before joining is
  handled up front, because an `abort` listener never fires for it.
- An `ACCESS_DENIED` that predates a host-reported fence does not clear the
  published snapshot.
- Credits, plans and payment methods always request: none declares a lifetime,
  so the cache exists to survive a failure, not to skip a read. Balances stay
  in micros; formatting belongs to the view layer with the locale.
- The events read reports the page the server says it served, because the
  endpoint clamps a page past the end.
- The usage log drops its rows when a read is superseded, because a switch
  between workspaces on the same billing mode does not remount the table.

### Capability snapshot and freshness

Core (`capabilities.ts`, `capabilityDenials.ts`):

- The SDK never derives a capability; it decodes and caches what the server
  resolved, per scope.
- Freshness is pull-based: the snapshot carries `freshUntil`, and timers,
  visibility gating and retry backoff belong to the view layer.
- A remaining lifetime under 5 s means client and server clocks disagree, so
  the fixed 60 s interval is used; lifetimes over one hour are capped for a
  lagging clock.
- `revision` is read as a number because the server bounds it to the
  JavaScript-safe range.
- A read's own revision is never fed back to `invalidate`: the response echoes
  the header it was built with, and republishing it would refetch forever.
- A read that was in flight when a mutation reported a revision is treated as
  stale, because the server mints the revision at serialization, not at read
  time. The view refetches it after it settles, so the refetch is not deduped
  onto the stale request and cannot loop.
- `rolloutDefaultsApplied` values are rollout guidance, not evidence a write
  will succeed.
- Denial reasons are decoded leniently as strings into an open record: a strict
  enum would make the whole capabilities read malformed the first time the
  server adds a reason. Presence implies refusal; absence implies nothing.
  `not_a_member` is unreachable through ingest but kept because billing-api
  can still emit it.

View (`useBillingCapabilities`):

- Expiry is pushed by a timer, because a computed cannot depend on wall-clock
  time. The timer runs only while the document is visible; returning to the
  tab is itself a refresh trigger.
- Outage retries back off exponentially with jitter, so sessions failing
  together do not retry in lockstep, and only the first failure of a stretch
  is reported. A read superseded by an SDK scope switch retries on the outage
  timer without reporting.
- Revalidating the same scope keeps the previous snapshot readable so
  affordances do not flicker; a scope change resets it.
- A transient failure keeps the last good snapshot; a denial replaces it,
  because it is the server's answer about this actor.
- A revalidation bypasses the SDK cache; the first read for a scope uses what
  the SDK already holds.
- Any new capability consumer inherits these rules and must not add its own
  polling.

### Operation lifecycle

- The lifecycle adopts a `billing_op_id`, observes it to a terminal state, and
  reattaches after a reload, focus or return; it never creates a replacement
  operation. Commands only issue the request; a new billing command must issue
  through `lifecycle.begin`.
- It is framework-free: it never opens a URL, drives a provider challenge, or
  listens to a document. The host renders `actionUrl`/`challenge`, performs the
  effect, and reports back through `reportChallenge*` and `wake`.
- Cadence, budgets, the parked-on-customer rules and challenge echo
  suppression match the cloud app's `billingOperationStore`, so a consumer
  moving onto the SDK keeps the same request rate and give-up points. Changing
  them on one rail without the other diverges them; change both or migrate the
  legacy rail first.
- Before every start the status read comes first: a second charge is never
  issued over one the server is still settling. If the status read fails, the
  pointer is the only evidence left, and observing it costs a poll while
  reissuing could cost a charge.
- A pending operation of the same kind that this caller did not issue is
  declined, not joined, because the status names no plan and joining would
  report someone else's outcome as this caller's success. The exception is a
  checkout this tab watches that is parked on a card: the server keeps no link
  to it and a resubmit is how it resumes.
- Role is part of the scope, so a demotion mid-payment supersedes observation.
  The pointer key omits role so `recover` finds the charge again under the new
  role; the operation belongs to (user, workspace). When the tab leaves a
  scope, the pointer stays under that scope's key so a return recovers rather
  than reissues.
- One poll per record at a time; a wake mid-poll joins it. Polls are bound to
  the record, not the id, so an id re-adopted after supersession starts its
  own observation.
- An id is observed afresh once the tab stops learning about it (budget
  exhausted or scope left). One parked for reconciliation, or a success whose
  credits are still landing, is re-observed only for a caller reading settled
  operations.
- A resumed operation with no served link is announced by its first status, not
  before, so a checkout parked on a card is not announced as processing for a
  poll.
- A completed challenge is read back at once. A failed challenge is not a
  verdict on the payment, since the server may have seen it succeed, so
  observation continues on the capped short cadence and reaches the parked
  cadence only through the actionless-wait rule.
- An absent `phase` is no claim, never an implied in-progress.
- Operations that never charge a card (cancel, downgrade) are never classified
  as provider declines or offered card recovery.
- A recovered operation with a different id than requested means the caller's
  pointer is stale.

### Polling policy

- An operation counts as parked only while the customer can act in this tab,
  because the server can report a blocked phase and a client secret before its
  cached `authentication_state` catches up. A parked operation is polled every
  30 s. An actionless blocked wait backs off over 60 s, which is 20 turns of
  the backend's 3 s PaymentIntent status cache, before parking.
- A subscription may take up to five minutes to discover that it needs the
  customer. Once the server reports a phase blocked on the customer, the
  operation latches onto the long budget of 23 hours, because a bank challenge
  may idle for hours; the phase moves on while an invoice finalizes and elapsed
  time counts from the start.

### Operation state, challenges and pointer

- `completed` and `failed` challenge statuses are this tab's verdicts and
  outrank a server echo of the same client secret, so the UI neither flaps back
  to "verify" nor reopens the pay step.
- A link echoed while this tab's completed challenge is still processing is
  suppressed. A checkout waiting on a card keeps the link a resubmit reissued,
  because the server stores none for that phase.
- The challenge driver sees only the host's `handleNextAction`; no provider SDK
  is imported. Its "unmoved intent" list is a denylist so an unknown status
  reports as completed and the next poll corrects it.
- Presentation routing fails toward hosted, which works on every rail. Only the
  workspace Stripe rail exposes payment intents to the client, so only it can
  be embedded.
- The pointer lives in host-supplied tab-local storage (`sessionStorage` in a
  browser), keyed by scope, so a reload reattaches and a workspace switch
  neither reads nor clears another workspace's operation. Hosts must supply
  it; without it nothing is recovered. A client-side timeout is this tab giving
  up, not the server finishing, so it keeps the pointer (bank authentication
  can stay pending for hours). A failure or `reconciliation_needed` is
  terminal and clears it; success clears it unless the store retains settled
  pointers.

### Commands

- No command decides for the server whether a transition is allowed
  (`packages/account-core/docs/billing-command-eligibility.md`). A server code
  is trusted as state only from a 4xx; a 5xx echoing it is an upstream
  failure.
- `previewSubscribe` and `saveAutoTopUp` send no idempotency key, so a stale
  token surfaces as a reported failure rather than a replay.
- The hosted top-up checkout has no operation to observe: the purchase happens
  on the provider page and credits land through a webhook, so it resolves as
  soon as the session exists and completion is learned from the host's return
  plus a balance watch. The SDK never fabricates an operation id.
- The balance watch waits 0, 2, 5, 10 and 20 s before successive reads, each
  gap counted from the previous read, because the webhook usually lands just
  after the return; it has a bounded number of runs and a watch lifetime. Past
  the run cap a wake still reads once, because the return after the real
  payment must always read.
- Cloud honours a scoped-session bearer for an operation outcome read for a
  while after the session expires, so `readOperationOutcome` sends that bearer
  alone without cookies.
- A synchronous top-up `failed` is a declined charge; `pending` is reported by
  the poller. `SUBSCRIPTION_CHANGE_IN_PROGRESS` means the previous purchase is
  still open, not a failure. Completion telemetry runs even when a route flip
  supersedes the usage-log load.

### Cloud app rails and checkout

- **Rail selection.** The rail is read once when an action or dialog starts and
  held for its whole life, so a flag flip mid-flow never issues on one rail and
  observes on the other (`useSubscriptionRail`, `useTopupOperation`,
  `readSubscriptionStatus`).
- **Popups.** Code before a hosted-tab open stays synchronous, because an
  `await` can drop transient user activation in Safari. An open that follows
  an `await` can be blocked, so a toast offers a click to retry.
- **Checkout busy state (`useSubscriptionCheckout`).** Only
  `awaiting_payment_method` offers parked recovery; an invoice park needs
  authentication through `actionUrl` and keeps the confirm action busy because
  the server refuses a second operation while one is open. The checkout stays
  busy from submit until a terminal step, including the moment between
  settlement and the success step. The mutation lock is owned by one attempt
  token, so a late `finally` from an earlier attempt cannot release a newer
  attempt's lock.
- **Reactivation.** A cancelled plan needs `confirm_reactivation`, which only
  the reactivation banner can collect honestly; paths without it block instead
  of sending a request the backend will reject. When a cancelled plan is
  resumed by a change, the backend requires explicit confirmation of the
  charge; if the dialog's amount or status is corrected in place, the typed
  acknowledgment resets, because it was given for a charge the user no longer
  sees.
- **Price drift.** The preview's proration instant is echoed to subscribe so
  the charge cannot drift while consent is on screen; a fresh preview still
  checks plan, quantity, credit and period. On drift the fresh preview is
  installed, which resets consent. Downgrade dialogs receive corrected values
  in place for the same reason.
- The payment-recovery return refresh is module-scoped so closing checkout
  while Stripe is open does not drop it.
- **Checkout telemetry.** `started` is emitted before the awaited call so every
  failure has a start. Workspace `resubscribe()` is terminal at once; legacy
  resubscribe succeeds only when a status poll confirms payment, and only for
  attempts tagged as resubscribe at click. The legacy success event fires only
  for subscribes the server charged for, because PostHog implements both
  events and would double count. Until an operation id exists the adapter
  reports failure telemetry; after it, the poller does. On the SDK rail,
  lifecycle telemetry stands in for the poller only on operations this tab
  reattached to; a caller's own `started` is kept and the lifecycle's terminal
  always forwarded.
- **Workspace billing adapter.** A rejection meaning the state already holds
  (for example a retry after a lost response) is a success, limited to 4xx;
  the follow-up resync cannot turn it back into a failure. A pending
  resubscribe (SCA/3DS) waits for its operation instead of reporting success on
  acceptance. Resync reads use `allSettled` so one rejection cannot release the
  branch while the other read is still in flight. An unknown
  `pending_billing_op_type` from a newer server still resumes as a
  subscription, because stranding a customer who cannot reach the payment page
  is worse than a wrong panel that clears on reload.
- **Portal.** The portal never pushes changes back, so the next return to the
  app re-reads everything it could change. The payment-method list is
  invalidated when the portal URL is handed out. Invoice history lives in
  Stripe by design; the Invoices tab shows the upcoming charge and links out,
  hiding the amount while paused.
- **Downgrade to personal.** A null subscription means status has not loaded,
  so reactivation is assumed required (fail closed). The gate is status
  readiness, not aggregate `isInitialized`, so a balance or plans failure
  cannot force reactivation on an active plan.
- **Return refresh and redirects.** A Stripe top-up completes in another tab
  and the balance changes only when the webhook lands, so the balance re-reads
  on return on the balance-watch schedule. Reconcile and the
  checkout-operation read after a Stripe redirect run once and are never
  retried, so they wait for routing instead of skipping. Stripe return
  parameters, including the client secret, are stripped before the router is
  created. The renewal invoice link is a bearer URL and never crosses scopes.
- The SDK store re-validates `actionUrl` as https at the point it is handed
  out.
- A top-up parked with no link explains the wait instead of offering a restart
  the server would refuse, and leaving it keeps the pending-top-up marker so
  the balance refreshes on return.

### Copy and payment projection

- The core owns one English copy table per surface, and hosts translate it by
  key; `{support}` marks where the support link renders. A host may override
  any payment copy key except the "nothing was charged" safety line, which only
  the projection's `noChargeConfirmed` may unlock.
- The eight public payment states are a pure projection of one lifecycle
  operation. The host reports only where it is when no operation exists and
  never advances the machine. A server verdict outranks anything the host
  reports, so a customer who backs out after the charge went through still
  sees success, and a challenge this tab completed is not offered again while
  the server settles. Every rendered string comes from the approved copy
  table; nothing the server or payment provider wrote reaches the screen. A
  new payment state needs its copy key.
- **Add credits dialog.** The `opening` step records whether a browser tab was
  reserved inside the click, because pop-up blockers only allow tabs opened
  during the gesture. Without a reserved tab the checkout session is still
  created and offered as a plain link. When the checkout URL is single-use, it
  is omitted from state and requested again from the blocked step's own click.

### Plan classification and presentation

- **Capabilities decide lifecycle actions.** Reactivate, cancel and catalog
  actions follow the server capabilities alone; billing-api
  `hideLifecycleCapabilities` closes them for sales-managed tiers and the
  client adds no guard on top, except that `canCancelPlan` also hides cancel
  on the free tier and, on the legacy billing path, still checks lifecycle
  permission, subscription state and the sales-managed tier itself. In
  `UnifiedPricingTable` each catalog asks whether any billing write reaching
  it is permitted, because mapping cards to single capabilities would be
  client policy the response gives no basis for. An unresolved capability
  snapshot is not a denial: the CTA stays live and the checkout endpoint
  answers. Whether a card is the current plan describes the card, not
  permission, so it stays a client check. An ended subscription still reports
  its slug, tier and credit stop, so it is buyable again and its stop is not
  proof of something to resume.
- **Tiers (`tierPricing`).** TEAM and ENTERPRISE have no personal catalog key:
  TEAM is workspace-level, ENTERPRISE is sales-managed. Tier is unvalidated
  backend JSON; membership is tested with `typeof` and own-property checks, so
  non-strings and prototype keys (`constructor`, `toString`) map to null, and a
  new ingest tier maps to null instead of breaking the build. An unrecognized
  or missing tier is sales-managed and borrows no price, benefit or self-serve
  claim; strict `ENTERPRISE` drives Enterprise wording only, and unknown tiers
  keep the sales route with plan-neutral wording. New plan kinds fail closed to
  the sales presentation until the client knows them. An Enterprise scheduled
  change has only its slug as a signal, so `isEnterprisePlanSlug` exists for
  that path; everywhere else compare the tier. The pricing footnote and the
  ended-plan Contact sales share one Enterprise destination. Plan identifiers
  arrive uppercase from comfy-api and lowercase from cloud, so labels
  normalize case. Annual plans grant the year's credits up front, so a yearly
  cycle shows the year total.
- **Team plan identity (`useBillingContext`).** Legacy per-member team plans
  use a `team-` slug; per-credit plans use `team_per_credit_` and carry a
  credit stop. The hyphen alone separates them, so a new subscription is never
  misrouted before its stop is populated. `isTeamPlan` does not depend on an
  active subscription: paused and payment-failed plans report
  `is_active=false`, which is when banners most need to know it is a team
  plan. The switcher's subscribed flag ignores a null subscription, which only
  means not loaded yet.
- **Team pricing.** Credit-stop prices are per-month figures for both cycles;
  `price_cents` is the authoritative charge and `stop_usd` only names the rung.
  A subscribed stop missing from the ladder means stale data, so pricing warns
  and falls back rather than misprice. The yearly discount tiers are
  0/5/10/15/20%; monthly halves them (PRD: GA Team Billing), so only the
  yearly figure is stored.
- **Ended and cancelled plans.** Only an ended plan freezes member management;
  a cancel-scheduled plan stays active until `cancel_at` and the backend
  allows seat adds throughout. A terminal plan is `subscription_status: ended`
  or a cancelled row whose access has closed, which stale payloads can still
  carry; the treatment is keyed on subscription shape, not seats, because an
  ended plan's `max_seats` collapses to 1. The ended-team treatment needs a
  known signal (the team classifier or a sales-managed tier); a tierless
  terminal payload is treated as a lapsed personal plan, which the upgrade
  banner owns. An ended Team plan keeps its inactive treatment so billing,
  invoices and reactivation stay reachable. The never-subscribed upsell is
  Cloud-only; Local keeps top-up instead. An ended sales-managed plan keeps
  showing its prepaid balance, because the note beside it says the credits
  return when the plan is restored. Nothing about cancellation is latched: if
  a webhook outage clears `cancel_at`, the UI follows the data.
- **Enterprise end dates.** An Enterprise `cancel_at` is an agreed end date
  (pilot term or sales cancellation); the two cannot be told apart and are
  rendered the same: quiet until a two-week window, then a muted ending
  notice, never a Reactivate action and never a "Renews on" row, because
  Enterprise bills yearly upfront and an end-dated contract will not renew.
  Enterprise payment and credit lifecycles go through sales, so out-of-credits
  never applies. Enterprise and unknown tiers have no billing-notice audience.
- **Credits display.** A paid plan with no reported duration shows no
  allowance total rather than guessing monthly; Free has no duration and
  Founders Edition is a fixed monthly grant. Depletion needs only the
  remaining allowance. The allowance bar is Cloud-only.

## Consequences

- Billing changes must keep operation ownership single (one rail, one poller,
  one journey binding) and keep server phases authoritative. Retiring the
  legacy client removes the dual-rail parts of this record.
- Under failure the capability snapshot can be stale: it may still permit an
  action the server now denies until a read succeeds.
- Hosts that open checkout outside a click must expect the link fallback.
- Client-side plan classification listed here should shrink as the server
  serves the facts directly.
