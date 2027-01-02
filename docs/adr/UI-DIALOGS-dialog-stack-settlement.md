# ADR-UI-DIALOGS-dialog-stack-settlement: Dialog Stack Settlement

Date: 2026-12-05

## Status

Accepted

## Context

`dialogStore.showDialog` raises an existing dialog with the same key instead of wiring the new caller. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

- Prompts sharing a key are serialised FIFO per key so every caller's promise settles; distinct keys stay concurrent. A flow that must survive an open shared prompt passes its own key. A prompt key must not match a non-prompt dialog's key (such as `global-error`): `showDialog` would raise that open dialog without attaching the prompt's resolver, and the promise would never settle. The same happens if an evicted dialog's `onRemoved` throws inside `createDialog`: that prompt rejects while its dialog stays open, and the next prompt on its key raises the stale dialog and never settles.
- `onRemoved` fires exactly once when a dialog leaves the stack for any reason, including the 10-dialog cap eviction; promise settlement belongs there. `onClose` carries user-intent side effects and never fires on eviction. Removal matches by identity because reentrant callbacks can replace a dialog under the same key, and the active key falls back only if its dialog is gone.
- Extension dialogs are prefixed `extension-` so they cannot collide with internal dialogs.

## Consequences

A promise that settles in `onRemoved` cannot hang while prompt keys stay distinct from non-prompt dialog keys and neither `onClose` nor `onRemoved` callbacks throw (`closeDialog` calls `onClose` before it removes the dialog, so a throwing `onClose` can leave the dialog open without calling `onRemoved`, unless `onClose` first opened a dialog that evicted it at the stack cap); new dialogs must settle in `onRemoved`. The agent consent dialog (`useAgentConsent`) still settles only in `onClose`, so if the cap evicts it its promise stays pending.
