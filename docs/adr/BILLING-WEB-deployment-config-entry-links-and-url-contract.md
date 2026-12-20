# ADR-BILLING-WEB-deployment-config-entry-links-and-url-contract: billing-web Deployment Config, Entry Links, and URL Contract

Date: 2026-12-05

## Status

Accepted

## Context

billing-web is one static build served on several hostnames. It must talk to the matching Cloud family and Firebase project, and read rollout flags without showing a customer two different checkouts. Products open it with an entry link that names an intent, a product, a return target and usually a workspace. `@comfyorg/billing-contract` defines the versioned URLs every Comfy product uses to send a customer to billing-web, and that billing-web uses to send them back. The app has to explain bad links, keep the workspace binding across its own navigations, and never serve one account's data to another. These rules build on ADR-BILLING-WEB-static-spa-boundary and ADR-AUTH-WORKSPACE-workspace-deep-link-contract. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### Deployment config is derived from the serving origin and Cloud

- **Backend family (`env.ts`).** The family comes from the serving hostname, the
  one fact guaranteed to match the deployment. A mismatch is silent and total:
  wrong backend, CORS-blocked, no fallback. Only exact hostnames match, because a
  suffix or substring match would let a lookalike domain claim production. An
  unrecognised hostname resolves to `test`. `VITE_BILLING_ENV` is meant for
  what the hostname cannot express, such as staging and preview, but
  `resolveDeployedBillingWebEnv` checks it first: any recognised value wins
  over the hostname, including on a production hostname.
- **Firebase (`firebase.ts`).** The Firebase identity comes only from the Cloud
  origin's `/api/features`, with no build-time fallback. A usable session comes
  only from token exchange at that same origin, so a fallback buys nothing during
  an outage. A stale baked-in config would fail silently after a project
  rotation.
- **Shared features fetch (`stripeKey.ts`, flags).** The Stripe key, SSO flag and
  web-session probe all read the same `/api/features` document through
  account-core, which dedupes by origin and timeout. account-core keeps its memo
  once the document has either field, so a retry reuses the resolved fetch and
  refetches only after a real load failure.
- **Stripe key timing (`awaitBillingWebStripeKey`,
  `createDeferredStripeChallengePort`).** `useCheckout` captures its challenge
  port once, so the port reads the key only when a challenge needs it. Callers
  that can run before any key exists, such as a challenge recovered on reload,
  await the in-flight resolution instead of reading a snapshot. Ports are cached
  per key, and the comparison and cache write happen with no `await` between
  them, so a newer key always wins. No key reports the challenge unavailable.
- **Checkout UI flag (`checkoutUi.ts`).** One answer per user per tab, failures
  included. The memo holds only the most recent user, so signing in as another
  user and back fetches the flag again and can get a different answer. A remount (such as a workspace switch) settles to the same variant, so a
  customer never sees the other checkout. The authenticated flag read is pinned
  to the workspace the session already holds, because a target-less
  `ensureFresh` would mint for the personal workspace and remount the view.

### Entry links, routing, and billing scope lifetime

- **Entry errors (`router.ts`, `App.vue`).** A URL the contract does not describe
  is an entry error, never a redirect, because redirecting would hide the
  misdirected link. The entry is parsed before the auth guard, so a bad link
  explains itself even to a signed-out visitor: signing in would not repair it,
  and an entry error outranks the session. The sign-in page keeps the link in
  `returnTo`. The catch-all route only keeps the table total. Full-page
  checkout and top-up links that cannot be read are their route's own 404, which
  needs the variant and therefore a signed-in session.
- **Access.** Only `public` return pages open without a session. `pending` is not
  a session. A restored identity that mints later is carried back by the
  sign-in page's redirect.
- **Planless checkout links.** Only a tab that is already signed in when the link
  is routed, and whose customer has the full-page flag, keeps a planless
  checkout. Everyone else is sent synchronously to plan selection. The tab stays
  unbound until the flag answers, and an answer that arrives after a newer
  navigation does nothing.
- **Workspace binding (`workspaceBinding.ts`).** The binding is tab-scoped and
  outlives routes, because the route-scoped entry is overwritten by the app's
  own navigations. It is read from `window.location` at import time, because
  `App` constructs the session client in `setup()` before the router's first
  navigation resolves.
- **Entry state (`billingEntry.ts`).** A module ref, not a store: the app has no
  Pinia, the router guard writes the entry once per navigation, and every
  surface only reads it.
- **Scope lifetime (`BillingShell`).** `App` keys the shell by uid and workspace,
  and the shell's unmount disposes the billing client. Composables never dispose
  what they are given, so a sign-out or a switch can never keep serving the
  previous account's balance, plans or cards.
- **Subscription actions.** Cancel and resubscribe stay disabled until the
  capabilities behind them have been read again, so a second click never acts
  on stale answers.
- **Leaving.** Products open billing in a new tab, so returning means closing
  this tab. A tab the customer opened directly cannot close itself and goes to
  the product URL instead (`returnToHost`). Invoices live in the provider's
  portal, as in the cloud app.

### Billing URL contract

- The entry URL is routing input only. It never carries a token, JWT, provider secret, authoritative price, or caller-chosen return URL. A workspace id is a requested scope, never an authorization. `BILLING_CONTRACT_VERSION` lets names change without stranding deployed products. Embedded versus hosted payment is decided by the SDK core, not here. The package stays dependency-free and framework-free so products, the billing app and non-Vue hosts share one definition.
- `entryFields.ts` holds one table so the builder and parser cannot drift. The exception is `promo`: an unreadable promo code is reported to its field instead of refusing the link, because it only prefills a field.
- Every free-form identifier shares a charset narrower than URLs allow, so nothing that passes it can carry a path separator, query delimiter or percent escape into another URL.
- Return destinations are a closed registry keyed by identifier, resolved per environment, so a crafted entry URL cannot make billing an open redirect. A target with no confirmed origin in a family stays absent rather than derived from a sibling hostname, because an unresolved target fails closed. Localhost and desktop return targets are out of scope.
- There are three deployment families (production, staging, test), and a host picks its family by origin, not build label: the cloud app's "staging" distribution points at `testcloud.comfy.org` and maps to `test`; `staging` means `stagingcloud.comfy.org`.
- The return URL's outcome is deliberately coarse. A consumer routes on it but reads authoritative state from its own next billing read, and must work when the outcome and reference are missing, since a customer can close the tab or arrive by bookmark.

## Consequences

- A new production hostname requires a code change to the host map.
- Adding a field from `/api/features` must use the same fetch options, or it
  costs a second request.
- Routes must not redirect on parse failure.
- Any new per-account reader must live under `BillingShell` so its lifetime ends
  with the scope.
- Adding a return destination requires a confirmed origin for each environment it supports.
- Renaming a parameter after launch requires a contract version bump.
