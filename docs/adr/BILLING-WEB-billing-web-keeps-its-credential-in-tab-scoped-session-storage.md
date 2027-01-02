# ADR-BILLING-WEB-billing-web-keeps-its-credential-in-tab-scoped-session-storage: billing-web keeps its workspace credential in script-readable tab-scoped sessionStorage

Date: 2026-12-05

## Status

Accepted

## Decision

billing-web caches its minted workspace credential (keyed by uid) and the billing operation pointer (keyed by uid and workspace, `operationPointerKey`) in tab-scoped `sessionStorage`, so a reload or a return from a payment provider resumes without a new sign-in round trip and reattaches to the pending operation. This storage is readable by any script on the page, and that is accepted on purpose: an injected script could mint a fresh credential from the signed-in identity anyway, so keeping the credential out of storage would not stop it. What limits the damage is the credential's server-set expiry (`expires_at` from the token exchange). Tab scope bounds only where the stored copy lives, not a copy a script has already read. The Cloud app caches it the same way.

## Considered Options

- Memory only: re-mints on every reload and loses the operation pointer across provider returns.
- `localStorage`: shares one workspace credential across tabs that may be bound to different workspaces.

## Consequences

A security review that proposes moving the credential out of `sessionStorage` must first remove script access to the identity, or the move buys nothing.
