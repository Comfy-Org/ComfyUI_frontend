# ADR-ASSETS-UI-asset-panel-interaction-constraints: Asset Panel Interaction Constraints

Date: 2026-12-05

## Status

Accepted

## Context

Several asset panel behaviours exist to work around browser or library
behaviour that the code alone does not reveal. These records were moved out
of code comments when the repository adopted a no-comments policy.

## Decision

- **`AssetCard` date**: the date is formatted at render, not in the cached
  display transform, because the per-asset `WeakMap` cache would pin the
  string to the locale active when it was first built.
- **`MediaAssetCard` root `@click.stop`**: keeps clicks outside the explicit
  selection regions from reaching the panel's empty-space deselect handler.
- **`VideoHelpDialog`**: it mounts inside other dialogs, and Reka's Escape
  bubbles to the parent and closes it too. Escape is stopped and Reka's
  auto-dismiss prevented so only this dialog closes, under the model's control.
- **`useAssetGridSelection.isPointerInsidePanel`**: `useElementHover` latches
  false when the selection bar under the cursor unmounts on "deselect all", so
  Ctrl/Cmd+A checks the live pointer against the panel rect instead.
- **`useAssetsUrlLoader`**: on Cloud only (`useUrlActionLoaders` creates it
  through `useIfCloud`), `?assets=1` opens the panel so external surfaces
  (comfy.org) can deep-link to the library; any other value is stripped and
  ignored. The tab is assigned, not toggled, so a visitor who already had it
  open keeps it open. The loader resolves after the strip lands so the next URL
  loader reads a clean query, and it survives the login redirect through the
  preserved-query system.

## Consequences

These behaviours look redundant in isolation; removing any of them reintroduces
the bug it prevents.
