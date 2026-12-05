# ADR-SETTINGS-0102: Settings, Feature Flags and Secret Providers

Date: 2026-12-05

## Status

Accepted

## Context

Settings are persisted per user, read by extensions, and shown in a singleton
dialog that can be deep-linked. `@comfyorg/settings-core` persists user
settings and runs `onChange` handlers supplied by core and extensions.
`Comfy.Canvas.NavigationMode` gained per-behaviour override settings in
1.27.4, which needed rules for migrating stored modes. `useFeatureFlags`
resolves server flags with different safety needs, and flags can be
overridden locally and per tab. Users store provider credentials (model
downloads and BYOK) in Cloud secrets. These decisions were recovered from code
comments in the comment purge.

## Decision

### Setting ids and categories

- Settings are marked deprecated rather than removed, so an id never comes
  back with a different meaning. `pysssss.SnapToGrid` keeps its original id so
  existing users keep their value without a migration.
- `SettingParams.category` defaults to the id split on dots. Renaming an id to
  move it breaks stored values, so `category` overrides it; like ids, category
  values must be unique.

### Store robustness and change handlers

- A failed write during load leaves the store loadable, because GraphCanvas
  rethrows before registering any core setting and the app would not start.
- `SettingParams.onChange` is public extension API and `set()` persists only
  after awaiting it, so a throw or rejection is absorbed (`callHandler`);
  otherwise a third-party failure would discard the user's change. Failures
  log at `warn` because RUM collects `console.error`.
- In `set`, the handler starts before notification, so extensions observe the
  change at the same point, but is awaited before this setting is written: a
  handler that writes other settings must finish first, or the requests race
  in the backend's read-modify-write.

### Migrations and defaults

- Migrations run inside the boot-critical loader, where a rejection becomes
  `settingStore.error` and stops the app from starting. A failed migration
  write is swallowed (`persistMigration`); the migrated value is already in
  memory and the next load retries.
- `Comfy.InstalledVersion` is excluded from install-version defaults
  (`getVersionedDefaultValue`) to avoid an infinite loop.

### Navigation mode presets and migration

- `custom` has no preset pair in `CANVAS_NAVIGATION_PRESETS` because it means
  "whatever the user set".
- The override defaults must describe the Navigation Mode a fresh profile
  resolves to, or the override handlers demote it to `custom` on first load.
- Picking a preset writes the overrides it implies; those writes must not read
  back as a hand-picked override that demotes the mode to `custom`.
- A Navigation Mode stored before the Left Mouse Click Behavior and Mouse
  Wheel Scroll settings shipped (1.27.4) is the only record of that choice, so
  `migrateCanvasNavigationOverrides` persists its overrides to match the
  stored preset in `load()`, before anything reads the defaults, which
  describe a different mode. Running in `load()` makes it awaited and
  independent of `CORE_SETTINGS` registration order.
- Profiles that already loaded a 1.27.4+ build have the mode demoted to
  `custom` with the overrides never written. The original choice is
  unrecoverable, so they are deliberately left as `custom`. Rewriting a stored
  override to match the mode would discard a real user preference.

### Global settings API

Requests refuse redirects. The Fetch standard drops `Authorization` on a
cross-origin redirect but not a custom header, and off Cloud the credential is
a non-expiring `X-API-KEY`. The agent's own HTTP path already refuses
redirects; these endpoints never redirect, so a redirect is surfaced as a
failure.

### Settings dialog

- The dialog component is registered by the app shell, because its subtree
  opens the settings dialog itself and a direct import would form a cycle (see
  ADR-MODULES-ACCESSORS-0046).
- Header collapse is shared module state, because the dialog is a singleton
  and the panel that scrolls is not the component that renders the header. It
  uses separate collapse and expand thresholds, because collapsing grows the
  scroller and can clamp `scrollTop`, which would flip-flop with one
  threshold. It resets on panel change and unmount so a reopen does not start
  collapsed.
- `?settings=` is stripped in a single replace whatever its value, and the
  loader resolves only after the replace settles, so the next URL loader reads
  a clean query. If `router.replace` rejects, the error is logged and the
  loader still resolves; if it resolves with a navigation failure, such as
  when another navigation cancels it, nothing is logged. Either way `settings`
  can remain in the query.

### Feature flag resolution (`useFeatureFlags`)

Every flag uses one of these policies:

- Strict Boolean flags (`resolveStrictBooleanFlag`), such as payment flow
  flags, count only a literal `true`; malformed values or failed lookups
  resolve false. They need no auth gate because the server returns a concrete
  `false` to anonymous callers. `v1PaymentRecovery` is the exception: it
  selects backend behaviour and follows the per-user Cloud-only policy.
- Per-user Cloud-only backend flags are false off Cloud and fall back to the
  cached session value during the auth window, so anonymous bootstrap config
  cannot route a user to the wrong backend.
- Allowlist flags are off until the first authenticated answer, then fall back
  to that in-memory answer on refresh failure for a bounded window. The answer
  expires after that window and is dropped at once by an authenticated 401 or
  403, an anonymous config load or an invalidation. They are never read from
  storage: a persisted grant made browsers disagree for the same account.

### Feature flag overrides

- Flags can be overridden locally (`ff:` in localStorage, dev builds only) and
  per tab through `?ff=` links.
- Session overrides apply only to Comfy employees. Every flag can be
  overridden by `?ff=`, so the employee check in `isComfyEmployee` is the only
  thing between a shared link and the app's behaviour; it fails closed, so a
  link given to a customer is inert. It reads the identity modules rather than
  `authStore`, because `authStore` imports `useFeatureFlags` and would pull the
  whole app module graph into every flag read. A web-session sign-in has no
  Firebase user, so its server-verified user also counts.
- `getSessionOverride` captures the request into `sessionStorage` on first
  read, so it survives reloads and in-app navigation but dies with the tab.
  Capture happens before authentication resolves; the employee check is
  re-evaluated on every read with no reactive dependency, so a flag flips on
  the next read after the user is known.
- `getDevOverride` and `getSessionOverride` return `undefined` for "no
  override", because `null` is a valid JSON override value.

### Secret providers (`src/platform/secrets`)

- `GET /secrets/providers` is the source of truth for which providers a user
  can configure. Once it resolves, its list is rendered verbatim, so
  server-side additions appear without a frontend change and omissions
  disappear.
- The local provider table is presentation only (label, logo, help text). In
  the provider selector (`useSecretForm`) a label from the server takes
  precedence over the local one; the secret list (`SecretListItem`) uses only
  the local label. An id with no label renders as the raw id, and an id
  missing from the local table has no logo.
- The default providers are a placeholder while the list loads and seed the
  disabled selector in edit mode, together with the stored provider. They
  never include BYOK providers.
- A selection the resolved list no longer offers is dropped.
- Switching provider discards entered or uploaded credentials and invalidates
  in-flight file reads, so a credential cannot be submitted under another
  provider.
- JSON credential uploads are capped well above service-account key size so a
  large file cannot be read into memory or block the main thread.

## Consequences

- Removing a setting means deprecating it.
- Extension failures cannot block setting persistence.
- New migrations must be idempotent and must not throw out of `load()`.
- Users already demoted to `custom` keep that mode and must pick a preset
  again themselves. Any future change to the overrides needs the same
  distinction between a stored preset and an explicit override.
- New flags must pick one of the resolution policies explicitly.
- Session overrides must never be honoured without the employee check, and the
  check must not move into a module that imports feature flags.
- Adding a secret provider is a backend change; the frontend only adds
  optional presentation metadata.
