# ADR-KEYBINDINGS-escape-override-and-preset-snapshots: Escape Override and Preset Snapshots

Date: 2026-12-05

## Status

Accepted

## Context

Workbench features need to claim the Escape key, and keybinding presets are
compared against the store to detect unsaved changes. These records were
moved out of code comments when the repository adopted a no-comments policy.

## Decision

### `escapeOverride`

`keybindHandler` consults registered Escape overrides before dispatching the
default bare-Escape binding. The registry lives in `platform/` so a workbench
feature, such as the agent composer, can win over the default binding without
`keybindingService` importing from `workbench/`, which the layer rules forbid.
A handler claims the event by returning `true`; `keybindingService` then
prevents the default if the handler has not.

### Preset snapshots (`presetService`)

After applying a preset, `savedPresetData` is rebuilt from the store's actual
state, not from the raw preset, because `addUserKeybinding` may unset
conflicting defaults beyond what the preset lists.

## Consequences

- Escape handling stays layer-compliant.
- A freshly applied preset never reads as modified.
