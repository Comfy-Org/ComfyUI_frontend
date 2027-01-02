# ADR-EXTENSION-RUNTIME-window-globals-exist-only-for-extensions: window.app and window.graph exist only for extensions; first-party code uses useApp()

Date: 2026-12-05

## Status

Accepted

## Decision

Custom node extensions and users at the browser console reach the running app
through `window.app` and `window.graph`, so both globals stay. First-party code
must not read them: it uses `useApp()` from `@/scripts/appInstance` and
`useApp().rootGraph`. `appInstance` is a seam separate from `appRegistry` so
tests can mock the app without re-entering `@/scripts/app`.

The same policy covers the other legacy `ComfyApp` surfaces custom nodes rely
on: they stay stable until a deprecation plan removes them, and first-party
code reaches the app through the module seam rather than through them.

## Considered Options

- Remove the globals: rejected, it breaks every extension that reads them.
- Let first-party code read the globals too: rejected, it hides the
  dependency from imports and makes the app impossible to mock in tests.

## Consequences

Removing a global or a legacy surface needs a deprecation plan for the
extension ecosystem. The experimental auth hooks are the exception and may
change without one.
