# ADR-GRAPH-MIGRATION-convert-legacy-groups-before-construction: Convert legacy groups before construction

Date: 2026-12-02

## Status

Proposed

## Context

Proposes an amendment to the legacy-import compatibility boundary in
[ADR-GRAPH-CLIPBOARD-storage-independent-graph-transfer](GRAPH-CLIPBOARD-storage-independent-graph-transfer.md).

Deprecated group migration constructs temporary nodes, expands them into a live
graph, and converts those nodes into subgraphs. Extension callbacks can observe
intermediate nodes that later steps remove or fail to convert. Reversing graph
mutations cannot reverse arbitrary callback side effects.

The compatibility target is saved workflow data and final graph behavior.
Temporary graph identity, intermediate callback counts, and callback ordering
during migration are not compatibility guarantees.

## Decision

Convert serialized legacy groups into ordinary serialized subgraphs before
constructing nodes. Resolve widget and slot mappings from node definitions.
Construct the result through ordinary workflow loading or graph transfer.
Translate relative-index templates into that same serialized representation.
Retain legacy group names instead of replacing them with "New Subgraph".

Reject unsupported or ambiguous legacy data before changing the destination.
Do not fall back to live migration. Ordinary node construction still invokes
extension callbacks and can fail; this decision does not make it transactional.

Keep the existing deferred restoration for Primitive widgets. Ordinary migrated
widgets use named values without a competing positional register, so changes
in widget construction order do not reinterpret those values. Persist
per-instance fallback widget names to opt migrated nodes into named restoration
across save and reload. Ordinary nodes without that per-instance fallback retain
the existing named-restoration flag behavior.

## Alternatives

Repairing live migration preserves temporary construction and requires more
ordering and cleanup rules. Keeping live migration as a fallback retains both
implementations and their failure modes. A general graph transaction cannot
undo side effects in extension callbacks.

## Consequences

Extensions see final ordinary nodes instead of migration-only instances.
Legacy files that require runtime-only custom widget knowledge can be refused
rather than partially converted. Ordinary subgraph ownership remains a separate
concern; this migration does not replace its construction protocol.
