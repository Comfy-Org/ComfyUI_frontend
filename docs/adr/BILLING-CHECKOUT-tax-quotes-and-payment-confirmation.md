# ADR-BILLING-CHECKOUT-tax-quotes-and-payment-confirmation: Tax quotes and payment confirmation

Date: 2026-12-17

## Status

Proposed

## Context

A subscription preview can bind a charge to a billing address. A manual
top-up quote reports credits for the selected amount, but only Stripe
Checkout can confirm the final charge when Cloud requires hosted payment.

## Decision

Request a subscription quote automatically when the buyer sees a complete
saved address. Keep the plan rate visible during edits and withhold the tax
and total until the current quote arrives. Only Pay authorizes payment.

Show the selected top-up amount plus tax until Stripe displays the exact
total. Keep the original purchase binding across the handoff.

## Alternatives and consequences

A separate address confirmation adds a step without authorizing a charge.
Automatic quoting can add a preview request, so stale responses must never
enable Pay. Estimating top-up tax locally could present a different amount
from the final invoice. The hosted handoff adds a step but lets the buyer
review the exact total before paying.
