# ADR-SETTINGS-setting-store-dialog-handlers-and-migrations: Setting Store, Settings Dialog, Change Handlers, and Migrations

Date: 2026-12-05

## Status

Accepted

## Context

Settings are persisted per user, read by extensions, and shown in a singleton dialog that can be deep-linked. `@comfyorg/settings-core` persists user settings and runs `onChange` handlers supplied by core and extensions. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### Setting store, settings dialog and global settings

#### Setting ids are never reused

Settings are marked deprecated rather than removed, so an id never comes back
with a different meaning. `pysssss.SnapToGrid` keeps its original id so
existing users keep their value without a migration.

#### Store robustness (`settingStore`)

A failed write during load leaves the store loadable, because GraphCanvas
rethrows before registering any core setting and the app would not start. An
extension `onChange` failure is isolated, because `set()` persists only after
awaiting it and the user's change would otherwise be lost.

#### Navigation presets

The override defaults must describe the Navigation Mode a fresh profile
resolves to, or the override handlers demote it to `custom` on first load.
This is tested as a relationship, not fixed values.

#### Global settings API

Requests refuse redirects. The Fetch standard drops `Authorization` on a
cross-origin redirect but not a custom header, and off Cloud the credential is
a non-expiring `X-API-KEY`. The agent's own HTTP path already refuses
redirects; these endpoints never redirect, so a redirect is surfaced as a
failure.

#### Settings dialog

- The dialog component is registered by the app shell, because its subtree
  opens the settings dialog itself and a direct import would form a cycle (see
  ADR-MODULES-ACCESSORS-late-bound-accessors-break-import-cycles).
- Header collapse is shared module state, because the dialog is a singleton
  and the panel that scrolls is not the component that renders the header.
  It uses separate collapse and expand thresholds, because collapsing grows
  the scroller and can clamp `scrollTop`, which would flip-flop with one
  threshold. It resets on panel change and unmount so a reopen does not start
  collapsed.
- `?settings=` is stripped in a single replace whatever its value, and the
  loader resolves only after the replace settles, so the next URL loader reads a
  clean query. If `router.replace` rejects, the error is logged and the loader
  still resolves; if it resolves with a navigation failure, such as when another
  navigation cancels it, nothing is logged. Either way `settings` can remain in
  the query.

### Change handling and migration ordering in `@comfyorg/settings-core`

#### Handler isolation (`callHandler`)

`SettingParams.onChange` is public extension API and the caller persists only after awaiting it, so a throw or rejection is absorbed; otherwise a third-party failure would discard the user's change. Failures log at `warn` because RUM collects `console.error`.

#### Handler ordering (`set`)

The handler starts before notification, so extensions observe the change at the same point, but is awaited before this setting is written: a handler that writes other settings must finish first, or the requests race in the backend's read-modify-write.

#### Migration persistence (`persistMigration`)

Migrations run inside the boot-critical loader, where a rejection becomes `settingStore.error` and stops the app from starting. A failed migration write is swallowed; the migrated value is already in memory and the next load retries.

#### Canvas navigation presets (`CANVAS_NAVIGATION_PRESETS`, `migrateCanvasNavigationOverrides`)

`custom` has no preset pair because it means "whatever the user set". A Navigation Mode stored before the Left Mouse Click Behavior and Mouse Wheel Scroll settings shipped (1.27.4) is the only record of that choice, so its overrides are materialised in `load()` before anything reads the defaults, which would otherwise demote the mode to `custom`. Running in `load()` makes it awaited and independent of `CORE_SETTINGS` registration order.

#### Versioned defaults (`getVersionedDefaultValue`)

`Comfy.InstalledVersion` is excluded from install-version defaults to avoid an infinite loop.

#### Categories (`SettingParams.category`)

The category defaults to the id split on dots. Renaming an id to move it breaks stored values, so `category` overrides it; like ids, category values must be unique.

## Consequences

- Removing a setting means deprecating it.
- Extension failures cannot block setting persistence.
- New migrations must be idempotent and must not throw out of `load()`. Extension `onChange` handlers cannot block saves.
