# ADR-UI-DIALOGS-0201: Dialog Stack Settlement

Date: 2026-12-05

## Status

Accepted

## Context

`dialogStore.showDialog` raises an existing dialog with the same key instead of wiring the new caller. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

- Prompts sharing a key are serialised FIFO per key so every caller's promise settles; distinct keys stay concurrent. A flow that must survive an open shared prompt passes its own key.
- `onRemoved` fires exactly once when a dialog leaves the stack for any reason, including the 10-dialog cap eviction; promise settlement belongs there. `onClose` carries user-intent side effects and never fires on eviction. Removal matches by identity because reentrant callbacks can replace a dialog under the same key, and the active key falls back only if its dialog is gone.
- Extension dialogs are prefixed `extension-` so they cannot collide with internal dialogs.

## Consequences

No prompt promise can hang; new dialogs must settle in `onRemoved`.
