# ADR-SECRETS-server-driven-secret-providers: Server-driven secret providers

Date: 2026-12-05

## Status

Accepted

## Context

Users store provider credentials (model downloads and BYOK). These decisions were recorded in code comments in `src/platform/secrets` and moved here under the no-comments policy.

## Decision

- `GET /secrets/providers` is the source of truth for which providers a user can configure. Once it resolves, its list is rendered verbatim, so server-side additions appear without a frontend change and omissions disappear.
- The local provider table is presentation only (label, logo, help text). In the provider selector (`useSecretForm`) a label from the server takes precedence over the local one; the secret list (`SecretListItem`) uses only the local label. An id with no label renders as the raw id, and an id missing from the local table has no logo.
- The default providers are a placeholder while the list loads and seed the disabled selector in edit mode, together with the stored provider. They never include BYOK providers.
- A selection the resolved list no longer offers is dropped.
- Switching provider discards entered or uploaded credentials and invalidates in-flight file reads, so a credential cannot be submitted under another provider.
- JSON credential uploads are capped well above service-account key size so a large file cannot be read into memory or block the main thread.

## Consequences

Adding a provider is a backend change; the frontend only adds optional presentation metadata.
