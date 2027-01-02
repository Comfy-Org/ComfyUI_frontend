# ADR-BILLING-billing-core-operations-presentation-and-agent-paywall: Billing Core Transport, Operations, Presentation, and Agent Paywall

Date: 2026-12-05

## Status

Accepted

## Context

`@comfyorg/account-core/billing` is the framework-free billing core shared by the cloud app, billing-web and other hosts. Its transport, error codes and readers (capabilities, credits, plans, payment methods, events, status) encode rules about scope, retries and server facts that are not visible from the types alone. Every billing command (subscribe, resubscribe, cancel, top-up) issues a server operation identified by `billing_op_id` and observes it to a terminal state, possibly across reloads, tab switches and workspace changes; the lifecycle was ported from the cloud app's `billingOperationStore`. The core also ships the copy keys and state projections that hosts render for top-ups and checkouts, so every host shows the same states.

In the app, the Agent panel shows two paywall surfaces when credits run out: an inline card from a refused turn and a standing card driven by the funds signal.

These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### Transport, error contract and scoped reads

#### Contracts and error codes (`billingContracts.ts`, `httpStatus.ts`, `billingErrorBody.ts`)

- `billingContracts.ts` is dependency-neutral, like `sessionContracts.ts`: the transport and the typed operations depend on it, never on each other.
- Failures are coded results, never thrown errors, and codes carry no text; copy belongs to the core and is localized by the host.
- `BillingErrorCode` buckets mirror what the cloud app's callers distinguish. `REQUEST_FAILED` is the single transient bucket for 5xx, network failure, abort and timeout, as `TOKEN_EXCHANGE_FAILED` is for the session.
- `CONFLICT` is a business-level 409 only; a missing customer self-heals and never surfaces as `CONFLICT`.
- `OPERATION_ALREADY_PENDING` refuses rather than joins a pending operation the caller did not issue, because the status response names no plan and joining would report someone else's outcome as this caller's success.
- `serverCode` is branded: only `readBillingErrorCode` mints one, `matchesServerCode` compares it, and `unwrapServerCode` is the single widening for a host's error store. It is never rendered.
- `serverMessage` is the customer-facing sentence the server wrote; a host may show it as the legacy client does, and nothing in the core branches on it.
- A 401 the transport re-minted and retried is a real refusal. A 401 left alone because the write had no idempotency key joins `REQUEST_FAILED`, because the next attempt mints a fresh token. A 401 on a transport that holds no credential (`authenticationNotRenewable`) is `NOT_AUTHENTICATED`, because `ACCESS_DENIED` tells the user not to try again.

#### Transport (`transport.ts`, `credentialedTransport.ts`, `transportExchange.ts`)

- The transport returns any HTTP status as `ok`; only a failure with no response is an error, so status-to-code mapping lives in one place.
- `BillingSession` is a `Pick` of the session client because the identity seam is contravariant in the user type; requiring the full client would reject hosts with a more specific user.
- The session transport mirrors the cloud app's `attachUnifiedRemintInterceptor` (re-mint once, retry once) with two deliberate differences: a GET is always eligible for the retry, but a write is eligible only with an idempotency key, not a replayable body, because a write the backend does not deduplicate must never be replayed; and scope comes from the minted credential, so a response that arrives after a workspace switch or sign-out is `SUPERSEDED`.
- An idempotency key both lets the backend deduplicate a write and makes the 401 retry safe.
- The credentialed transport (BFF or cookie host) never holds a credential, so it never retries a 401. Without a web session it sends no CSRF header; the JSON content type makes every request non-simple, so cross-site callers must pass a preflight. That protection depends on the cookie's `SameSite` and the backend CORS allowlist, which this code does not enforce; sending a CORS-simple request from it removes the protection. With a web session, a `csrf_invalid` refusal is retried once after re-reading the session, only for the same user, because the server refused before acting.
- An undefined scope from a scope source means the scope is gone (sign-out or teardown), not "still minting", so it supersedes the response.
- The browser's `fetch` refuses any receiver but its own global (`Illegal invocation`); it is always called detached. happy-dom does not enforce this, so the tests use a fake that does.
- `X-Capability-Revision` is absent whenever CORS is bypassed (local desktop origins), so a missing header means "no revision reported", never "invalidate".

#### Scope port (`billingScope.ts`)

The core needs only user, workspace, role and change notifications. A browser host adapts its session client with `sessionBillingScopeSource`; a host whose credentials live server-side reads scope from its bootstrap payload and never hands the core a session client.

#### Scoped reads (`scopedReader.ts`, `sharedRead.ts`)

- Every read captures the scope, issues a validated request, and refuses to attribute the answer to a scope that has since taken over: showing one workspace's billing under another's name is worse than showing nothing.
- One in-flight request per scope and route. The resolved route is part of the key so callers asking for different pages each get their own answer; one slot is enough for a feed read one page at a time.
- The shared request carries no caller signal and is bounded by its own timeout; each caller's signal releases only that caller, matching `SessionClient.ensureFresh`. A signal already aborted before joining is handled up front, because an `abort` listener never fires for it.
- An `ACCESS_DENIED` that predates a host-reported fence does not clear the published snapshot.
- Credits, plans and payment methods always request: none declares a lifetime, so the cache exists to survive a failure, not to skip a read. Balances stay in micros; formatting belongs to the view layer with the locale.
- The events read reports the page the server says it served, because the endpoint clamps a page past the end.

#### Capabilities (`capabilities.ts`, `capabilityDenials.ts`)

- The SDK never derives a capability; it decodes and caches what the server resolved, per scope.
- Freshness is pull-based: the snapshot carries `freshUntil`, and timers, visibility gating and retry backoff belong to the view package.
- A remaining lifetime under 5 s means client and server clocks disagree, so the fixed 60 s interval is used; lifetimes over one hour are capped for a lagging clock. These match the cloud app's composable.
- `revision` is read as a number because the server bounds it to the JavaScript-safe range.
- A read's own revision is never fed back to `invalidate`: the response echoes the header it was built with, and republishing it would refetch forever.
- A read that was in flight when a mutation reported a revision is published as already stale, because the server mints the revision at serialization, not at read time.
- `rolloutDefaultsApplied` values are rollout guidance, not evidence a write will succeed.
- Denial reasons are decoded leniently as strings into an open record: a strict enum would make the whole capabilities read malformed the first time the server adds a reason. Presence implies refusal; absence implies nothing. `not_a_member` is unreachable through ingest but kept because billing-api can still emit it.

#### Wire values (`wireCents.ts`, `subscriptionCommands.ts`)

- Generated schemas coerce int64 to `bigint` while the generated type says `number`; billing amounts and credit counts are read as safe integers.
- Strings in a plan-change quote (`discounts[]`, `promotion`) are product copy to render, not machine identifiers to match.

### Operation lifecycle and commands

#### Lifecycle (`operationLifecycle.ts`)

- The lifecycle adopts a `billing_op_id`, observes it to a terminal state, and reattaches after a reload, focus or return, and never creates a replacement operation. Commands only issue the request.
- It is framework-free: it never opens a URL, drives a provider challenge, or listens to a document. The host renders `actionUrl`/`challenge`, performs the effect, and reports back through `reportChallenge*` and `wake`.
- Cadence, budgets, the parked-on-customer rules and challenge echo suppression are ported from the cloud app's `billingOperationStore`, so a consumer moving onto the SDK keeps the same request rate and give-up points.
- Before every start the status read comes first: a second charge is never issued over one the server is still settling. If the status read fails, the pointer is the only evidence left, and observing it costs a poll while reissuing could cost a charge.
- A pending operation of the same kind that this caller did not issue is declined, not joined, because the status names no plan. The exception is a checkout this tab watches that is parked on a card: the server keeps no link to it and a resubmit is how it resumes.
- Role is part of the scope, so a demotion mid-payment supersedes observation. The pointer key omits role so `recover` finds the charge again under the new role; the operation belongs to (user, workspace).
- When the tab leaves a scope, the pointer stays under that scope's key so a return recovers rather than reissues.
- One poll per record at a time; a wake mid-poll joins it. Polls are bound to the record, not the id, so an id re-adopted after supersession starts its own observation.
- An id is observed afresh once the tab stops learning about it (budget exhausted or scope left). One parked for reconciliation, or a success whose credits are still landing, is re-observed only for a caller reading settled operations.
- A resumed operation with no served link is announced by its first status, not before, so a checkout parked on a card is not announced as processing for a poll.
- A completed challenge is read back at once. A failed challenge is not a verdict on the payment, since the server may have seen it succeed, so observation continues. `nextPollDelayMs` does not park it directly: it backs off on the capped short cadence and reaches the parked cadence only through the actionless-wait rule below.

#### Policy (`operationPolicy.ts`)

- An operation parked on the customer is polled every 30 s. An actionless blocked wait backs off over 60 s, which is 20 turns of the 3 s payment-intent status cache.
- A subscription may take up to five minutes to discover that it needs the customer; once the customer is involved, a bank challenge may idle for hours, so the budget extends to 23 hours.
- An operation counts as parked only while the customer can act here, because the server can report a blocked phase and a client secret before its cached `authentication_state` catches up.

#### State (`operationState.ts`, `challengeDriver.ts`, `presentation.ts`)

- `completed` and `failed` challenge statuses are this tab's verdicts and outrank a server echo of the same client secret, so the UI neither flaps back to "verify" nor reopens the pay step.
- A link echoed while this tab's completed challenge is still processing is suppressed. A checkout waiting on a card keeps the link a resubmit reissued, because the server stores none for that phase.
- The challenge driver sees only the host's `handleNextAction`; no provider SDK is imported. Its "unmoved intent" list is a denylist so an unknown status reports as completed and the next poll corrects it.
- Presentation routing fails toward hosted, which works on every rail. Only the workspace Stripe rail exposes payment intents to the client, so only it can be embedded.

#### Pointer (`operationPointer.ts`)

The pointer lives in host-supplied tab-local storage (`sessionStorage` in a browser), keyed by scope, so a reload reattaches and a workspace switch neither reads nor clears another workspace's operation. A client-side timeout keeps it (bank authentication can stay pending for hours); a failure clears it; success or reconciliation clears it unless the store retains settled pointers.

#### Commands (`subscriptionCommands.ts`, `topup.ts`, `autoTopUp.ts`, `operationOutcome.ts`, `balanceWatch.ts`)

- No command decides for the server whether a transition is allowed (`packages/account-core/docs/billing-command-eligibility.md`). A server code is trusted as state only from a 4xx; a 5xx echoing it is an upstream failure.
- `previewSubscribe` and `saveAutoTopUp` send no idempotency key, so a stale token surfaces as a reported failure rather than a replay.
- The hosted top-up checkout has no operation to observe: the purchase happens on the provider page and credits land through a webhook, so it resolves as soon as the session exists and completion is learned from the host's return plus a balance watch. The SDK never fabricates an operation id.
- The balance watch waits 0, 2, 5, 10 and 20 s before successive reads, each gap counted from the previous read, because the webhook usually lands just after the return. Past the run cap a wake still reads once, because the return after the real payment must always read.
- Cloud honours a scoped-session bearer for an operation outcome read for a while after the session expires, so `readOperationOutcome` sends that bearer alone without cookies.

### Presentation copy and payment projection

#### Copy tables (`addCreditsCopy.ts`, `paymentCopy.ts`)

The core owns one English table per surface, and hosts translate it by key; `{support}` marks where the support link renders. A host may override any payment copy key except the "nothing was charged" safety line, which only the projection's `noChargeConfirmed` may unlock.

#### Payment projection (`paymentProjection.ts`, account-ui `CheckoutSteps.vue`)

The eight public payment states are a pure projection of one lifecycle operation. The host reports only where it is when no operation exists and never advances the machine. A server verdict outranks anything the host reports, so a customer who backs out after the charge went through still sees success, and a challenge this tab completed is not offered again while the server settles. Every rendered string comes from the approved copy table; nothing the server or payment provider wrote reaches the screen.

#### Add credits dialog (`addCreditsDialog.ts`)

The `opening` step records whether a browser tab was reserved inside the click, because pop-up blockers only allow tabs opened during the gesture. Without a reserved tab the checkout session is still created and offered as a plain link. When the checkout URL is single-use, it is omitted from state and requested again from the blocked step's own click.

### Agent credit exhaustion surfaces

- **Impression gate**: paywall impressions are reported once the capability read has _settled_, including settling as unavailable. Gating on `snapshotAuthoritative` stranded outage sessions: the paywall rendered and its CTA clicks were reported with no impression.
- **Impression reason**: when the read is not authoritative, `canTopUp` is a fallback guess, so the reason is reported as `unknown`.
- **Standing surface (`creditsExhausted`)**: the inline card only appears after a turn POST returns 402 `no_funds`. Refusals the browser cannot observe (inside a server-side LLM hop) need a durable path, so the standing card reads `agentHasFunds`. It mirrors the `hasFunds` watch that clears paywalls. It is limited to consolidated (workspace) billing because legacy balance loading turns unknown into false. It never blocks the composer.
- **Standing surface rules**: it requires a settled capability read, because a card naming the wrong remediation is worse than none. It shows only for presentations with a next step (`subscribed`, `subscriptionRequired`, `local`). It is hidden only while the latest transcript entry is an unresolved inline card; an older card scrolled away must not hide it.

## Consequences

- A new billing read gets scope fencing, request sharing and publish rules by building on `createScopedReader`; it must not reimplement them.
- The session transport and `src/platform/auth/unified/remintRetry.ts` share the re-mint-once, retry-once policy apart from the two differences listed under Transport; the shared part must be changed together, and the differences kept, until the cloud app consumes the package transport.
- Hosts using the credentialed transport must keep the backend CORS allowlist and cookie `SameSite` in place; the transport does not defend against CSRF on its own.
- Changing poll cadence or budgets here diverges the SDK rail from the cloud app's legacy rail; change both or migrate the legacy rail first.
- Hosts must supply tab-local pointer storage to survive reloads; without it nothing is recovered.
- A new billing command must issue through `lifecycle.begin` and must not decide eligibility client-side.
- Adding a payment state requires adding its copy key and keeping it out of server-provided text.
- Hosts that open checkout outside a click must expect the link fallback.
- Changing the capability read or paywall presentation must keep impressions and CTAs consistent in the funnel, and keep the standing card off legacy billing until legacy loading distinguishes unknown from zero.
