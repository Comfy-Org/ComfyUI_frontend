# Keybindings notes

Constraints that code in the `keybindings` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Escape and presets

- `keybindHandler` consults registered Escape overrides (`escapeOverride`) before dispatching the default bare-Escape binding; the registry lives in `platform/` so a workbench feature such as the agent composer can win without `keybindingService` importing from `workbench/`, and when a handler claims the event by returning `true`, `keybindHandler` calls `preventDefault` unless the handler already did. ADR-KEYBINDINGS-conflict-free-keymaps-and-native-focus-ownership removes this ordering as its consumers migrate; until then it holds.
- After a preset is applied, `presetService` rebuilds `savedPresetData` from the store's actual state rather than the raw preset, because `addUserKeybinding` may unset conflicting defaults beyond what the preset lists; a freshly applied preset never reads as modified.
