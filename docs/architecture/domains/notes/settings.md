# Settings notes

Constraints that code in the `settings` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Setting ids and categories

- Settings are marked deprecated, never removed, so an id never comes back with a different meaning; `pysssss.SnapToGrid` keeps its original id so existing users keep their value without a migration.
- `SettingParams.category` defaults to the id split on dots; because renaming an id breaks stored values, `category` is how a setting moves, and like ids, category values must be unique.

## Store and change handlers (`@comfyorg/settings-core`)

- A failed write during load leaves `settingStore` loadable, because GraphCanvas rethrows before registering any core setting and the app would not start.
- `callHandler` absorbs a throw or rejection from `SettingParams.onChange`, because it is public extension API and `set()` persists only after awaiting it, so a third-party failure would otherwise discard the user's change; failures log at `warn` because RUM collects `console.error`.
- `set` starts the handler before notification, so extensions observe the change at the same point, but awaits it before writing this setting, because a handler that writes other settings must finish first or the requests race in the backend's read-modify-write.

## Migrations and defaults

- `persistMigration` swallows a failed migration write, because migrations run inside the boot-critical loader where a rejection becomes `settingStore.error` and stops the app; the migrated value is already in memory and the next load retries while the migration's guard still holds. A partial write is not retried: when the zoom migration stores the new key but fails to clear the old one, the next load skips it and the stale old key stays on the server. New migrations must be idempotent and must not throw out of `load()`.
- `Comfy.UseNewMenu` migrates the retired `Floating` value to `Top`, because the action bar now floats when dragged off its docked position (`ComfyActionbar`'s undocked state).
- `getVersionedDefaultValue` excludes `Comfy.InstalledVersion` from install-version defaults to avoid an infinite loop.

## Navigation mode presets

- `CANVAS_NAVIGATION_PRESETS` has no pair for `custom`, because `custom` means "whatever the user set".
- The override defaults must describe the Navigation Mode a fresh profile resolves to, or the override handlers demote it to `custom` on first load.
- Picking a preset writes the overrides it implies; those writes must not read back as a hand-picked override that demotes the mode to `custom`.

## Global settings API

- `globalSettingsApi` requests refuse redirects, because the Fetch standard drops `Authorization` on a cross-origin redirect but not a custom header, and off Cloud the credential is a non-expiring `X-API-KEY`; these endpoints never redirect, so a redirect is surfaced as a failure.

## Settings dialog

- The app shell registers the settings dialog component, because its subtree opens the settings dialog itself and a direct import would form a cycle (see ADR-MODULES-ACCESSORS-late-bound-accessors-break-import-cycles).
- Header collapse is shared module state, because the dialog is a singleton and the panel that scrolls is not the component that renders the header.
- Header collapse uses separate collapse and expand thresholds, because collapsing grows the scroller and can clamp `scrollTop`, which would flip-flop with one threshold; it resets on panel change and unmount so a reopen does not start collapsed.
- `useSettingsUrlLoader` strips `?settings=` in a single replace whatever its value and resolves only after the replace settles, so the next URL loader reads a clean query.
- If that `router.replace` rejects, the error is logged and the loader still resolves; if it resolves with a navigation failure, such as another navigation cancelling it, nothing is logged. Either way `settings` can remain in the query.
- A setting's `sortOrder` orders it within its group: higher values appear first, and a setting without one counts as 0.

## Form controls

- `FormColorPicker` keeps typed text as a free-text draft and commits it only on blur or Enter when it parses as 6- or 8-digit hex, so partial input such as `#f` does not round-trip through the picker and snap to black.

## Navigation mode migration

- `migrateCanvasNavigationOverrides` in `@comfyorg/settings-core` persists, in `load()` (so it is awaited and independent of `CORE_SETTINGS` registration order) and before anything reads the defaults, the per-behaviour overrides (Left Mouse Click Behavior, Mouse Wheel Scroll, added in 1.27.4) that match a `Comfy.Canvas.NavigationMode` preset stored before 1.27.4, because the stored mode is the only record of the user's choice and the defaults describe a different mode.
- Profiles that already loaded a 1.27.4+ build had the mode demoted to `custom` without the overrides being written; their original choice is unrecoverable, so they stay `custom` and the user picks a preset again, because rewriting stored overrides to a guessed preset would discard overrides the user really picked.
- Any future change to the navigation overrides must keep the distinction between a stored preset and an explicit override.
