# Legacy graph utility adapters notes

Constraints that code in the `graph-compatibility` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Pre-1.16 widget values

- Since frontend 1.16 (PR #3326) a `forceInput` input is no longer a widget; `migrateWidgetsValues` strips the dummy widget values older workflows serialized, and `compressWidgetInputSlots` emits the legacy widget-conversion serialization format.

## Legacy group nodes

- A legacy group node's config is stamped under the private `GROUP` symbol on the registered node type's `nodeData`, not carried through `ComfyNodeDefImpl`, so instances created during load can be detected as group nodes and migrated to subgraphs while the migration stays inside the group-node extension.
- In a legacy group node's stored links, a null source node index means the source node was outside the group when the group was created; `getLinks` skips those links when it builds the internal link maps.

## Link repair

- `fixBadLinks` repairs are best effort: when the data holds two links for one slot it can keep the wrong one, so a repaired workflow needs a manual check before it overwrites saved work.
