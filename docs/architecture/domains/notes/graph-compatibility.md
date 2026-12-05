# Legacy graph utility adapters notes

Constraints that code in the `graph-compatibility` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Pre-1.16 widget values

- Since frontend 1.16 (PR #3326) a `forceInput` input is no longer a widget; `migrateWidgetsValues` strips the dummy widget values older workflows serialized, and `compressWidgetInputSlots` emits the legacy widget-conversion serialization format.
