# ADR-BILLING-WEB-the-full-page-checkout-shows-only-what-a-fresh-server-read-implies: The full-page checkout shows only what a fresh server read implies about money

Date: 2026-12-05

## Status

Accepted

## Decision

billing-web's full-page checkout takes real payments, and a reload, a provider return, a bfcache restore, a sibling tab, a 3DS window or a slow bank can each leave the page out of step with the server. The page therefore never renders the payment form until a reconciliation read of the live operation has answered, and every screen that mentions money is derived from a fresh server read (`useFullPageCheckout`, `checkoutPage.ts`). A provider return lands on the checkout's own entry URL (`checkoutReturnUrl`) as a fresh mount; that URL carries the customer's choices (plan, team credit stop, promotion code, workspace) but never an outcome, which only the server read supplies. When the server's answer is unknown, the page shows a state that claims nothing (`unconfirmed`, `unavailable`, `reconciling`), never a fresh form over a pending charge and never a decline it cannot prove. Only the tab that sent a payment shows its verdict, and only that tab's own Pay may name the plan it quoted when the server's receipt names none.

## Considered Options

- Optimistic UI from local state and URL parameters: faster, but can tell a customer who paid that nothing happened, or show success that did not happen.

## Consequences

Slow or failing reads show neutral or locked states. The page depends on server behaviours (processing semantics, parked operations, cancel settling); if the server changes them, this decision must be revisited. Tests should cover sibling-tab, reload and bfcache paths.
