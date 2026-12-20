# ADR-PACKAGES-ACCOUNT-UI-account-ui-sign-up-and-checkout-constraints: Account UI Sign-Up and Checkout Constraints

Date: 2026-12-05

## Status

Accepted

## Context

`@comfyorg/account-ui` holds the shared sign-up gating (Turnstile, region gate) and the billing view layer, including the Stripe payment form, used by the cloud app and billing-web. Builds on ADR-PACKAGES-ACCOUNT-UI-payment-ui-belongs-to-the-shared-account-ui-package. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### Sign-up gating (`auth/TurnstileWidget.vue`, `auth/turnstileGate.ts`, `auth/regionGate.ts`, `auth/regionProbe.ts`)

- The widget reports `unavailable` when the script fails to load, the challenge errors, or nothing resolves within 9 s, so a broken or blocked widget never permanently blocks sign-up.
- Turnstile tokens are single-use: after a failed submit the token is cleared and a fresh challenge requested. A solved token can expire silently (about 300 s, for example in a backgrounded tab), so expiry requests a new challenge and re-arms the timeout.
- The submit gate waits for a token in shadow mode as well as enforce mode, so shadow mode's token cannot race the challenge.
- The region gate always leaves `pending` and must not be raced against a timeout, which would decide `allowed` while a real `blocked` answer is in flight.
- Probe requests have an independent deadline because an abort signal alone does not settle a request the browser never resolves; the body read runs inside the deadline.

### Billing view layer (`billing/billingClient.ts`, `billing/usePaymentAttempt.ts`, `billing/checkout/checkoutCopy.ts`)

- The host owns the billing client's lifetime and must call `disposeBillingClient` when the session scope ends; composables never dispose what they are handed, because a shared client cannot be torn down by whichever component unmounts first. A retained reader keeps serving the previous account's data.
- A resumed operation's continuation is not re-entered on mount, because nothing the customer did asked for it.
- Interpolated copy is typed functions so the package carries no i18n runtime and a host cannot leave a placeholder unfilled.

### Stripe payment form (`billing/stripe/StripePaymentForm.vue`, `billing/stripe/index.ts`, `billing/checkout/CheckoutSubscribeConfirm.vue`, `billing/checkout/CheckoutTransitionConfirm.vue`)

- The Stripe surface is its own entry point so a host that wants only the composables never installs `@stripe/stripe-js`.
- Stripe Elements are created on mount from amount and currency, and `elements.update` follows later changes to either. A failed creation latches the "payment options are unavailable" error; that includes a missing publishable key or payment-method configuration id and mounting before the quote arrives, so the confirm waits for the quote.
- The Address Element is the single billing-address source; the card's own address fields are disabled so the issuer never receives an address that contradicts the one collected for AVS.
- Stripe's card mandate text is disabled because the host's terms note carries the recurring-charge authorization.
- No confirmation token is emitted after unmount, because the customer may have left the checkout while the token was minting and a confirm would charge them.
- Stripe takes appearance as concrete values, so theme tokens are resolved against the form's own theme root.
- Reactivation consent applies to one exact preview; a replacement preview resets it even when the displayed charge is unchanged.

## Consequences

- Hosts must wire `disposeBillingClient` into sign-out and workspace switches.
- Any change that mounts Stripe Elements earlier must also handle re-initialization.
