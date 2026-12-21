# ADR-CHAT-immutable-conversation-snapshots: Immutable conversation snapshots

Date: 2026-12-21

## Status

Proposed

## Context

Overwriting a named KV checkpoint assumes shared mutable storage and serial
execution. Distributed workers cannot safely depend on either assumption.
Users still need to identify conversations rather than checkpoint filenames.

## Decision

Persist each turn as a new file. Core loads the exact `filename`, saves under
the independent `filename_prefix` with an incrementing suffix, and returns an
ordinary saved-file result. Its file-list endpoint returns exact filenames,
including their extensions and input/output annotations. Core has no
conversation names, indices, or frontend metadata protocol.

The frontend encodes conversation names into `chat/<name>` save prefixes.
URI escaping also escapes `.`, `!`, `'`, `(`, `)`, `*`, and `~`, then replaces
every `%` with `~`. This is reversible, avoids path components and invalid
filename characters, and cannot trigger Core's percent-based date substitutions.
The frontend groups filenames by prefix and chooses the highest numeric save
suffix when the user selects a conversation.

Keep the exact selected snapshot in the workflow. Discovery must not move an
already selected input. Advance it only from that workflow's own completed
Chat output, including recovery through job outputs after reconnecting.

Serialize both the selected filename and save prefix in the workflow. New and
reset conversations retain a prefix with no selected file. Discovery never
fills that intentional empty selection. The next turn writes a new snapshot;
no create/reset API or empty checkpoint is needed. Reset does not delete
previous state. Suffixes order saves, not conversation depth or causality.

## Alternatives and consequences

A mutable named-asset service or separate conversation table would require
coordination and a new deployment dependency. Neither is needed here.

File discovery does not load KV tensors. Cloud must provide the equivalent
workspace-scoped chat routes and exact file input/output handling.
Automatic deletion is deferred: old workflows still reference old snapshots,
and transcript-only inference replay is not implemented.
