# ADR-BILLING-CHECKOUT-billing-operations-checkout-and-telemetry: Billing Operations, Checkout, and Checkout Telemetry

Date: 2026-12-05

## Status

Accepted

## Context

Subscribe, resubscribe, cancel, top-up and portal actions issue asynchronous billing operations that settle through Stripe, sometimes in another tab. In the cloud app they run on two transports: the legacy client with `billingOperationStore`, and the SDK rail.

The billing-web full-page checkout (`apps/billing-web`) takes real payments. A reload, a return from a provider's site, a back-forward cache restore, a sibling tab, a 3DS challenge window and a slow bank can each leave the page showing something the server no longer agrees with. billing-web also reports to Datadog RUM and PostHog alongside the cloud app, on shared `*.comfy.org` identity, and handles client secrets and emails.

ADR-BILLING-CHECKOUT-checkout-journey-instrumentation-contract covers journey instrumentation and ADR-AUTH-BILLING-billing-attempt-context-and-workspace-scope the attempt context. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### Billing operations and checkout in the cloud app

#### Rail selection

The rail is read once when an action or dialog starts and held for its whole life, so a flag flip mid-flow never issues on one rail and observes on the other (`useSubscriptionRail`, `useTopupOperation`, `readSubscriptionStatus`).

#### Hosted billing destination

The server chooses where hosted actions open through `hosted_billing_destination`. `stripe` opens the URL the backend returned unchanged. `billing_web` mints a `/v1/<intent>` entry from `@comfyorg/billing-contract`, re-based under the configured billing-web path prefix. Only the exact `billing_web` value routes there; anything else stays on the provider page. The server's `billing_web_url` wins; `VITE_BILLING_WEB_URL` fills in only when the server sends nothing, and an invalid server value does not fall through to it. The environment is classified from the cloud base URL, not `window.location`, because a local frontend talks to a deployed backend; an unparseable URL fails closed. `openHostedBillingTab` is the single opener so the workspace shown is the one billing-web acts on and every return refreshes the same state. A payment taken in billing-web never pushes back, so the tab polls status until it adopts the pending operation for that workspace.

#### Popups and user activation

Code before a hosted-tab open stays synchronous, because an `await` can drop transient user activation in Safari. An open that follows an `await` can be blocked, so a toast offers a click to retry.

#### Operation state and polling (`billingOperationStore`)

- An absent `phase` is no claim, never an implied in-progress.
- Once the server reports a phase blocked on the customer, the operation latches onto the long time budget; the phase moves on while an invoice finalizes and elapsed time counts from the start.
- The slow poll cadence is only for operations waiting on the customer. An operation is parked at once only when the customer can act in this tab; otherwise it backs off for a discovery window matching the backend's PaymentIntent status cache before parking.
- Operations that never charge a card (cancel, downgrade) are never classified as provider declines or offered card recovery.
- A client timeout is this tab giving up, not the server finishing; it does not clear the pending checkout pointer. `reconciliation_needed` is terminal and does.

#### Checkout (`useSubscriptionCheckout`)

- Only `awaiting_payment_method` offers parked recovery; an invoice park needs authentication through `actionUrl` and keeps the confirm action busy because the server refuses a second operation while one is open.
- The checkout stays busy from submit until a terminal step, including the moment between settlement and the success step.
- The mutation lock is owned by one attempt token, so a late `finally` from an earlier attempt cannot release a newer attempt's lock.
- A cancelled plan needs `confirm_reactivation`, which only the reactivation banner can collect honestly; paths without it block instead of sending a request the backend will reject.
- The preview's proration instant is echoed to subscribe so the charge cannot drift while consent is on screen; a fresh preview still checks plan, quantity, credit and period. On drift the fresh preview is installed, which resets consent. Downgrade dialogs receive corrected values in place for the same reason.
- The payment-recovery return refresh is module-scoped so closing checkout while Stripe is open does not drop it.
- Telemetry: `started` is emitted before the awaited call so every failure has a start. Workspace `resubscribe()` is terminal at once; legacy resubscribe succeeds only when a status poll confirms payment, and only for attempts tagged as resubscribe at click. The legacy success event fires only for subscribes the server charged for, because PostHog implements both events and would double count.

#### Workspace billing adapter

- A rejection meaning the state already holds (for example a retry after a lost response) is a success, limited to 4xx; the follow-up resync cannot turn it back into a failure.
- A pending resubscribe (SCA/3DS) waits for its operation instead of reporting success on acceptance.
- Resync reads use `allSettled` so one rejection cannot release the branch while the other read is still in flight.
- The portal never pushes changes back, so the next return to the app re-reads everything it could change.
- Until an operation id exists the adapter reports failure telemetry; after it, the poller does.
- An unknown `pending_billing_op_type` from a newer server still resumes as a subscription, because stranding a customer who cannot reach the payment page is worse than a wrong panel that clears on reload.

#### Downgrade to personal

A null subscription means status has not loaded, so reactivation is assumed required (fail closed). The gate is status readiness, not aggregate `isInitialized`, so a balance or plans failure cannot force reactivation on an active plan.

#### Return refresh and redirects

A Stripe top-up completes in another tab and the balance changes only when the webhook lands, so the balance re-reads on return on a short retry schedule with a bounded number of runs and a watch lifetime. Reconcile and the checkout-operation read after a Stripe redirect run once and are never retried, so they wait for routing instead of skipping. Stripe return parameters, including the client secret, are stripped before the router is created. The renewal invoice link is a bearer URL and never crosses scopes.

#### SDK projections

Generated zod schemas decode int64 as `bigint` while the host types say `number`; a value past 2^53 fails the read as malformed rather than being rounded, so no price is published rounded. The SDK store re-validates `actionUrl` as https at the point it is handed out. Lifecycle telemetry stands in for the poller only on operations this tab reattached to; a caller's own `started` is kept and the lifecycle's terminal always forwarded. A recovered operation with a different id than requested means the caller's pointer is stale. The payment-method list is invalidated when the portal URL is handed out.

#### Checkout journey

One journey record holds the frozen entry context and server-assigned arm, shared by both rails and preserved across reload. An absent flag is `unavailable`, never `control`. A journey binds to exactly one operation; another rail holding the slot gets no journey rather than a foreign one. An in-memory mirror is the source of truth within a session when storage fails, and a failed write suppresses rehydrating the stale persisted record. Persisted records are validated so a non-finite timestamp or a bad id cannot be replayed.

#### Top-up responses

A synchronous `failed` is a declined charge; `pending` is reported by the poller. `SUBSCRIPTION_CHANGE_IN_PROGRESS` means the previous purchase is still open, not a failure. Completion telemetry runs even when a route flip supersedes the usage-log load.

### The full-page checkout never claims money the server has not confirmed

#### Reconciliation (`useFullPageCheckout`, `checkoutPage.ts`)

- One URL is re-read from the live operation on every mount. Capture never
  renders until reconciliation has answered. A reload, a return from a provider,
  a bfcache restore and a sibling's notice all land on the page the server
  state implies, never on a fresh form over a pending charge.
- Every reconcile run reads the server fresh. A run that a later run overtakes
  drops its answer.
- If the lifecycle refuses a recovery, the result is unknown, not "nothing
  pending". While resolving, the page ends on a screen that claims nothing about
  money. Elsewhere it keeps what it has.
- A page restored from the bfcache reconciles. A page that had left for a
  method's own site reloads instead, because the challenge it handed over froze
  and never settles.
- A return from a provider's site goes to the checkout's own URL as a fresh
  mount, never to a result page (`checkoutReturnUrl`). On `ResultView`, nothing
  about the payment travels in the URL. The page recovers the server's pending
  operation first, then the tab's pointer. A `recover` refusal is shown, never
  swallowed, because a customer who may have paid must not be told no payment
  exists. A recovered operation carries no `subscribe` input, so retry goes back
  to the form.
- The lifecycle stops polling an operation the server parked for a human, or a
  success whose credits have not been recorded yet. The "couldn't confirm" and
  "Payment received" screens promise to update, so the page re-reads them itself
  on the parked cadence. A watch whose poll budget ran out also re-reads,
  because a bank debit can take hours.

#### Page states and ownership (`CheckoutPage`, `Attribution`, `ownsVerdict`)

- `waiting` is money in flight that this page did not send: no fresh form, only
  the locked rail its quote asks for. `unconfirmed` is money whose outcome
  cannot be learned: no form and no claimed charge. `unavailable` means a
  failed read left the page unable to say whether money is moving.
- An operation parked on a card, or a challenge the bank refused, belongs to
  capture and is not money in flight. The operation stays pending and the next
  Pay resubmits it.
- Attribution decides what a success screen may claim. Only this page's own Pay
  (`started`) may name the plan it quoted when the server reports none.
  `returned`, `followed` and `settled` name a plan only from the server's
  receipt.
- Only the tab that sent a payment shows its verdict. A tab that arrived on the
  money (reload, provider return) or re-opened the challenge counts as the
  sender. A decline in a sibling tab sends other tabs back to a plain form. An
  outcome nobody can vouch for is never a card and never a claim.
- A terminal reached before its operation arrived takes the operation. A later
  read of the same operation replaces it, because the server may since have
  recorded the credits it added.
- A Pay refused because an operation is already pending or settled, or one that
  got no answer, or one that was rate-limited, becomes `reconciling`: the page
  stays locked and re-reads, and never shows a decline. `unanswered` may have
  moved money. `rate_limited` was refused before any money was taken.
- The attempt keeps the quote the Pay was priced on, because a stale-quote
  answer re-prices the page after money may already have settled. A refused
  quote is never paid again, so a failed mandatory re-quote leaves capture.
- `allowed: false` is shown without its free-text reason. A coded 4xx refusal is
  shown in the server's own words.
- A top-up link is always for sale, so revisiting a top-up this tab already saw
  succeed ends on Already completed.

#### Challenge and cancel (`submitPhaseOf`, `cancelPayment`, `challengeToReopen`)

- A challenge is pending only when the server says so
  (`authentication_state: requires_action`). An operation parked on a card sends
  neither `action_url` nor `authentication_state`, and a link alone is the
  hosted invoice page.
- The server reports an unconfirmed intent as `processing`, the same as one past
  the bank. This page's own Pay counts as past a challenge only once the
  customer was asked for one. Phase A (challenge) charges nothing and can be
  re-opened. Phase B (processing) cannot be called back. `unknown` claims
  neither.
- A non-card method authenticates on its own site, so the page leaves while it
  pays. `leavesPage` asks Stripe where the next step runs. Anything Stripe cannot
  vouch for counts as leaving. An embedded challenge that money is waiting on
  re-opens automatically once per challenge. A hosted page never opens without
  a click, because that would send a customer who just came back straight out
  again.
- Cancel payment is navigation, never an outcome: this page's own Pay returns to
  the form as typed. Cancel is not offered for operations the server never
  cancels (top-ups), or while Stripe's window covers the page. Closing that
  window is how the customer cancels. The page then asks the server to drop the
  plan change that the server keeps holding, and a later Pay waits for that
  answer.
- One cancel per challenge. A cancel the server has not settled is asked again
  while the page waits. A read of a canceled operation that lands after the
  cancel says nothing new, because a poll taken before the cancel committed can
  arrive later.
- A challenge the bank refused leaves the operation pending, so that attempt's
  subscribe never resolves. Only the newest Pay's result may settle the page.

#### What Pay sends (`buildSubscribeRequest`, `topupRequest.ts`)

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

#### Promo codes (`promoEntry.ts`, `promoMemory.ts`)

- The code may change only while the customer is choosing. From the Pay click
  onward, and during a collision re-read, the total the customer consented to
  holds. A code still typed when Pay is clicked is priced first, and that click
  ends there.
- A code carried on the entry URL opens the field typed, never applied. An
  applied code survives a reload or provider return through tab-scoped
  `sessionStorage`, tagged with its checkout. It is never written to a URL.
- The server refuses codes on changes that charge nothing today.

#### Summary ledger (`buildSummaryLedger`)

- Every number shown is one the server reported. A slot the quote lacks is left
  out, never derived. The family is the server's too.
- Money rows render only when they reconcile with the total. Otherwise the total
  stands alone. Future events render under the total and never in the dollar
  column.
- Credit counts come from the server's whole counts. The rounded `_cents`
  siblings are never converted back. A `plan` discount is already inside the
  item amount and never gets a row.
- A grant smaller than the allowance (a legacy upgrade quoted without a
  proration instant) is dated, not presented as the recurring allowance.
- The keep-subscription consent names the renewal the quote reports, never a
  number computed on the client.
- A top-up's ending lists what was added and paid, never a balance that may be
  stale.

#### Cross-tab notices (`operationChannel.ts`)

A notice is a nudge, never state. The receiving tab re-reads the server, so a
forged or stale notice costs at most one read. Only operations this page sent
are announced, so no tab re-broadcasts what it heard. The `storage` fallback
fires only when the value changes, so every notice is stamped.

#### Embedded checkout (`CheckoutView`)

A payment in flight outranks a new link that reuses the view. The reprice is
deferred until the operation is dismissed. The operation the page found before
its own subscribe keeps that provenance: Pay joins it and never replaces it.

#### Presentation

Only the visible pay action carries the submit phase, and the footnote stays
mounted while empty, so the page has exactly one live region. Only a tab that a
script opened can close itself, so only that tab counts down to close. The
invalid-consent red is the destructive palette step nearest Figma's `#f87171`.

### billing-web telemetry identity, attempts, and privacy

- **Journey (`useCheckoutJourney`).** billing-web reports the same phases as the
  cloud app, so the funnel can be compared per surface. It continues the
  `correlation_id` the entry link carries, and mints an id only when the link
  has none. Promo telemetry reports the result and whether the link carried the
  code, never the code itself.
- **Attempts (`createAttemptTelemetry`).** One business attempt at a time: its
  start is reported once, immediately before the command, and at most one
  terminal follows. A press while an attempt is open joins it. A server demand
  for reactivation consent continues the attempt instead of failing it. Only an
  attempt this tab started gets a terminal. For cancel, `failed` means only a
  refusal before any operation exists. After that, the SDK's operation events
  own the outcome.
- **Identity (`billingWebTelemetry.ts`).** PostHog identity lives in a cookie
  that every `*.comfy.org` page shares. The app identifies only when the cookie
  does not already name the user, and signs out only a user who signed in on
  this page, including one the cookie already named, so a visitor never signed
  in here keeps the identity another page set.
  PostHog stamps `$feature/<flag>` only after flags load, so events wait for the
  load (bounded) to stay in the rollout cohort. Exit events are sent after
  PostHog drains its queue on `pagehide`. The RUM user is the opaque uid only.
- **Isolation.** Telemetry must never break the billing flow: sinks and
  `reportBillingWebError` swallow their own failures.
- **RUM scope and scrubbing (`rum.ts`).** Only the three billing hosts report,
  each under its Cloud family, so preview and local builds never reach deployed
  environments. Stripe returns put client secrets in the query, and element
  text can contain the email, so both are scrubbed. RUM ignores `beforeSend`
  writes to an error's causes, so an error with a sensitive cause is dropped
  entirely.

## Consequences

- Billing changes must keep operation ownership single (one rail, one poller, one journey binding) and keep server phases authoritative. Retiring the legacy client removes the dual-rail parts of this record.
- Every screen that mentions money depends on a server read. Slow or failing
  reads show neutral or locked states, not optimistic ones.
- New page states or events must preserve ownership and attribution. Tests
  should cover sibling-tab, reload and bfcache paths.
- Server behaviours listed here (processing semantics, parked operations, cancel
  settling, promo refusal on zero-charge changes) are dependencies. If the
  server changes them, this ADR must be revisited.
- New events must go through the attempt and journey helpers to keep the
  one-start, one-terminal invariant.
- New URL parameters that carry secrets must be added to the masking lists.
