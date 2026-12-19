# User secrets notes

Constraints that code in the `secrets` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Provider presentation

- In the provider selector (`useSecretForm`) a label from the server takes precedence over the local one; the secret list (`SecretListItem`) uses only the local label.
- In create mode the default providers are offered until `GET /secrets/providers` succeeds; a failed request leaves the list `null`, so they stay offered without backend confirmation. They also seed the disabled selector in edit mode, together with the stored provider; they never include BYOK providers.

## Secret form

- Switching provider discards entered or uploaded credentials and invalidates in-flight file reads, so a credential cannot be submitted under another provider.
- JSON credential uploads are capped well above service-account key size, so a large file cannot be read into memory or block the main thread.

## Server provider list

- `GET /secrets/providers` is the source of truth for which providers a user can configure. Once it resolves its list is rendered verbatim, so server-side additions appear and omissions disappear, including a selection the list no longer offers, because the backend rolls out or withdraws providers such as BYOK per user and a frontend-owned list would need a release per change and could offer providers the backend rejects.
- The local provider table in `src/platform/secrets` is presentation only (label, logo, help text), and its labels are brand names that are not translated; an id missing from it renders with its raw id and no logo. Adding a provider is a backend change, and the frontend only adds optional presentation metadata.
