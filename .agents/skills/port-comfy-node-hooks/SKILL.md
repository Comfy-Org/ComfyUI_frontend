---
name: port-comfy-node-hooks
description: Replace monkey patches and deprecated v4_migration calls in an existing ComfyUI frontend node pack with V4-next registrations. Use when preserving menu, widget, graph or prompt behavior during a port.
---

# Port a ComfyUI node hook

Read the [pack guide](../../../docs/extensions/v4-next.md) and check the [published contract](../../../src/platform/extApi/types.ts) for the target editor.

1. Identify the patched method, which node types it affects and the user action it implements. Capture a small workflow that demonstrates the behavior.
2. Rewrite only that behavior using the guide’s [replacement table](../../../docs/extensions/v4-next.md#moving-away-from-monkey-patches). Prefer a Python schema for static configuration where supported. Keep presentation changes local. On a remote update, undo or redo, avoid writing the restored document, including after an await.
3. Remove the wrapper and any unused migration import. Keep readers for older saved data if the workflow still needs them. When a supported equivalent is missing, report the exact gap and keep it visible in the port status. Never silently drop a feature.
4. Load two packs together. Check that the action runs once and leaves the other pack’s behavior intact. Exercise undo, redo and reload for edits. For run-time changes compare the outgoing prompt, the saved workflow and, when available, the executed result.

`v4_migration` is deprecated, outside the official API and absent from future versions. Do not add it to new nodes. Report remaining uses separately. Registry eligibility is undecided.
