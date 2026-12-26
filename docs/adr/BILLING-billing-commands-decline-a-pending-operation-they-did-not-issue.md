# ADR-BILLING-billing-commands-decline-a-pending-operation-they-did-not-issue: Billing commands decline a pending operation they did not issue instead of joining it

Date: 2026-12-05

## Status

Accepted

## Decision

Every billing command (subscribe, resubscribe, cancel, top-up) issues a server operation and the lifecycle in `@comfyorg/account-core/billing` observes it to a terminal state. Before every start the lifecycle reads status first, so a second charge is never issued over one the server is still settling; if that read fails, the command returns the error without issuing, because a failed start is cheaper than a duplicate charge. Resuming observation from the tab's pointer is `recover()`'s job, not a failed command's.

When the server reports a pending operation of the same kind that this caller did not issue, the command is refused with `OPERATION_ALREADY_PENDING` rather than joined. The status response names no plan, so joining would report someone else's outcome as this caller's success. The one exception is a checkout this tab watches that is parked on a card: the server keeps no link to it and a resubmit is how it resumes. Within one tab and scope, a command of a kind whose start is still in flight joins that start and receives its result, whatever plan it asked for. The lifecycle never creates a replacement operation; it adopts and reattaches to a `billing_op_id` after reloads, focus and returns.

## Considered Options

- Join any pending operation of the same kind: fewer refusals, but can show a success for a plan the customer did not pick.

## Consequences

A new billing command must issue through `lifecycle.begin`. Hosts show a "purchase already in progress" state rather than a failure for this refusal.
