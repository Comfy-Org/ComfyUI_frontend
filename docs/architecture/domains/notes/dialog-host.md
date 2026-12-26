# Dialog host notes

Constraints that code in the `dialog-host` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Dialog stack

- A prompt key must not match a non-prompt dialog's key (such as `global-error`): `showDialog` would raise that open dialog without attaching the prompt's resolver, and the prompt's promise would never settle.
- If an evicted dialog's `onRemoved` throws inside `createDialog`, that prompt rejects while its dialog stays open, and the next prompt on its key raises the stale dialog and never settles. `closeDialog` calls `onClose` before removing the dialog, so a throwing `onClose` can leave the dialog open without calling `onRemoved`.
- `dialogStore` removes dialogs by identity, not key, because reentrant callbacks can replace a dialog under the same key; the active key falls back only if its dialog is gone.
- `extensionDialogService` prefixes extension dialog keys with `extension-` so they cannot collide with internal dialogs.

## Dialog promise settlement

- A dialog that hands its caller a promise settles it in `onRemoved`, which fires exactly once whenever a dialog leaves the stack, eviction included, because `dialogStore` evicts the front of the priority-ordered stack (the highest-priority dialog, newest among equals) once the stack holds 10 and a promise settled in `onClose` would stay pending forever.
- `onClose` carries only user-intent side effects and never fires on eviction.
- `dialogService.confirm` resolves `true` on confirm, `false` on an explicit deny (the deny button of a yes/no/cancel prompt), and `null` when the dialog leaves the stack any other way (cancel, close or cap eviction), so callers must tell `false` from `null`.
- Prompts that share a key are serialised FIFO per key so every caller's promise settles, because `showDialog` raises an existing dialog with the same key instead of wiring the new caller, and letting a second prompt replace the first would leave the first caller's promise unsettled. Distinct keys stay concurrent, and a flow that must survive an open shared prompt passes its own key.
- The agent consent dialog (`useAgentConsent`) still settles only in `onClose`; if the cap evicts it, its promise stays pending.
