# ADR-CRDT-FOLLOWER-schema-gate-fails-closed-per-frame-and-never-migrates: The follower's schema gate fails closed per frame and never migrates the document

Date: 2026-12-05

## Status

Accepted

## Decision

The follower projects a shared document only when it declares exactly this build's `SCHEMA_VERSION`, read through comfy-multi-player's public API. A missing version fails. A document the build cannot read is never projected, and the failure is reported as a schema error, not as "disconnected". The follower never calls `migrate()`, because a follower must not write the shared document; upgrading it belongs to the doc host.

The gate (`schemaGuard`, checked in `LayoutFollowerBridge`) is re-evaluated on every merged frame rather than latched until a host `doc_reset`. A later frame on the same lineage that repairs `meta.schema_version` merges and clears the gate, so recovery needs no client-decided lineage break. This replaces the latch described in the Notes of ADR-CRDT-FOLLOWER-bounded-ack-timeout-retry-for-unacknowledged-doc-subscribe.

## Considered Options

- Migrate the document client-side on read: rejected, the follower would write the shared document.
- Latch the gate until a host `doc_reset`: rejected, it kept a follower dark after the host had already repaired the version.
- Project anything with a compatible-looking shape: rejected, a wrong-schema projection corrupts the live graph silently.

## Consequences

A pin bump of comfy-multi-player changes what this build can read, so the cloud doc host and the frontend pin must move together.
