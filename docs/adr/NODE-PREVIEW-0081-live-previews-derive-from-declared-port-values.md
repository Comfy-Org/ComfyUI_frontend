# ADR-NODE-PREVIEW-0081: Live previews derive from declared port values

Date: 2026-12-09

## Status

Proposed

## Context

Several nodes show a preview that depends on another node's data: image crop,
painter, bounding boxes, image compare, video, GLSL shader, camera angle, and
the curve and range widgets. Each one finds that data by walking links
upstream on its own:

- `resolveInputSourceNode` follows subgraph boundaries for a given host but
  ignores bypassed and virtual nodes.
- `useVideoSourceResolver` repeats the same loop.
- The GLSL preview crosses a boundary through the first root-level SubgraphNode
  whose definition matches. Nested or multiply instanced subgraphs resolve to
  the wrong host.
- `useGLSLUniforms` indexes the upstream node's widgets by the link's output
  slot, which conflates output slots with widgets.
- `useCameraAngle` follows one link without boundary handling and deep-watches
  the whole output store.
- `useUpstreamValue` follows one link and guesses the value from the only
  widget of a matching type.

Only `ExecutableNodeDTO.resolveInput` and `resolveOutput` implement the full
rules: bypass by type match, virtual node forwarding, and subgraph flattening.
They are built at queue time, mutate a `visited` set, and throw on cycles, so
reactive previews cannot use them.

Every walker also stops at the first node that has an executed output. A
chain such as Load Image → Image Crop → Hue Adjust → Bounding Boxes shows a
stale or empty background until the user runs the graph, because nothing can
say what an intermediate node would produce.

Values belong to an instance, not to a graph-local node. ADR-SUBGRAPH-IO-0057
already treats pseudo-node values as a query by host: two hosts of one
definition can feed different images to the same inner node.

## Decision

Live previews are two pure, keyed queries over existing stores. Node types
declare how their preview outputs derive from their inputs and widgets. No
consumer walks the graph.

### Ports are addressed by instance path

```ts
interface NodeInstance {
  readonly node: LGraphNode
  readonly hosts: readonly SubgraphNode[]
}

interface PortRef {
  readonly instance: NodeInstance
  readonly slot: number
}
```

`hosts` lists the SubgraphNodes the node was entered through, outermost
first; it is the same path execution encodes as a `NodeExecutionId`. A
`PortRef` names one input or output of one instance of a node, so two hosts of
a linked definition have distinct ports. A host chain that stops short of the
root means the outer hosts are unknown, and resolution stops at that boundary
instead of guessing a host.

The instance holds live node references while nodes are still classes. Once
node state lives in stores, `PortRef` becomes plain data keyed by
`NodeExecutionId` without changing the rules below.

### `sourceOf` resolves an input to the output that feeds it

```ts
function sourceOf(input: PortRef): PortRef | undefined
```

`sourceOf` looks up the input's link in the `linkStore` target index, then
applies one rule per step until it reaches a real output:

| The link's origin is              | The next step is                                           |
| --------------------------------- | ---------------------------------------------------------- |
| An ordinary node's output         | Done                                                       |
| The subgraph input pseudo-node    | The host SubgraphNode's matching outer input               |
| A SubgraphNode's output           | The input of the definition's output pseudo-node, inside   |
| A bypassed node                   | That node's first input whose type matches the output type |
| A virtual node, such as a Reroute | `resolveVirtualOutput`, else the matching input slot       |

These are the execution rules from `ExecutableNodeDTO`. The bypass slot
choice is one shared function that both call. A muted node, a missing link, or
an unresolved host returns `undefined`. A revisited port returns `undefined`
instead of throwing. Whether `ExecutableNodeDTO` moves onto `sourceOf`
entirely is a later decision.

### Node types register preview functions

```ts
type PreviewFunction = (context: {
  input(name: string): PreviewValue | undefined
  widget(name: string): unknown
}) => PreviewValue | undefined

const previewFunctions = new Map([
  ['ImageInvert', [imageFilter('invert', [])]],
  ['ImageBlur', [imageFilter('blur', ['blur_radius', 'sigma'])]]
])
```

The preview registry maps a node type to one preview function per output
slot. A preview function is pure: it reads its inputs' preview values by
input name and its widget values by widget name, and returns a preview value
or `undefined`. It cannot read the graph, a store, or another node.

Core registers core node types. An extension registration API follows once
the recipe vocabulary settles.

### Preview values are recipes, not pixels

```ts
type PreviewValue =
  | { kind: 'image'; urls: readonly string[] }
  | {
      kind: 'filter'
      filter: string
      source: PreviewValue
      params: Readonly<Record<string, unknown>>
    }
```

A recipe is plain, serializable data. Equal graph state produces an equal
recipe, so a recipe hash can key cached renders. Consumers render recipes. A
consumer that cannot apply a recipe shows the nearest image inside it; the
registered filters keep their source's geometry, so crop, painter, and
bounding-box editors stay aligned with the unfiltered image.

Structured values, such as curves, ranges, and bounds, join the vocabulary as
recipe kinds when the curve, range, and crop widgets move onto `portValue`.

### `portValue` ties them together

```ts
portValue(output) =
  executedValue(output)
  ?? previewFunction(output)?.(inputValuesVia(sourceOf), widgetValues(output))
```

A consumer reads `portValue(sourceOf(input))` inside a `computed`. Vue tracks
the `linkStore`, `widgetValueStore`, and `nodeOutputStore` entries the read
touches, so a widget edit or a new link recomputes only the consumers whose
chain includes it. A node type without a preview function contributes its last
executed output, which is today's behavior.

Image crop, painter, bounding boxes, and image compare read through this path,
and `resolveInputSourceNode` is deleted. Video, GLSL, camera angle, and the
curve and range widgets still walk links themselves; each moves over with the
recipe kind it needs.

## Alternatives considered

- **A shared procedural walker.** One function replacing the current walkers
  removes the duplication but still cannot derive values through intermediate
  nodes, and each consumer still decides when to re-walk.
- **Reuse `ExecutableNodeDTO` for previews.** It has the right resolution
  rules, but it is a snapshot built per queue rather than a reactive read of
  the stores, and it throws on cycles.
- **Key ports by graph-local node id.** Simpler keys, but linked subgraph
  instances would share one value, which contradicts ADR-SUBGRAPH-IO-0057.
- **Preview values as rendered images.** Direct to display, but expensive to
  recompute, impossible to compare cheaply, and not deterministic across
  devices.
- **Declare preview behavior on `LGraphNode` subclasses.** Violates the
  no-god-object rule in ADR-ECS-0008 and ties the behavior to class
  inheritance that extensions replace.

## Consequences

### Positive

- One implementation of upstream resolution, with the execution rules and
  per-host subgraph semantics.
- Live previews through chains of nodes before the graph runs.
- Recomputation follows the declared dependencies, without deep watchers on
  the output store.
- Preview functions are pure and testable with plain data.

### Negative

- Client-side previews of image operations can differ from backend results.
  Each preview function must match its backend node closely enough to be
  useful, and the backend result replaces it after execution.
- Node types without a preview function still break live derivation at that
  node. Coverage grows one node type at a time.
- The subgraph and virtual node steps exist in both `sourceOf` and
  `ExecutableNodeDTO` until execution moves onto `sourceOf`; only the bypass
  slot choice is shared today.

## Compatibility

Extensions that resolve upstream nodes themselves keep working; this decision
adds an API and removes no extension-facing one. Virtual node types resolve through `resolveVirtualOutput` exactly as they do for execution.

## Open questions

- Executed outputs win over derived previews, so an edit upstream of an
  executed node does not show until the node runs again. Recording each node's
  input recipe hash when a prompt is queued would make staleness exact: an
  executed output is current only while that hash matches.
- Which renderer applies filter recipes: CSS filters, a 2D canvas, or the GLSL
  renderer.
- Which image operations run on the client first. The proposal starts with
  pass-throughs, crop, color adjustments, and GLSL shaders.
- Whether bypass and passthrough rules should come from backend node
  definitions so the frontend and backend cannot drift.
