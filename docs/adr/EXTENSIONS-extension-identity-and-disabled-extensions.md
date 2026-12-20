# ADR-EXTENSIONS-extension-identity-and-disabled-extensions: Extension Identity and Disabled Extensions

Date: 2026-12-05

## Status

Accepted

## Context

Custom node extensions are registered by name and can be disabled by the user
or by core. These records were moved out of code comments when the repository
adopted a no-comments policy.

## Decision

### Name is the identity

An extension's `name` uniquely identifies it. This is inherited from the
extension ecosystem and is what settings and the disabled list refer to.

### Disabled list is read when extensions load

`disabledExtensionNames` is a ref, not a computed over the setting, because
disabling an extension requires a page reload; changing the list at run time
would not affect extensions already loaded. Each `loadExtensions` run, which
happens on every `GraphCanvas` mount, replaces the set from the setting.

### Always-disabled extensions

Core always disables extensions whose feature it now implements or whose
behaviour it no longer allows:

- `pysssss.Locking`: replaced by core pin/unpin (litegraph.js PR 117).
- `pysssss.SnapToGrid`: replaced by `Comfy.Graph.AlwaysSnapToGrid`; it writes
  global `app.shiftDown` state, which is not allowed since v1.3.12 (issue
  1176).
- `pysssss.FaviconStatus` and `KJNodes.browserstatus`: favicon status is in
  core since v1.20 (PR 3880).

## Consequences

- Renaming an extension is a breaking change for users' settings.
- Removing an entry from the always-disabled list re-enables a conflicting
  extension.
