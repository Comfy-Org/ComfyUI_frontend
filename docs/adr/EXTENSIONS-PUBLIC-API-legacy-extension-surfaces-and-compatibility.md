# ADR-EXTENSIONS-PUBLIC-API-legacy-extension-surfaces-and-compatibility: Legacy Extension Surfaces and Compatibility Rules

Date: 2026-12-05

## Status

Accepted

## Context

Core extensions coexist with custom nodes and legacy workflows. `ComfyApp` and related modules expose surfaces that custom nodes rely on, part of the extension surface is unstable, and some globals exist only for extensions. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### Core extension compatibility rules

- `LiteGraph.ContextMenu` is wrapped in a Proxy that stays callable because custom nodes call `orig.call(this, ...)`.
- `editAttention` treats `HH:MM` preceded by whitespace as time and any other `:number` suffix as a weight; it uses deprecated `execCommand('insertText')` deliberately to keep native undo.
- Group nodes are migration-only: legacy workflows synthesize temporary types that are unpacked and repackaged as subgraphs. Combo specs (array form) are widgets; `forceInput` is always a socket, matching `litegraphService`. Internal links are matched by real slot index (falling back to position for unnamed Reroute slots); converted widgets are processed last in index order; outer widgets are consumed once each to keep same-named widgets paired with their node. Missing group types are reported once per instance.
- `legacyVhsUnbatchWarning` stays silent on Cloud, which pins the pack version.
- Link-release suggestions register only required, socket-backed types, descending into dynamic controls.
- `audioWidgetExtension` must register before AUDIOUPLOAD, which depends on AUDIO_UI.
- The primitive node mutates its output in place on disconnect; removing and re-adding it breaks dragging a link over the same link.

### Legacy app surface kept for custom nodes

- Clipspace state lives in `@/scripts/clipspace`, exposed as `ComfyApp` statics for compatibility.
- Graph `onConfigure` fires `onGraphConfigured` before and `onAfterGraphConfigured` after, which widget inputs and primitives depend on.
- `appInstance` is a separate seam from `appRegistry` so tests can mock it without re-entering `@/scripts/app`.
- `src/scripts/ui/menu/index.ts` re-exports components so Vite shims them; the actions button group is kept because custom scripts attach to it.
- `widgetStore` guards a null `getCustomWidgets` result, since extension code is untrusted.
- `workflowTabActivityStore` lets feature extensions write tab activity the topbar reads, so the topbar never imports feature internals.

### Experimental auth hooks and window globals

#### Experimental auth hooks

`ComfyExtension.onAuthUserResolved`, `onAuthTokenRefreshed` and
`onAuthUserLogout` are experimental and may change or be removed.
`onAuthUserResolved` replays the latest value to an extension that registers
late.

#### Window globals

`window.app` and `window.graph` exist for extensions and the browser console.
First-party code uses `useApp()` from `@/scripts/appInstance` and
`useApp().rootGraph`.

## Consequences

- These constraints protect custom-node and legacy-workflow compatibility and must be checked before refactoring these extensions.
- These surfaces, except the experimental auth hooks, must stay stable until a deprecation plan removes them.
- Extension documentation must mark the auth hooks as experimental. First-party code must not read `window.app` or `window.graph`.
