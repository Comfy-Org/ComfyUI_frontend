# ADR-BILLING-billing-return-destinations-come-from-a-closed-per-environment-registry: Billing return destinations come from a closed per-environment registry

Date: 2026-12-05

## Status

Accepted

## Decision

`@comfyorg/billing-contract` defines the versioned URLs every Comfy product uses to send a customer to billing-web and back. The entry URL never carries a caller-chosen return URL. It names a return destination by identifier, and billing resolves that identifier through a closed registry per deployment family (production, staging, test), so a crafted entry URL cannot turn billing into an open redirect. A destination with no confirmed origin in a family stays absent rather than being derived from a sibling hostname, because an unresolved target fails closed. Localhost and desktop return targets are out of scope.

## Considered Options

- A `return_url` parameter validated against an allowlist pattern: flexible, but pattern checks are a recurring source of open-redirect bugs.

## Consequences

Adding a return destination requires a code change with a confirmed origin for each environment it supports. Renaming a parameter after launch requires a `BILLING_CONTRACT_VERSION` bump.
