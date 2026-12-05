# ADR-EXTENSION-RUNTIME-0092: Extension identity, disabled extensions and legacy extension surfaces

Date: 2026-12-05

## Status

Accepted

## Context

Custom node extensions are registered by name and can be disabled by the user
or by core. Core extensions coexist with custom nodes and legacy workflows.
`ComfyApp` and related modules expose surfaces that custom nodes rely on, part
of the extension surface is unstable, and some globals exist only for
extensions. These decisions were recovered from code comments in the comment
purge.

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

### Core extension compatibility rules

- `LiteGraph.ContextMenu` is wrapped in a Proxy that stays callable because
  custom nodes call `orig.call(this, ...)`.
- `editAttention` treats `HH:MM` preceded by whitespace as time and any other
  `:number` suffix as a weight. It uses the deprecated
  `execCommand('insertText')` deliberately to keep native undo.
- Legacy group nodes are migration-only; their policy and conversion mechanics
  are recorded in ADR-SUBGRAPHS-0103.
- `legacyVhsUnbatchWarning` stays silent on Cloud, which pins the pack
  version.
- Link-release suggestions register only required, socket-backed types,
  descending into dynamic controls.
- `audioWidgetExtension` must register before AUDIOUPLOAD, which depends on
  AUDIO_UI.
- The primitive node mutates its output in place on disconnect; removing and
  re-adding it breaks dragging a link over the same link.

### Legacy app surface kept for custom nodes

- Clipspace state lives in `@/scripts/clipspace`, exposed as `ComfyApp`
  statics for compatibility.
- Graph `onConfigure` fires `onGraphConfigured` before and
  `onAfterGraphConfigured` after, which widget inputs and primitives depend
  on.
- `appInstance` is a separate seam from `appRegistry` so tests can mock it
  without re-entering `@/scripts/app`.
- `src/scripts/ui/menu/index.ts` re-exports components so Vite shims them; the
  actions button group is kept because custom scripts attach to it.
- `widgetStore` guards a null `getCustomWidgets` result, since extension code
  is untrusted.
- `workflowTabActivityStore` lets feature extensions write tab activity the
  topbar reads, so the topbar never imports feature internals.

### Experimental auth hooks

`ComfyExtension.onAuthUserResolved`, `onAuthTokenRefreshed` and
`onAuthUserLogout` are experimental and may change or be removed.
`onAuthUserResolved` replays the latest value to an extension that registers
late.

### Window globals

`window.app` and `window.graph` exist for extensions and the browser console.
First-party code uses `useApp()` from `@/scripts/appInstance` and
`useApp().rootGraph`.

## Consequences

- Renaming an extension is a breaking change for users' settings.
- Removing an entry from the always-disabled list re-enables a conflicting
  extension.
- The legacy surfaces above, except the experimental auth hooks, stay stable
  until a deprecation plan removes them.
- Extension documentation must mark the auth hooks as experimental.
- First-party code must not read `window.app` or `window.graph`.
