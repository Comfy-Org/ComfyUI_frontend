# ADR-GRAPH-SERIALIZATION-workflow-serializer-module: Workflow serializer module

Date: 2026-11-30

## Status

Accepted

## Context

`LGraph.serialize`, `LGraph.asSerialisable` and `Subgraph.asSerialisable`
built the workflow document inside the litegraph classes. They read app stores
and wrote app-owned `extra` fields, such as link presentation, so app
features accumulated in `LGraph.ts`.
`graph.serialize()` itself is an extension contract: extensions patch it, and
the per-workflow compatibility bridge
([ADR-GRAPH-DOCUMENT-per-workflow-lgraph-instances](GRAPH-DOCUMENT-per-workflow-lgraph-instances.md))
re-applies those patches to every root graph.

## Decision

Workflow serialization lives in
`packages/litegraph/src/serialization/graphSerializer.ts`. `LGraph.ts` imports it
directly. `serialize`, `asSerialisable` and `toJSON` stay on `LGraph` (and
`asSerialisable` on `Subgraph`) as one-line delegators. Internal callers keep
calling the methods, and the serializer calls `graph.asSerialisable()` rather
than its own document function, so extension patches still apply and
`onSerialize` hooks run at the same point.

The serializer never imports `LGraph`. It takes entity types from
`@comfyorg/graph-model/entityRegistry`
([ADR-TYPES-LITEGRAPH-exact-entity-types-without-import-cycles](TYPES-LITEGRAPH-exact-entity-types-without-import-cycles.md)),
imports litegraph runtime values from their own modules rather than the
barrel, and owns the schema version as `GRAPH_SCHEMA_VERSION`, which
`LGraph.serialisedSchemaVersion` reads. This keeps the `LGraph` → serializer
edge acyclic.

Changes to `extra` are named functions called in a fixed order: viewport,
then the 0.4-format `linkExtensions`, `linkPresentation` and `reroutes`.

## Alternatives

- A `provideGraphSerializer` seam that the app registers at bootstrap. It hid
  the dependency without removing it: litegraph is vendored into the app and
  `LGraph.ts` already imports app stores. It added a mutable module variable
  that is unset until bootstrap, so any graph serialized before registration
  fails, and the test setup had to register the serializer too.
- Keep the code in `LGraph.ts`. App-specific `extra` fields would keep
  growing the class.
- A list or registry of `extra` steps. Nothing outside the app adds steps, so
  plain calls are simpler.

## Consequences

- App-specific serialization changes go in the serializer, not `LGraph.ts`.
- Graphs serialize without any registration step, in the app, tests, scripts
  and Storybook.
- Loading (`configure`) and `LGraphNode.serialize` stay on the classes.
