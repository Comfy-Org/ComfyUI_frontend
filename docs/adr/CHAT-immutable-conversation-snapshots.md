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
including their extensions and input/output annotations, paired with opaque
frontend-supplied metadata. Core persists and returns this object without
interpreting conversation names or indices.

The frontend stores `conversation_name` and `message_index` in that metadata.
Discovery ignores entries without recognizable chat metadata, deduplicates by
conversation name, and chooses the highest message index when the user selects
a conversation. Labels are not encoded into filenames, and filename suffixes
do not determine conversation order.

Keep the exact selected snapshot in the workflow. Discovery must not move an
already selected input. Advance it only from that workflow's own completed
Chat output, including recovery through job outputs after reconnecting.

Serialize the selected filename, metadata, and independent save prefix in the
workflow. New and reset conversations retain metadata with no selected file. Discovery never
fills that intentional empty selection. The next turn writes a new snapshot;
no create/reset API or empty checkpoint is needed. Reset does not delete
previous state. Filename suffixes distinguish files, not conversation depth or causality.

## Alternatives and consequences

A mutable named-asset service or separate conversation table would require
coordination and a new deployment dependency. Neither is needed here.

File discovery does not load KV tensors. Cloud must provide the equivalent
workspace-scoped chat routes and exact file input/output handling.
Automatic deletion is deferred: old workflows still reference old snapshots,
and transcript-only inference replay is not implemented.
