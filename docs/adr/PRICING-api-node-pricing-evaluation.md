# ADR-PRICING-api-node-pricing-evaluation: API Node Pricing Evaluation

Date: 2026-12-05

## Status

Accepted

## Context

API node price badges are declared by the backend (`price_badge`) as JSONata expressions evaluated in the frontend. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

- JSONata 2.x `evaluate` is async, so `useNodePricing` exposes a synchronous getter returning the cached or last-known label, evaluates asynchronously into a per-node signature cache, and bumps a reactive tick (`pricingTick`, read inside `getNodeDisplayPrice`) when a result lands. In Vue nodes mode a per-node revision ref is bumped instead so only that node re-renders.
- A failed evaluation caches an empty label for its signature so it is not retried repeatedly.
- `scanPartnerNodesInGraph` is synchronous and unthrottled because it gates queue decisions; the reactive list is throttled leading + trailing so the gate reacts immediately while drags rescan at most twice per burst.

## Consequences

Price labels never block rendering; consumers must read through the getter to subscribe to updates.
