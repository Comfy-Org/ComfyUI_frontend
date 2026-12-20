# Billing notes

Constraints that code in the `billing` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Billing core contracts and errors (`@comfyorg/account-core/billing`)

- `billingContracts.ts` is dependency-neutral: the transport and the typed operations depend on it, never on each other.
- Failures are coded results, never thrown errors, and codes carry no text; copy belongs to the core and is localized by the host.
- `BillingErrorCode` buckets mirror what the cloud app's callers distinguish; `REQUEST_FAILED` is the single transient bucket for 5xx, network failure, abort and timeout.
- `CONFLICT` is a business-level 409 only; a missing customer self-heals and never surfaces as `CONFLICT`.
- `SUPERSEDED` means the identity or workspace changed while the request was in flight; `MALFORMED_RESPONSE` is a 2xx whose body does not match the generated contract.
- `retryAfterSeconds` is set only when `Retry-After` was a whole number of seconds; the HTTP-date form is not read.
- `serverCode` is branded: only `readBillingErrorCode` mints it, `matchesServerCode` compares it, `unwrapServerCode` is the single widening for a host error store, and it is never rendered.
- `serverMessage` is the server's customer-facing sentence; a host may show it, and nothing in the core branches on it.
- A 401 the transport re-minted and retried is a real refusal; a 401 on a transport holding no credential (`authenticationNotRenewable`) is `NOT_AUTHENTICATED`, because `ACCESS_DENIED` tells the user not to try again. (see ADR-BILLING-a-billing-write-is-retried-after-a-401-only-with-an-idempotency-key)
- Generated schemas decode int64 as `bigint` while the types say `number`; amounts and credit counts are read as safe integers, and a value past 2^53 fails the read as malformed so no price is published rounded. Commands send request amounts such as `amount_cents` as JSON numbers, because the transport never serializes a bigint.
- Strings in a plan-change quote (`discounts[]`, `promotion`) are product copy to render, not identifiers to match; its `credits_today` and `credits_next_period` are the whole credit counts to show, never derived from the rounded cent amounts.

## Billing transport

- The transport returns any HTTP status as `ok`; only a failure with no response is an error, so status-to-code mapping lives in one place.
- `transportExchange.ts` holds what every transport does identically (one timeout budget over the whole exchange, the request, shaping the answer into a `BillingHttpResponse`); only the credential differs, so bearer-token and cookie hosts report the same failures.
- A `BillingRequest` `route` is relative to the host's billing base (for example `/billing/topup`), and its `timeoutMs` is the total budget for session minting, retries and reading the response, not a per-attempt timeout.
- `authenticationRetrySkipped` means a 401 was not retried because a non-GET request carried no idempotency key and could not be replayed safely.
- Customer recovery applies only to `/customers` and `/customers/*`: a missing-customer 409 is retried once after provisioning, and the original 409 is returned when recovery fails or the identity changed meanwhile; the host deduplicates concurrent `recoverMissingCustomer` callers.
- Workspace invites (`workspaceInvites.ts`) use the billing commands' session transport, so a host that checks out a team plan invites the team without a second client, in the workspace the token was minted for.
- The credentialed transport (BFF or cookie host) holds no credential and never retries a 401. It defaults `credentials` to `'include'` so the cookie survives a cross-origin billing host, and ignores `credentials` when given a `webSession`. Without a web session it sends no CSRF header and relies on the JSON content type forcing a preflight, which depends on cookie `SameSite` and the backend CORS allowlist; hosts must keep both, and a CORS-simple request would remove the protection.
- With a web session, a `csrf_invalid` refusal is retried once after re-reading the session, only for the same user, because the server refused before acting.
- An undefined scope from a scope source means the scope is gone (sign-out or teardown), not "still minting", so it supersedes the response.
- The browser's `fetch` is always called detached because it refuses any receiver but its own global; happy-dom does not enforce this, so tests use a fake that does.
- A missing `X-Capability-Revision` header means "no revision reported", never "invalidate", because it is absent whenever CORS is bypassed (local desktop origins).
- The core needs only user, workspace, role and change notifications; browser hosts adapt their session client with `sessionBillingScopeSource`, and server-credential hosts read scope from their bootstrap payload. A `BillingScopeSource`'s `getScope` is undefined while no scope is established (signed out or not settled), and `subscribe` only signals a possible change, so the listener re-reads.

## Scoped reads (`createScopedReader`)

- Every read captures the scope and refuses to attribute its answer to a scope that has since taken over; new billing reads build on `createScopedReader` instead of reimplementing fencing, sharing and publish rules. A reader refuses an answer its decoder alone cannot reject (capabilities resolved for another workspace) by returning a failure from `project`.
- One in-flight request per scope and resolved route, so callers asking for different pages each get their own answer.
- The shared request carries no caller signal and takes its timeout from the caller that issued it, so a joining caller cannot shorten it; each caller's signal releases only that caller, and a signal already aborted before joining is handled up front because its `abort` listener never fires. The slot is released when the request settles, so an abandoned read still serves whoever joined it.
- `fenceInFlight` marks a request in flight as predating a host-reported change and `publish` decides what its answer is worth; `publish` returning undefined publishes nothing while joined callers are still served, and `detach` frees the slot so the next read issues its own request.
- An `ACCESS_DENIED` that predates a host-reported fence does not clear the published snapshot.
- Credits, plans and payment methods always request, because none declares a lifetime; the cache survives failures rather than skipping reads. Balances stay in micros; formatting belongs to the view layer. The credits reader's `fresh` option starts a new request instead of joining, and the older request stops publishing.
- Payment methods carry only what the server publishes (brand, last four digits, default card), so nothing needs redacting; the plans catalog is resolved by the server for the asking actor and cached under that scope. Neither is filtered, ranked or priced client-side.
- Only the host that sent the customer to the payment portal knows the card list is wrong; the payment methods reader's `invalidate` (`usePaymentMethods.invalidateAndRefresh`) drops the published list and detaches the read in flight so its answer never publishes.
- The events read's `page` is 1-indexed as the endpoint counts, and omitted means the endpoint's default; the snapshot reports the page the server says it served, because the endpoint clamps a page past the end.
- The usage log watches the active workspace as well as the billing mode, and drops its rows before the next read and when a read is superseded, because switching between workspaces on the same billing mode does not remount the table.
- `billingSdkStore.readEvents` does no int64 projection because the events response carries no int64 fields; only the snapshot's scope and read instant are dropped.

## Capability snapshot (`capabilities.ts`, `useBillingCapabilities`)

- The SDK never derives a capability; it decodes and caches what the server resolved, per scope. Freshness is pull-based via `freshUntil`; timers, visibility gating and backoff belong to the view.
- A remaining lifetime under 5 s means client and server clocks disagree, so the fixed 60 s interval is used, as it is for an unparseable `expires_at`; lifetimes over one hour are capped.
- `revision` is read as a number because the server bounds it to the safe-integer range; a read's own revision is never fed back to `invalidate`, which would refetch forever.
- A read in flight when a mutation reported a revision is stale, because the server mints the revision at serialization; the view refetches after it settles so the refetch is not deduped onto the stale request.
- `rolloutDefaultsApplied` values are rollout guidance, not evidence a write will succeed.
- Optional snapshot fields (`autoTopUpEnabled`, `cancelTakesEffectImmediately` and the like) are as received: absent is unknown, never false or a refusal.
- The capabilities read's 10 s timeout matches the cloud app's `billingApi.getBillingCapabilities`; change them together.
- Denial reasons decode leniently into an open record so a new server reason cannot make the whole read malformed; an unrecognized reason decodes to `unspecified`, which maps to the generic copy. Presence implies refusal, absence implies nothing. `not_a_member` stays because billing-api can still emit it.
- `subscription_not_started` is a row reserved before payment that never began, `subscription_change_in_progress` means a successor is already scheduled at a billing boundary, and `subscription_status_unrecognized` means the server has no guidance for the row, distinct from a deliberate refusal.
- The view pushes expiry with a timer that runs only while the document is visible; returning to the tab triggers a refresh.
- Outage retries back off exponentially with jitter and only the first failure of a stretch is reported; a read superseded by an SDK scope switch retries on the outage timer silently.
- Revalidating the same scope keeps the previous snapshot readable; a scope change resets it. A transient failure keeps the last good snapshot, a denial replaces it. Under failure the snapshot may still permit an action the server now denies.
- A revalidation bypasses the SDK cache (`forceRefresh`, which still joins a read in flight); the first read for a scope uses what the SDK holds. New capability consumers must not add their own polling.

## Operation lifecycle (`operationLifecycle.ts`, `billingOperationStore`)

- The lifecycle is framework-free: the host renders `actionUrl`/`challenge`, performs the effect and reports back through `reportChallenge*` and `wake`. (see ADR-BILLING-billing-commands-decline-a-pending-operation-they-did-not-issue)
- Cadence, budgets, parked-on-customer rules and echo suppression match the cloud app's `billingOperationStore`; change both rails together or migrate the legacy rail first.
- `begin` is single-flight per kind within a scope, adopts the backend's pending operation instead of issuing a second, observes the issued id from the moment it exists, and resolves on adoption, not settlement (`settled`); an attempt a scope change already doomed to `SUPERSEDED` never stands in for a new caller's.
- `recover` reattaches to the backend's pending operation first, then the tab-local pointer, and resolves undefined when nothing is recoverable. When the server reports nothing pending, one read decides a pointed-at operation and a stale pointer is dropped, never re-observed on a schedule.
- A scope change outranks a failed read: every lifecycle step checks the scope is still live before returning the read's error.
- Disposing the lifecycle resolves every pending `settled` promise as superseded so no host hangs; it is the tab giving up observation, not an outcome, so it emits no telemetry.
- A pointer's `awaited` and a state's `awaitedHere` mean this tab issued the operation and was still waiting on it when it adopted it (own command, reload, or return from a provider page); they are absent for another tab's operation and for one this tab already saw succeed.
- Role is part of the scope, so a demotion mid-payment supersedes observation; the pointer key omits role so `recover` finds the charge under the new role. Leaving a scope keeps its pointer so a return recovers rather than reissues.
- One poll per record at a time and a wake mid-poll joins it; polls bind to the record, not the id, so a re-adopted id starts its own observation.
- An id is observed afresh once the tab stops learning about it; one parked for reconciliation, or a success whose credits are still landing, is re-observed only for a caller reading settled operations.
- A resumed operation with no served link is announced by its first status, so a checkout parked on a card is not announced as processing.
- A completed challenge is read back at once; a failed challenge is not a payment verdict, so observation continues on the capped short cadence.
- An absent `phase`, `authenticationDeadline` or `cancelable` is no claim, never an implied value. Cancel and downgrade are never classified as provider declines or offered card recovery.
- A recovered operation with a different id than requested means the caller's pointer is stale.
- Terminal phases: `timed_out` means this tab's poll budget ran out and the server may still settle it; `reconciliation_needed` needs a human, so the id goes to support; `superseded` means the session or workspace changed or the server replaced it, and nothing about it is attributed to this tab.
- A succeeded operation's receipt is for display only, and each fact is absent while the server cannot say it (a charge billed outside a Stripe invoice, a grant not recorded yet, an operation that is not a plan change).
- An operation counts as parked only while the customer can act in this tab, because the server can report a blocked phase before its cached `authentication_state` catches up; parked operations poll every 30 s, and an actionless blocked wait (the action still on its way, or belonging to a member without billing permission or a tab without embedded checkout) backs off over 60 s (20 turns of the 3 s PaymentIntent status cache) before parking.
- `customerCanActHere` is the one "customer can act here" rule both rails park on; each builds its `CustomerActionHold` from its own state (`pendingOperationActionHold`, `legacyOperationActionHold`) because the legacy store offers the hosted link beside the embedded challenge while the SDK renders exactly one presentation.
- A subscription may take five minutes to discover it needs the customer; server phases blocked on the customer never advance on their own, so once one is reported the operation waits on the customer even without a link and latches (`customerActionSeen`) onto a 23-hour budget, with elapsed time counted from the start.
- `completed` and `failed` challenge statuses are this tab's verdicts and outrank a server `requires_action` echoing the same client secret (or none) until the intent actually moves; a link echoed while this tab's completed challenge is processing is suppressed, but a checkout waiting on a card keeps the link a resubmit reissued.
- The challenge driver sees only the host's `handleNextAction` (`EmbeddedChallengePort`, Stripe.js's own shape, so a host passes Stripe's method straight through); its "unmoved intent" list is a denylist so an unknown status reports completed and the next poll corrects it.
- Polling pauses while the host drives an embedded challenge and resumes when the host reports it settled. The challenge record survives a switch to hosted, so a rollback to embedded keeps the client secret, and a failed challenge becomes required again on return.
- `presentation` is `embedded` (this tab drives the challenge through the host's provider adapter) or `hosted`; a hosted destination is `stripe` (the server's `action_url`) or `billing_web`.
- Presentation routing fails toward hosted, which works on every rail: without `embeddedCheckoutAvailable` every operation is hosted, and without `hostedDestination` every hosted one stays on the provider page. The destination is read at every adoption, so a recovered operation lands on today's. Only the workspace Stripe rail exposes payment intents, so only it can be embedded.
- A switch refused as `embedded_unavailable` covers both a host that cannot drive a challenge right now and an operation with no challenge issued.
- A hosted step opened by redirect is remembered in the pointer so the page the customer returns to reports the return; one opened in a new tab reports it on the next wake.
- The pointer lives in host-supplied tab-local storage keyed by scope; without it, or with storage that throws (private mode, quota), nothing is recovered. A client timeout keeps it and failure clears it; success and `reconciliation_needed` clear it unless `retainSettledPointer` keeps it, marked with how it ended, for a host whose page is the checkout itself, read back only through `recover({ includeSettled: true })`.
- In the core, `observedAt` is when this tab began observing and the poll budget counts from it; `attemptStartedAt` is when the attempt began, before the command, and telemetry `duration_ms` counts from it, so a resumed operation reports its whole life and a `timeout` reports how long the client watched.
- `attemptStartedAt` in `startOperation` metadata is the caller's `started` event time, taken before the command, so the poller's terminal `duration_ms` spans the whole attempt; a recovered operation has none and falls back to poll start.
- `customerAttention.ts` re-exports account-core's `isBlockedOnCustomerPhase` so both rails read one definition; a drifted copy would bring back the poller give-up bug.

## Billing commands

- No command decides for the server whether a transition is allowed (`packages/account-core/docs/billing-command-eligibility.md`); a server code is trusted as state only from a 4xx.
- A billing command mints one idempotency key per attempt; it is both the backend's dedupe key and the transport's gate for replaying a write after a 401.
- `REACTIVATION_CONFIRMATION_REQUIRED` means the host re-previews and resends with `confirm_reactivation`; `QUOTE_STALE` means the quote no longer matches what the server would charge and the host re-previews.
- A `SubscriptionCommandOutcome` has no `operation` when the requested state already held. `issuedStatus` is the subscribe response's status before settlement (`subscribed` is a plan activated on the spot); it is absent for other commands and when `begin` adopted or joined an operation instead of reading a subscribe response, both counting as `requiredPayment: true`.
- Cancelling a pending operation answers `canceled` (dropped, nothing charged, also for one already discarded), `cancel_requested` (delivered, not settled; asking again is safe), or `not_canceled` with `PAYMENT_IN_FLIGHT` (the payment won the race) or `NOT_CANCELABLE`; any answer naming the operation's fate wakes the lifecycle.
- The top-up command owns only its request and response shapes; the status gate, single-flight, polling, routing, pointer, failure meaning and telemetry come from the lifecycle. Its result is a command-level union, not an extension of `BillingErrorCode`, and embeds the terminal operation whenever one was observed so a host reads the coded decline and recovery from it.
- `/billing/topup/quote` is a read shaped as a POST: nothing is charged or reserved, and it checks neither plan tier nor payment method, so it does not promise the top-up will go through. Its `credits` is the server's display count and `expiresAt` the server's lapse date, so a host never states the expiry policy itself.
- A top-up purchase (`/billing/topup/purchases`) is server-owned: a Cloud Continue opens one, every in-page Pay goes through it, the server admits one successful charge per purchase, `billingOpId` is its latest payment attempt, and a new purchase supersedes the caller's earlier unpaid ones in that workspace.
- A top-up command's `signal` releases only the capability read and the POST; once adopted, the lifecycle owns the operation. An interactive top-up resends its caller-owned `idempotencyKey` unchanged while the outcome is unresolved, pays once with the given authority, and never saves the card or changes the default.
- `creditsReconciled` is true once the balance read after settlement exceeds the one before the command; false means "payment received, credits pending", including when no baseline was readable.
- The hosted top-up checkout has no operation to observe; it resolves once the session exists and completion is learned from the host's return plus a balance watch. The SDK never fabricates an operation id. Its `returnUrl` must be on an origin the backend allowlists.
- The balance watch reads after 0, 2, 5, 10 and 20 s gaps, with bounded runs and lifetime, because the webhook usually lands just after the return; past the run cap a wake still reads once. A failed credits read is "not risen yet", never a verdict, because the purchase already went through.
- `readOperationOutcome` sends the scoped-session bearer alone, without cookies, because Cloud honours it for a while after the session expires.
- A synchronous top-up `failed` is a decline and `pending` is reported by the poller; `SUBSCRIPTION_CHANGE_IN_PROGRESS` means the previous purchase is still open. Completion telemetry runs even when a route flip supersedes the usage-log load.
- `resyncQuietly` swallows refresh failures on purpose. It runs only after the server reported that the requested state already holds (such as `ALREADY_CANCELED`), so a failed re-read on a flaky network must not turn that success into a reported failure; the next status read corrects the view.

## Cloud app checkout and rails

- The rail is read once when an action or dialog starts and held for its whole life (`useSubscriptionRail`, `useTopupOperation`, `readSubscriptionStatus`), so a flag flip never issues on one rail and observes on the other.
- An API-key session reads billing from the key's server-resolved workspace (`/api/workspaces/current`, `/api/billing/*`), never the user-scoped `/customers/*` rail.
- Code before a hosted-tab open stays synchronous because an `await` can drop Safari's transient user activation; a blocked open after an `await` gets a click-to-retry toast.
- `useSubscriptionCheckout`: only `awaiting_payment_method` offers parked recovery; an invoice park needs `actionUrl` authentication and keeps confirm busy. The checkout stays busy from submit to a terminal step, and the mutation lock is owned by one attempt token so a late `finally` cannot release a newer lock.
- A cancelled plan needs `confirm_reactivation`, which only the reactivation banner can collect; other paths block. If a resume dialog's amount or status is corrected in place, the typed acknowledgment resets.
- The preview's proration instant is echoed to subscribe so the charge cannot drift while consent is on screen; on drift the fresh preview is installed and consent resets. Downgrade dialogs receive corrected values in place.
- The payment-recovery return refresh is module-scoped so closing checkout while Stripe is open does not drop it.
- Telemetry: `started` precedes the awaited call. Workspace `resubscribe()` is terminal at once; legacy resubscribe succeeds only on a confirming status poll for attempts tagged at click. The legacy success event fires only for charged subscribes because PostHog would double count. The adapter reports failures until an operation id exists, the poller after; SDK lifecycle telemetry stands in for the poller only on reattached operations.
- Workspace adapter: a 4xx meaning the state already holds is a success; a pending SCA resubscribe waits for its operation; resync reads use `allSettled`; an unknown `pending_billing_op_type` resumes as a subscription, because stranding a customer is worse than a wrong panel.
- The portal never pushes changes back, so the next return re-reads everything; the payment-method list is invalidated when the portal URL is handed out. Invoice history stays in Stripe and the Invoices tab hides the amount while paused.
- Downgrade to personal treats a null subscription as not loaded and assumes reactivation required, gated on status readiness rather than `isInitialized`.
- After a Stripe redirect, reconcile and the checkout-operation read run once, never retried, and wait for routing. Stripe return parameters, including the client secret, are stripped before the router is created. The renewal invoice link is a bearer URL and never crosses scopes.
- The SDK store re-validates `actionUrl` as https at hand-out.
- A top-up parked with no link, or on an invoice the server holds open and refuses to replace, explains the wait instead of offering a restart, and keeps the pending-top-up marker so the balance refreshes on return.
- The pending-top-up marker (`usePendingTopup`) has no telemetry dependency, so the balance refreshes after Stripe with telemetry consent off; its `startedAtMs` is when the checkout tab opened, one request after the `started` event.
- Start over in the top-up dialog bumps `purchaseAttempt`, because on the SDK rail the purchase resolves only at settlement and a superseded attempt must not unlock or close the dialog for its replacement.
- Cancelling a checkout payment on the SDK rail only wakes the lifecycle; the operation settles through the failed path on the re-read, not from the cancel's answer.
- After a successful command `billingSdkStore` refreshes exactly what the legacy poller refreshes after a successful operation, and exposes its status and other readers, so panels read the state the rail settled whichever rail settled it.
- `subscribeInputFrom`, which the workspace billing adapter sends, never sets `checkout_attempt_id` or `idempotency_key`: the SDK mints the key and the quote carries the checkout attempt.
- A missing-checkout-completion report needs at least one authoritative status read after the attempt; such a snapshot that did not consume the attempt proves its target tier and cycle were not observed, including plan changes whose previous subscription stays active.
- The `?topup=` deep link from lifecycle emails is a silent no-op with the param stripped for users who cannot top up, and fails closed when the link's `?workspace=` was refused, so a purchase never credits a workspace the link did not name; the link's workspace is kept in the preserved query because loaders strip `workspace` and a workspace switch reloads the page.
- A local billing handoff URL (`localBillingHandoff.ts`) is single-use and never shown to the user; on Desktop it is issued through Desktop's bridge.
- Mounting `SubscribeToRun` registers Run-slot prompt presence (`useSubscribeCtaPresence`) and `TopbarSubscribeButton` yields only to a registered prompt, because the billing flag alone does not mean the prompt is on screen (builder mode, Linear mode without outputs, sales-managed and payment-recovery states).
- RUM action names for billing CTAs (`BILLING_ACTION_NAME`) keep the `billing.` prefix because the frustration monitors match on it.

## Cloud app billing wiring

- Workspace billing is reached through `useBillingContext()`; `useWorkspaceBilling` is the adapter behind it and is imported nowhere else.
- Billing refresh (`billingRefresh.ts`) is a listener registry: rails and operation stores announce a settled mutation through `refreshBilling` without knowing the readers, so the readers sit above them in the import graph. `BillingRefreshScope` `account` refetches status and balance; `subscription` also reconciles a plan change on the checkout rail.
- Only one billing context exists at a time and it alone registers the checkout-operation reader; `readCheckoutOperation` resolves true once the operation the server reports pending is adopted, so a caller watching for a payment taken elsewhere can hand off to its own polling, and false while no context is registered.
- `billingSdkStore` registers itself through `provideBillingSdkStore` when it loads, because the readers it imports reach it through `useBillingReadRail` and cannot import it back.
- `billingDialogsAccess` and `subscriptionDialogAccess` are late-bound accessors installed by `useBillingDialogs` and `useSubscriptionDialog` when they load, because the dialogs they open cannot import them back without an import cycle.

## Hosted billing destination

- `hosted_billing_destination`: `stripe` opens the backend URL unchanged; only the exact `billing_web` value mints a `/v1/<intent>` entry from `@comfyorg/billing-contract` under the configured path prefix.
- The server's `billing_web_url` wins; `VITE_BILLING_WEB_URL` fills in only when the server sends nothing, and an invalid server value does not fall through.
- The environment is classified from the cloud base URL, not `window.location`, because a local frontend talks to a deployed backend; an unparseable or unmapped URL fails closed to the provider route, so a test expecting the billing-web route from `hostedBillingRoute` pins `getComfyCloudBaseUrl` to a mapped deploy host.
- `openHostedBillingTab` is the single opener, and since billing-web never pushes back the tab polls status until it adopts the pending operation for that workspace.
- The avatar menu never sends plan selection to billing-web, whose `/v1/pricing` lacks personal/team tabs, cycle toggle and credit slider; `showPricingTable` opens the platform Plans page, with a link dialog when blocked under `billingNewUxEnabled`, else the in-app table when blocked or resuming. Only checkout from a Subscribe click hands off to billing-web.
- The pricing step stays mounted (`v-show`) so plan, cycle and credit stop survive a trip to confirm and back.

## Checkout journey telemetry

- One journey record holds the frozen entry context and server-assigned arm, shared by both rails and preserved across reload; when storage fails an in-memory mirror is the source of truth. It records `ui_mode`, the checkout UI the customer actually saw, so analysis can reconcile the frozen assigned arm against real experience.
- Journey events are client observations of progress (entry, preview, Payment Element), separate from the terminal `billing.<operation>.<stage>` taxonomy and never business success, failure or timeout; each replays the non-sensitive context frozen at creation, including `checkout_entered_at` (UTC ISO-8601, preserved across reload), so both arms share one denominator.
- billing-web reports the same phases as the cloud app and continues the entry link's `correlation_id`, minting one only when absent; only cloud entry links carry one (the cloud journey id). Promo telemetry never carries the code itself.

## Billing telemetry events (`@comfyorg/account-core/billing` telemetry)

- The SDK lifecycle maps its events onto the poller's `billing.operation.*` stages so both rails count in one funnel; only the SDK rail sets `presentation` and `resumed`, and friction inside the operation maps onto `billing.checkout.*`.
- Payment friction is what one transition put in the customer's way: a challenge first required under a client secret, this tab's verdict on it, or a retryable decline with a new reason; the first decline reported for a challenge this tab saw fail is the same failure and is not reported twice. Friction events never settle the operation, so every stage stays `pending`; a `decline_reason` marks the server's retryable decline, its absence this tab's challenge verdict.
- `redirect_started` and `returned` pair on `billing_op_id` and neither settles the operation; a start with no return is a customer who did not come back. `entry` events have no backend operation counterpart and never claim an outcome.
- A cancel flow ends in exactly one of an `operation` terminal with `operation_type: 'cancel'`, `abandoned`, or `failed` for a refusal before any operation exists.
- The auto top-up card event is reported when the card shows a served status, and again only when that status changes.
- Portal telemetry records only leaving for the portal, failing to, and coming back, because what a customer does in the provider's portal never reaches the browser; the `payment_recovery` target is a checkout that stopped on a failed or outstanding payment.
- An absent `payment_intent_source` is no claim, never an implied default, on top-up and subscription events alike; the journey's `entry_source` is a separate, smaller enum.
- Vocabulary types (`PaymentIntentSource`, `HostedBillingIntent`, `WebEntryProduct`, `WebEntryErrorCode`, `WebEntryBounceTarget`) mirror `@comfyorg/billing-contract`, whose type tests fail when they drift; change both together.
- Only the cloud build registers the sinks that call the cloud-app payload builders; the desktop host sink claims no billing surface.

## Copy and payment projection

- The core owns one English copy table per surface translated by key; `{support}` marks the support link. Hosts may override any key except the "nothing was charged" line, which only `noChargeConfirmed` unlocks.
- The eight payment states are a pure projection of one lifecycle operation; the host only reports where it is when no operation exists, a server verdict outranks the host, and no server or provider text reaches the screen. A new payment state needs its copy key.
- A retryable failure served without a decline reason reads as `generic`, as a terminal one does, so the customer is offered the promised retry (a challenge this tab saw fail supplies its own reason); a non-retryable failure naming no recovery projects as `contact_support`, so no dead end offers a retry.
- The add-credits `opening` step records whether a tab was reserved inside the click, because pop-up blockers only allow gesture-time tabs; without one the checkout is offered as a plain link, and a single-use URL is re-requested from the blocked step's click.

## account-ui package boundaries

- `@comfyorg/account-core/billing` is framework-free; `@comfyorg/account-ui/billing` is composables plus one unstyled component over it. The host builds the core once, provides it, renders what the composables expose and disposes it when the session scope ends; routing, windows, dialogs, the provider SDK and styling stay with the host.
- `@comfyorg/account-ui/billing/checkout` is the styled, shared set of embedded checkout steps (one confirm, one saved-method picker, one card form, one success screen) that the cloud app and billing-web both render with design-system classes; hosts supply translated copy, the plan they resolved and the quote, and keep routing, dialogs and telemetry.
- `@comfyorg/account-ui/billing/stripe` is the provider-bound half: `StripePaymentForm` mounts the Payment and Address Elements and turns them into a confirmation token for subscribe. The host supplies the key, the copy and the pay button through the `submit` slot (so its label is not in `StripePaymentCopy`), and every observation leaves as a `phase` event, so the package picks no design system, i18n runtime or telemetry sink.
- `useTopUp` covers amount selection against host-owned presets and bounds in cents (the core knows only the contract floor), the server's `can_top_up` verdict, one command on the shared lifecycle and the projection; it formats no money, opens no window and knows no route. After a successful top-up it refreshes capabilities, because the settled purchase invalidated the core's snapshot.
- `useCheckout` is the headless subscription checkout; the request shape is the generated one, and eligibility, single-flight and the eight-state outcome belong to the core. Cancelling is not a checkout, so it stays on `client.commands`.
- `usePaymentAttempt` is what top-up and checkout share: the followed operation, its eight-state projection, the host-reported step, and two continuations (a hosted page to the host's navigation, an embedded challenge through `challengePort`). The lifecycle decides the presentation; this only acts on the one it is given.
- `preopened` names a tab the host opened inside the user's gesture before the operation existed, so a popup blocker never sees the continuation. Without `challengePort` an embedded challenge stays parked until the host switches it to hosted, and a continuation `autoContinue` declines runs later through `continueVerification`.
- The read composables keep the previous value on screen after a failed refresh and expose the failure; a scope change drops the value without surfacing a failure, because it describes a workspace or actor the host has left. Only the newest read publishes, because an older read's `SUPERSEDED` would drop what the newer one published; a newer quote call abandons the older one.

## Add credits dialog

- A quote is read against a balance and an account, so a change to `balanceCredits` or `quoteScope` (for example the workspace) requests a fresh quote.
- The `checkout_opened` origin on the `opening` and `checkout_blocked` steps marks one reached while an earlier checkout from this dialog can still be paid.
- `hostOpensBilling` renders every billing link as a button with no URL in the page, for a host that opens billing itself on `openBilling` and `setUpAutoTopUp`; `autoTopUpSetupHidden` withdraws a setup link the dialog already holds.
- Ports: `createCheckout`'s `autoTopUp` turns auto top-up on once the purchase is paid, and `watchPayment` calls `landed` with the activation outcome; the auto top-up checkbox shows only when `activatesAutoTopUp` says the host sends and reports it. `autoTopUpSetupUrl` is Platform's link when the served facts offer it, `ownsCheckout` returning false drops a landing still reading that link, and `checkoutOpened` fires once the customer reaches a created checkout.
- The auto top-up form prices the smallest top-up as the server does when checking the monthly limit (`smallestTopUpCents`): one credit more than target minus threshold, unless the reload is already at the server's maximum.

## Payment views (`@comfyorg/account-ui/billing`)

- The host owns the billing client's lifetime and calls `disposeBillingClient` on sign-out and workspace switch; composables never dispose what they are handed, and a retained reader would serve the previous account's data.
- A resumed operation's continuation is not re-entered on mount.
- Interpolated copy is typed functions so the package carries no i18n runtime and a placeholder cannot be left unfilled. Host copy for the Billing tab arrives translated with numbers and dates already formatted, and quote money stays unformatted in the server's fields; the package formats nothing with a locale of its own.
- Template copy keeps its tokens because `splitPlaceholders` renders each as its own element: the terms `agreement` carries `{terms}` and `{privacy}`, and the plan-change bodies `{plan}`, `{date}`, `{newPlan}`, `{nextDate}` and `{amount}`. The credits card's `planOfPool` carries `{remaining}` and `{total}`, split by `splitPlanOfPool`.
- Checkout components mirror the cloud app's as native elements (`CheckoutButton` keeps the Button's variant classes and loading treatment with the label kept for screen readers; the invite field is the cloud app's always-editing email tags input), so both hosts present the same controls.
- The checkout plan (`CheckoutPlan`) is the one the host resolved, tier copy or a team credit stop; the surfaces never consult a catalog. `monthlyPriceUsd` holds per-month prices for each cycle, never a year's price, `yearlyChargeUsd` is what the server bills for a year of a team credit stop, and `pricedByQuote` tier plans show the quote's price once it arrives while a team credit stop shows its own.
- A host following a payment it did not quote here replaces the plan and charge through the `summary` or `plan` slot with `summaryReplaced` or `planReplaced`; success steps take a host follow-up (the cloud app's team invite) through the `details` and `actions` slots.
- Saved methods stand in for the card form: one shows a Change affordance, two or more become a picker whose last option adds a method. Cards carry brand and last4; Alipay is a linked account with neither.
- `CheckoutPayAction`: `parked` completes the checkout an earlier subscribe left waiting on a card (`parkedCheckoutRecovery`, which only another subscribe can re-issue), `form` shows the card form, `pay` pays without it (saved method, $0 or unidentified quote), and `subscribe` hands off to a hosted continuation.
- While an earlier payment still needs the customer (a verification to finish, a failed one to retry, a charge awaiting reconciliation), pay stays disabled so a second charge cannot start beside it. A pending 3DS verification leads the footer and opens the bank's page in a new tab; while `verificationPending` the form's pay button steps back.
- On the team success step `maxSeats` 0 means uncapped and null means status has not loaded; `invited` tells the host its displayed seat count is stale.
- Stripe Elements are created on mount from amount and currency and follow changes through `elements.update`; a failed creation (missing key or configuration id, mount before the quote) latches "payment options are unavailable", so confirm waits for the quote.
- `paymentMethodConfigurationId` is served per environment by the preview and decides which methods a subscription offers; `payOnce` is always card only, does not save the card unless `savesCardOffSession`, and the `confirm` event's `paymentMethodType` tells the host a redirect may follow.
- The Address Element is the single billing-address source, required in full in billing mode for AVS and Radar, and folds into the token's `billing_details` because it shares the Payment Element's group; the card's own address fields are disabled, so the issuer never gets an address that contradicts AVS.
- Stripe's card mandate text is disabled because the host's terms note carries the recurring-charge authorization.
- No confirmation token or `phase` is emitted after unmount, because a confirm after the customer left would charge them and the host's journey may belong to a later checkout.
- Stripe appearance takes concrete values, so theme tokens resolve against the form's own theme root; a changed `themeKey` makes mounted Elements re-read their appearance in place. `pageLayout` drops the form's heading for the full-page checkout, which titles the column itself.
- Reactivation consent applies to one exact preview; a replacement preview resets it even when the charge is unchanged. The banner demands acknowledgement (a non-null `checkboxLabel`) only when the preview requires charge confirmation, and confirm sends `confirmReactivation: true` only for a reactivation whose required consent was given.
- Team credit stops from `team_credit_stops`: the yearly list price is the monthly list price, the discount is the struck versus charged yearly price, and `periodChargeUsd` is what the server bills for one whole period of each cycle.
- An unknown served auto top-up status reads as off on the Billing tab card.

## Plan classification and presentation

- Reactivate, cancel and catalog actions follow server capabilities alone; the only client additions are `canCancelPlan` hiding cancel on free and, on legacy billing, checking lifecycle permission, state and sales-managed tier. An unresolved snapshot is not a denial.
- `UnifiedPricingTable` asks per catalog whether any billing write reaching it is permitted, because mapping cards to single capabilities would be unsupported client policy. "Current plan" is a client check because it describes the card, not permission.
- An ended subscription still reports slug, tier and credit stop, so it is buyable again and its stop is not proof of something to resume.
- `tierPricing`: TEAM and ENTERPRISE have no personal catalog key. Tier is unvalidated JSON tested with `typeof` and own-property checks, so prototype keys and new tiers map to null; unknown or missing tiers are sales-managed with plan-neutral wording, and only strict `ENTERPRISE` gets Enterprise wording.
- `isEnterprisePlanSlug` exists only for Enterprise scheduled changes, which carry no other signal; elsewhere compare the tier. The pricing footnote and ended-plan Contact sales share one destination.
- Plan identifiers arrive uppercase from comfy-api and lowercase from cloud, so labels normalize case. Annual plans show the year's credit total because they grant it up front.
- `useBillingContext`: `team-` slugs are legacy per-member plans and `team_per_credit_` slugs carry a credit stop, so the hyphen alone separates them before the stop is populated. `isTeamPlan` ignores `is_active` because the backend folds `billing_status` into it, so paused and payment-failed plans report false. A null subscription in the switcher means not loaded.
- Team credit-stop prices are per-month for both cycles; `price_cents` is authoritative and `stop_usd` names the rung. A subscribed stop missing from the ladder warns and falls back. Yearly discount tiers are 0/5/10/15/20% and monthly halves them, so only yearly is stored.
- Only an ended plan freezes member management; a cancel-scheduled plan stays active, with seat adds allowed, until `cancel_at`. The workspace subscription panel likewise keeps the subscribed treatment for a cancelled plan and offers the subscribe prompt only once it has ended.
- A terminal plan is `subscription_status: ended` or a closed cancelled row, keyed on subscription shape not seats, because an ended plan's `max_seats` collapses to 1. The ended-team treatment needs the team classifier or a sales-managed tier; a tierless terminal payload is a lapsed personal plan owned by the upgrade banner.
- An ended Team plan keeps billing, invoices and reactivation reachable. The never-subscribed upsell is Cloud-only; Local keeps top-up. An ended sales-managed plan keeps showing its prepaid balance.
- Nothing about cancellation is latched; if a webhook outage clears `cancel_at`, the UI follows the data.
- An Enterprise `cancel_at` is an agreed end date: quiet until a two-week window, then a muted notice, never Reactivate or "Renews on". Out-of-credits never applies to Enterprise, and Enterprise and unknown tiers have no billing-notice audience.
- A paid plan with no reported duration shows no allowance total; Free has no duration and Founders Edition is a fixed monthly grant. Depletion needs only the remaining allowance, and the allowance bar is Cloud-only.
- `deriveNextInvoice` returns null for a cancelled or inactive subscription, because the cancelled toast owns that state, and for a non-positive amount, because the free tier can look active; it passes `renewalDate` through untouched and covers only the subscription price until the backend serves an upcoming-invoice amount that includes usage.

## billing-web deployment config

- The backend family comes from the exact serving hostname (no suffix or substring match, so a lookalike cannot claim production); unknown hostnames resolve to `test`, and a recognised `VITE_BILLING_ENV` wins over the hostname, even on production.
- Firebase config comes only from the Cloud origin's `/api/features`, with no build-time fallback, because a session needs token exchange at that origin anyway and baked config fails silently after rotation.
- The Stripe key, SSO flag and web-session probe share the one `/api/features` fetch through account-core; new fields must use the same fetch options.
- The Stripe challenge port reads the key only when needed, callers before a key exists await the in-flight resolution, and per-key port caching compares and writes with no `await` between, so a newer key wins; no key reports the challenge unavailable.
- The checkout UI flag (`checkoutUi.ts`) is one answer per user per tab, failures included, so remounts never show the other checkout; the authenticated read is pinned to the session's workspace. An anonymous visitor's answer is not memoized, so a later signed-in mount still asks. Only the latest user's answer is memoized, so signing in as A, then B, then A in one tab fetches A's answer again and can switch the variant.
- A handoff tab exists only under `local_billing_web`, so it always pays top-ups in the page without reading `unified_billing_settings`.

## billing-web entry links and routing

- The entry URL is routing input only: no token, secret, authoritative price or caller-chosen return URL, and a workspace id is a requested scope, never authorization. (see ADR-BILLING-billing-return-destinations-come-from-a-closed-per-environment-registry)
- `@comfyorg/billing-contract` stays dependency-free and framework-free; `entryFields.ts` is the one table for builder and parser, except an unreadable `promo` is kept exactly as carried and reported to its field instead of refusing the link, never reaching a URL, because a promo code only prefills a field.
- The parser ignores unknown query parameters so a product can add analytics parameters, and validates everything the contract names because the URL is untrusted. A `source` outside `BILLING_SOURCES` reads as no source, and the builder leaves it off the link.
- `parseBillingEntry` accepts a full href or a router's path-and-query (resolved against `CONTRACT_PARSE_BASE`, `https://billing.invalid/`, which is never read back and cannot reach a real host); anything that is not a `/v1` billing route, malformed strings included, is `UNSUPPORTED_VERSION`. `parseUrl` turns strings into a `URL` and a parse failure is a value, not an exception.
- The entry URL builder never throws: failures are coded results carrying no server or caller text. Only the origin of `billingOrigin` is used, and `returnTo` and `ReturnUrlInput.target` are typed `string` because the registry lookup is the real gate.
- A checkout link's `operation` names the unfinished operation checkout resumes instead of whatever the status reports pending; a top-up link's `purchase` is the server-owned purchase every Pay on the page goes through.
- `amount_cents` is the customer's chosen credit amount in whole cents, not a price, capped at $9,999,999.99 with the server's own limits on top. A link's auto top-up is a choice to turn on with the payment, not a price or authorization, and an absent monthly budget means no limit of the customer's own.
- `ReturnUrlInput.workspace` is required so no caller drops it by omission and makes the destination open in the workspace billing acted on; `undefined` names none, and a non-opaque workspace or `reference` is dropped.
- `resolveReturnTarget` returns undefined for an unregistered target or one with no destination in the environment, and a fresh `URL` each call so a caller can append to it. `comfyui_credits` must stay the same URL as the Workshop's credits link; `platform_billing` is Platform's own billing page.
- Free-form identifiers share a charset that excludes path separators, query delimiters and percent escapes.
- Families are production, staging and test, picked by origin: the cloud "staging" distribution points at `testcloud.comfy.org` and maps to `test`.
- The return URL's outcome is coarse; consumers read authoritative state from their own next billing read and must work without it.
- A URL the contract does not describe is an entry error, never a redirect; it is parsed before the auth guard so a bad link explains itself to a signed-out visitor, and the sign-in page keeps the link in `returnTo`. Unreadable full-page checkout and top-up links are their route's own 404.
- Only `public` return pages open without a session; `pending` is not a session.
- The workspace binding (`workspaceBinding.ts`) is tab-scoped, outlives routes, and is read from `window.location` at import because `App` constructs the session client before the first navigation resolves.
- `billingEntry.ts` is a module ref, not a store: the app has no Pinia and the router guard is the only writer.
- `App` keys `BillingShell` by uid and workspace and the shell disposes the billing client on unmount; any new per-account reader must live under it.
- Cancel and resubscribe stay disabled until their capabilities have been re-read.
- `/return/topup` does not move, because shipped Desktop and local builds send hosted top-ups back there.
- Returning means closing this tab; a tab the customer opened directly goes to the product URL instead (`returnToHost`), and only a script-opened tab counts down to close.

## billing-web sign-in and session

- The sign-in mode (`billingWebAuth.ts`) is decided once per load; routing never waits, every phase reads `pending` until it lands, and the credentialed read is never cut short because falling back to this origin's Firebase could sign in a different user. On the shared session, Firebase is touched only after the cookie reports no session.
- `listen()` in `billingWebSession.ts` is the single owner of the lazy identity's `activate()`, bounded by the config fetch's own timeout, so `pending` always resolves to a definite phase. `useBilledScope` serves only views inside the billing shell, which mounts once the mode is decided.
- The sign-in page (`signInState.ts`) is one union with a pure transition; the in-flight popup attempt owns the outcome when Firebase's restore listener also fires. New sign-in paths add reducer events.
- The session client runs with `autoMint: false` and `useSignInController` is the only mint driver, reading the entry binding live, because a warm-up mint would target a stale binding. Leaving the page is driven by the state transition, since the client publishes before the mint promise resolves.
- Requests run against the workspace their JWT was minted for; mints pin the session's workspace because a target-less mint resolves to personal, and a rebind re-establishes the workspace immediately. (see ADR-BILLING-WEB-billing-web-keeps-its-credential-in-tab-scoped-session-storage)
- On `SSO_REQUIRED` with `sso_enabled`, the page offers SSO and signs Firebase out first so the refused account is not restored on return. A workspace refusal returns the customer to the product without the refused workspace and never swaps in personal.
- Sign-in gives its own copy only to a workspace the server named as inaccessible; a malformed or expired Firebase token gets the generic retry prompt, not `hosted.failure`'s catch-all.
- Password recovery is one flow, owned by the Cloud app's forgot-password page (`CLOUD_FORGOT_PASSWORD_URL`); billing-web links there instead of having its own.
- A handoff tab checking a pending payment keeps the ended session's bearer only to read that operation's outcome.

## billing-web full-page checkout

- Every reconcile run reads the server fresh and an overtaken run drops its answer; a lifecycle refusal of recovery is unknown, not "nothing pending". (see ADR-BILLING-WEB-the-full-page-checkout-shows-only-what-a-fresh-server-read-implies)
- `resolving` carries a verdict a recovered operation already reached, so its capture opens on that card, and a success this tab already saw, which ends the page only when the quote is refused (the same link revisited) and otherwise gives way to a form.
- This page's own Pay takes its pending operation's verdict as the card, because a challenge the bank refused never settles the Pay; once the Pay settles, its own verdict, which also knows about re-quotes, has the last word.
- Pay stays locked while money is in flight so a second click cannot charge twice.
- A bfcache restore reconciles, but a page that left for a method's own site reloads, because the challenge it handed over froze.
- `ResultView` recovers the server's pending operation first, then the tab's pointer; a `recover` refusal is shown, and a recovered operation carries no `subscribe` input so retry goes to the form.
- The "couldn't confirm" and "Payment received" screens, and watches whose poll budget ran out, re-read on the parked cadence because the lifecycle stopped and a bank debit can take hours.
- `waiting` is money in flight this page did not send, `unconfirmed` is money whose outcome cannot be learned, `unavailable` is a failed read; an operation parked on a card or a refused challenge belongs to capture and the next Pay resubmits it.
- `returned`, `followed` and `settled` attributions name a plan only from the server's receipt; a tab that arrived on the money or re-opened the challenge counts as the sender, and a sibling's decline sends other tabs to a plain form.
- A terminal reached before its operation arrived takes it, and a later read of the same operation replaces it because credits may since be recorded.
- A Pay refused as pending or settled, unanswered, or rate-limited becomes `reconciling`, never a decline; `unanswered` may have moved money.
- The attempt keeps the quote it was priced on; a refused quote is never paid again, so a failed mandatory re-quote leaves capture.
- `allowed: false` is shown without its free-text reason; a coded 4xx refusal is shown in the server's words. A revisited top-up this tab saw succeed ends on Already completed.
- `CheckoutView`: a payment in flight outranks a new link reusing the view and defers the reprice; an operation found before this page's subscribe keeps its provenance and Pay joins it.
- A challenge is pending only on `authentication_state: requires_action`; a card-parked operation sends neither that nor `action_url`, and a link alone is the hosted invoice page.
- `processing` covers both unconfirmed and past-the-bank intents; this page's Pay counts as past a challenge only once the customer was asked. Phase A can be re-opened, phase B cannot be called back.
- `leavesPage` asks Stripe where the next step runs and treats anything unverifiable as leaving; an embedded challenge re-opens automatically once, but a hosted page never opens without a click.
- Cancel payment is navigation, not an outcome; it is not offered for top-ups or while Stripe's window covers the page, and the page then asks the server to drop the held plan change, with a later Pay waiting for that answer.
- One cancel per challenge; an unsettled cancel is re-asked, and a late read of a canceled operation says nothing new. Only the newest Pay's result may settle the page.
- The quote's identity travels with the charge, and only an immediate quote pins `proration_at`; Cloud quotes a Creator Monthly to Yearly reset as a full charge today with no proration instant.
- A plan change charges the server-side default method and never accepts a new card (#18684).
- An unanswered, pending, conflicting, rate-limited or 5xx top-up is resent unchanged under its idempotency key; only a definitive answer makes the next Pay new.
- A Pay before this origin holds its Stripe key goes to the hosted invoice. Auto top-up without a default card saves the new card for off-session use.
- Promo codes change only while choosing; a code still typed at Pay is priced first and that click ends there. An entry-URL code opens the field typed, never applied; an applied code survives reload in tab-scoped `sessionStorage` and is never written to a URL. The server refuses codes on zero-charge changes.
- A refused promo code leaves the price on screen untouched because a failed re-quote leaves the last quote standing (`usePreviewSubscribe`); the promo entry relies on that instead of restoring the price.
- `cost_today_cents` is already net of promotions and account balance; the pre-deduction amount is `subtotal_cents`, present only when the quote itemizes them.
- A team plan is one tier at many commitments, so team-to-team quotes name the kept and the new plan by their rates, not their tier.
- A $0 quote still collects a payment method, so the summary states what that method will be charged and when.
- Waiting endings offer support instead of Close, because closing the tab changes nothing about money still moving.
- Cancel calls the shared billing commands directly because it is not a checkout; resubscribe runs on the checkout composable because it can need a payment step, whose continuation redirects this tab.
- In a hosted top-up's auto top-up settings an absent monthly limit is sent absent, which the server stores as "no limit".
- `buildSummaryLedger` shows only server-reported numbers; money rows render only when they reconcile with the total, future events render under it, credit counts use whole counts not `_cents`, a `plan` discount gets no row, a sub-allowance grant is dated, keep-subscription consent names the quoted renewal, and a top-up ending never shows a possibly stale balance.
- Cross-tab notices (`operationChannel.ts`) are nudges that trigger a server re-read; only operations this page sent are announced, and notices are stamped because the `storage` fallback fires only on change.
- Only the visible pay action carries the submit phase and the footnote stays mounted while empty, so the page has exactly one live region.

## billing-web telemetry

- One business attempt at a time (`createAttemptTelemetry`): start once immediately before the command, at most one terminal, presses join an open attempt, reactivation-consent demands continue it, and only this tab's attempts get terminals. For cancel, `failed` means refusal before any operation exists.
- PostHog identity is a cookie shared by every `*.comfy.org` page: identify only when the cookie does not already name the user, and sign out only a user who signed in on this page.
- Events wait (bounded) for PostHog flags so `$feature/<flag>` is stamped; exit events send after PostHog drains on `pagehide`. The RUM user is the opaque uid only.
- Sinks and `reportBillingWebError` swallow their own failures so telemetry never breaks billing.
- Only the three billing hosts report to RUM, each under its Cloud family. Client secrets in Stripe return queries and emails in element text are scrubbed, and an error with a sensitive cause is dropped because RUM ignores `beforeSend` edits to causes. New secret-bearing URL parameters must join the masking lists.

## Credit display

- `isSubCreditCharge`: a charge below one credit displays as `<1`, because rounding would show a free run (0) or overstate it (1).
- `formatCurrencyCents` upper-cases the currency code because Stripe sends ISO 4217 codes in lowercase.

## Planless checkout links

- `apps/billing-web/src/router.ts` keeps a planless `/v1/checkout` link only for a tab already signed in when the link is routed whose customer has the full-page checkout flag, because the full-page checkout explains it on billing-web (it shows the plan-unavailable screen, since it has no in-page plan selection); everyone else is sent back to the host (a ComfyUI link to Platform Plans, a Platform link to its registered `return_to`, which can be the Platform account root or another product's page), a signed-out tab at once and a signed-in tab once its checkout UI variant resolves to something other than `full_page`, as ADR-BILLING-WEB-checkout-only-hosts-own-plan-selection rule 3 requires (exception: ADR-BILLING-WEB-full-page-checkout-keeps-planless-checkout-links).
- While the full-page checkout flag is unanswered the router does not apply the link's workspace, though a workspace the tab is already bound to stays bound, and an answer that arrives after a newer navigation does nothing.
- `/v1/pricing` always sends the customer to the host; plan selection still belongs to host apps, and removing the full-page checkout flag returns planless links to the original rule 3.
