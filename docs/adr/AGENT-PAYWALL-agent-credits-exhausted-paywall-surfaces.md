# ADR-AGENT-PAYWALL-agent-credits-exhausted-paywall-surfaces: Agent Credits-Exhausted Paywall Surfaces

Date: 2026-12-05

## Status

Accepted

## Context

The agent panel has two paywall surfaces that render the same card and copy. One is inline, attached to the turn whose POST came back 402/`no_funds`. The other is a standing card beside the composer. The rules that gate them were written as comments in `AgentPanelRoot.test.ts`. They were moved here when the repository adopted a no-comments policy.

## Decision

**Standing surface exists.** The inline card was once the only route to `app:agent_paywall_shown`. A user who reached the credit ceiling another way got no upgrade path: for example, a turn that died at the agent runtime's own LLM hop, or a user who did not type again. The standing card reads the funds signal directly and does not wait for a refusal to carry it.

**`null` funds is "not loaded", not "no funds".** Treating `null` as exhaustion would show an out-of-credits card to every funded user on every cold start.

**Wait for the capability read to settle.** An unsettled read cannot say which remediation is right, and a card that names the wrong one is worse than no card. The inline card's impression uses the same gate.

**An unavailable capability read still counts as settled for impressions.** It is settled but not authoritative, and it can leave `canTopUp` guessing true for an owner. Gating on authority alone let the card render and report its Add credits click with no impression behind it.

**No remediation, no standing card.** The `unavailable` presentation has no action, so the standing card stays hidden.

**The inline card wins.** Two cards with identical copy is a bug. The inline card is tied to the refused turn, so the standing card yields to it.

**One impression per exhaustion episode.** The standing card stays present for as long as its visibility conditions hold. Reporting per render would make impressions a function of session length.

## Consequences

Paywall funnel numbers count episodes, not renders. Changes to billing-capability loading states must keep `null` and "unsettled" distinct from exhaustion.
