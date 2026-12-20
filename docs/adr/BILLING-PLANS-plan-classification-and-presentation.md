# ADR-BILLING-PLANS-plan-classification-and-presentation: Plan classification and presentation

Date: 2026-12-05

## Status

Accepted

## Context

Billing surfaces (pricing table, subscription panel, banners, credits tile, members panel) classify the served plan and decide what to show and offer. ADR-API-SERVER-FACTS-server-facts-are-rendered-not-derived says server facts are rendered, not derived. The decisions below record where classification still happens on the client and why. They were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### Plan selection stays out of billing-web

The avatar menu never sends plan selection to billing-web, whatever `hosted_billing_destination` says. billing-web's `/v1/pricing` has no personal/team tabs, cycle toggle or credit slider, and rejects per-credit Team plans. The menu calls `showPricingTable`, which opens the platform Plans page (`openPlatformPlans`); with `billingNewUxEnabled` it hands off there only, offering a link dialog if the tab is blocked, and without the flag it falls back to the in-app pricing table when the tab is blocked or a checkout is resuming. Only checkout, started from a Subscribe click inside the table, hands off to billing-web. The pricing step is kept mounted (`v-show`) so plan, cycle and credit stop survive a trip to the confirm step and back.

### Capabilities decide lifecycle actions

Reactivate, cancel and catalog actions follow the server capabilities alone; billing-api `hideLifecycleCapabilities` closes them for sales-managed tiers and the client adds no guard on top, except that `canCancelPlan` also hides cancel on the free tier and, on the legacy billing path, still checks lifecycle permission, subscription state and the sales-managed tier itself. In `UnifiedPricingTable` each catalog asks whether any billing write reaching it is permitted, because mapping cards to single capabilities would be client policy the response gives no basis for. An unresolved capability snapshot is not a denial: the CTA stays live and the checkout endpoint answers. Whether a card is the current plan describes the card, not permission, so it stays a client check. An ended subscription still reports its slug, tier and credit stop, so it is buyable again and its stop is not proof of something to resume.

### Tier classification (`tierPricing`)

- TEAM and ENTERPRISE have no personal catalog key. TEAM is workspace-level; ENTERPRISE is sales-managed.
- Tier is unvalidated backend JSON. Membership is tested with `typeof` and own-property checks, so non-strings and prototype keys (`constructor`, `toString`) map to null, and a new ingest tier maps to null instead of breaking the build.
- An unrecognized or missing tier is sales-managed and borrows no price, benefit or self-serve claim. Strict `ENTERPRISE` drives Enterprise wording only; unknown tiers keep the sales route with plan-neutral wording.
- An Enterprise scheduled change has only its slug as a signal, so `isEnterprisePlanSlug` exists for that path; everywhere else compare the tier.
- `ENTERPRISE_URL` is shared by the pricing footnote and ended-plan Contact sales so the destination cannot drift.
- Annual plans grant the year's credits up front, so a yearly cycle shows the year total.
- Plan identifiers arrive uppercase from comfy-api and lowercase from cloud, so labels normalize case.

### Team plan identity (`useBillingContext`)

Legacy per-member team plans use a `team-` slug; per-credit plans use `team_per_credit_` and carry a credit stop. The hyphen alone separates them, so a new subscription is never misrouted before its stop is populated. `isTeamPlan` does not depend on an active subscription: paused and payment-failed plans report `is_active=false`, which is when banners most need to know it is a team plan. The switcher's subscribed flag ignores a null subscription, which only means not loaded yet.

### Team pricing

Credit-stop prices are per-month figures for both cycles; `price_cents` is the authoritative charge and `stop_usd` only names the rung. A subscribed stop missing from the ladder means stale data, so pricing warns and falls back rather than misprice. The yearly discount tiers are 0/5/10/15/20%; monthly halves them (PRD: GA Team Billing), so only the yearly figure is stored.

### Ended and cancelled plans

- Only an ended plan freezes member management. A cancel-scheduled plan stays active until `cancel_at` and the backend allows seat adds throughout.
- A terminal plan is `subscription_status: ended` or a cancelled row whose access has closed, which stale payloads can still carry. The treatment is keyed on subscription shape, not seats, because an ended plan's `max_seats` collapses to 1.
- The ended-team treatment needs a known signal: the team classifier or a sales-managed tier. A tierless terminal payload is treated as a lapsed personal plan, which the upgrade banner owns.
- An ended Team plan keeps its inactive treatment so billing, invoices and reactivation stay reachable. The never-subscribed upsell is Cloud-only; Local keeps top-up instead.
- An ended sales-managed plan keeps showing its prepaid balance, because the note beside it says the credits return when the plan is restored.
- Nothing about cancellation is latched: if a webhook outage clears `cancel_at`, the UI follows the data.

### Enterprise end dates

An Enterprise `cancel_at` is an agreed end date (pilot term or sales cancellation); the two cannot be told apart and are rendered the same: quiet until a two-week window, then a muted ending notice, never a Reactivate action and never a "Renews on" row, because Enterprise bills yearly upfront and an end-dated contract will not renew. Enterprise payment and credit lifecycles go through sales, so out-of-credits never applies. Enterprise and unknown tiers have no billing-notice audience.

### Credits display

A paid plan with no reported duration shows no allowance total rather than guessing monthly; Free has no duration and Founders Edition is a fixed monthly grant. Depletion needs only the remaining allowance. The allowance bar is Cloud-only.

### Downgrade confirmation

When a cancelled plan is resumed by a change, the backend requires explicit confirmation of the charge. If the dialog's amount or status is corrected in place, the typed acknowledgment resets, because it was given for a charge the user no longer sees.

### Other surfaces

Invoice history lives in Stripe by design; the Invoices tab shows the upcoming charge and links out, hiding the amount while paused. A top-up parked with no link explains the wait instead of offering a restart the server would refuse, and leaving it keeps the pending-top-up marker so the balance refreshes on return. The usage log drops its rows when a read is superseded, because a switch between workspaces on the same billing mode does not remount the table.

## Consequences

New plan kinds must fail closed to the sales presentation until the client knows them. Client-side classification listed here should shrink as the server serves the facts directly.
