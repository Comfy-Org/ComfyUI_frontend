# ADR-NODE-PREVIEW-live-previews-derive-from-named-slot-sources: Live previews derive from named slot sources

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

Which output feeds an input depends on the host: ADR-SUBGRAPH-IO-io-pseudo-nodes-are-queried-through-their-host already
treats pseudo-node values as a query by host, and two hosts of one definition
can be wired to different sources.

## Decision

Live previews come from two memoized queries over the existing stores. Node
types declare how their outputs' previews derive from their inputs and
widgets. Consumers read the queries and never walk links themselves.

### Slots are named and qualified by their hosts

```ts
interface InstanceSlot {
  readonly node: LGraphNode
  readonly hosts: readonly SubgraphNode[]
  readonly name: string
}
```

A slot is addressed by name, the way ADR-CRDT-INPUTS-preserve-named-input-targets resolves document
inputs onto live nodes: dynamic inputs reorder and insert slots, so an index
names a different slot after growth while a name does not. The index is looked
up from the name at the moment a link is read.

`hosts` lists the SubgraphNodes the node was entered through, outermost
first: the path execution encodes as a `NodeExecutionId`. A chain that stops
short of the root means the outer hosts are unknown, and resolution stops at
that boundary instead of guessing a host.

The slot holds live node references while nodes are still classes. Once
subgraph structure and virtual-node behavior live in stores, it becomes plain
data keyed by `NodeExecutionId` and slot name.

### `sourceOf` resolves an input slot to the output slot that feeds it

```ts
function sourceOf(input: InstanceSlot): InstanceSlot | undefined
```

`sourceOf` reads the input's link from the `linkStore` target index and
applies one rule:

| The link's origin is              | The result is                                                         |
| --------------------------------- | --------------------------------------------------------------------- |
| An ordinary node's output         | That output slot                                                      |
| The subgraph input pseudo-node    | `sourceOf` the host's matching input                                  |
| A SubgraphNode's output           | The origin of the link into the definition's output pseudo-node       |
| A bypassed node                   | `sourceOf` that node's first input whose type matches                 |
| A virtual node, such as a Reroute | Its `resolveVirtualOutput` target, else `sourceOf` its matching input |

These are the execution rules from `ExecutableNodeDTO`; the bypass slot choice
is one function both call. A muted node, a missing link, an unresolved host,
and a virtual node with nothing connected resolve to `undefined`. A
`resolveVirtualOutput` target resolves only when it lies in a graph on the
host chain, under that prefix of the chain. Descending into a subgraph whose
definition is already on the host chain resolves to `undefined`, so a
definition that contains an instance of itself terminates. A
`resolveVirtualOutput` that throws is reported once per page and resolves to
`undefined`.

As in execution, the type that picks a bypassed node's input is the type of
the input the chain started from. It carries through virtual nodes and across
subgraph inputs and outputs, so a Reroute between a bypassed node and its
consumer does not change which input passes through. Passing through a
bypassed node restarts with that node's input type.

### Each input slot is resolved once and cached

`sourceOf` keeps one `computed` per input slot, keyed by the slot's node,
its host path, its name, and the carried type when there is one. Each rule
either answers directly or defers to `sourceOf` of another input slot, so a
chain is a series of cached `computed`s and resolving a downstream input
reuses every upstream answer. Repeated reads are O(1). Vue tracks the link store entries, slot arrays, and node modes each
step read, so rewiring a link or bypassing a node recomputes only the slots
whose chain passed through it.

An input slot reached again while it is being resolved is a cycle and resolves
to `undefined`. That result also depends on the link store's revision, so the
next link change resolves it again.

### Node types register preview functions by output name

```ts
type PreviewFunction = (context: {
  input(name: string): PreviewValue | undefined
  widget(name: string): unknown
  widgetPreview(name: string): PreviewValue | undefined
}) => PreviewValue | undefined

const previewFunctions = new Map([
  ['ImageInvert', { IMAGE: imageFilter('invert', []) }],
  ['ImageBlur', { IMAGE: imageFilter('blur', ['blur_radius', 'sigma']) }],
  ['ImageCrop', { IMAGE: imageFilter('crop', ['x', 'y', 'width', 'height']) }],
  ['Painter', { IMAGE: paintedImage }],
])
```

The registry maps a node type to preview functions keyed by output name. A
preview function is pure: it reads its inputs' previews by input name, its
widget values by widget name, and the image a widget shows before its value
reaches the backend. A widget value is what its input receives when it is
linked, and the promoted host widget's value when it is promoted, so a value
edited on a SubgraphNode or linked into it reaches the preview. It cannot read the graph, a store, or another node.

A widget publishes that image to `widgetPreviewStore`, keyed by `WidgetId`.
The painter publishes its drawing after each stroke, undo, redo, and restored
mask, and clears it when the canvas clears. Painter's `IMAGE` preview is its
input image with the drawing composited on top, so a stroke reaches every
node downstream before the graph runs. Core registers core node types; an extension registration API follows
once the vocabulary settles.

### Preview values are recipes, not pixels

```ts
type PreviewValue =
  | { kind: 'image'; urls: readonly string[] }
  | { kind: 'value'; value: unknown }
  | {
      kind: 'filter'
      filter: string
      source: PreviewValue
      params: Readonly<Record<string, unknown>>
    }
  | { kind: 'composite'; base: PreviewValue; overlay: PreviewValue }
```

A recipe is plain, serializable data. Equal graph state produces an equal
recipe, so its serialized form tells a consumer when its recipe changed.
Each consumer owns the images rendered for it: `usePreviewImageUrls` renders
its recipe on a 2D canvas into object URLs when the recipe changes, and
revokes them when the recipe changes again or the consumer's scope ends. A
change to a recipe already shown waits until edits pause for 120 ms. Each
filter step runs in its own worker, or on the main thread when no worker can
run it. At most four filter steps, or half the machine's logical cores if that
is fewer, run at once across all consumers; the rest wait for a slot. A render
that a newer recipe supersedes terminates its worker and stops. A filter that
fell back to the main thread cannot be stopped midway; only its result is
dropped. No render is shared, so no consumer can drop an image another one still shows,
at the cost of rendering a recipe twice when two consumers show it. Invert,
blur, sharpen, quantize, crop, flip, rotate, brightness, and contrast render
with the backend node's algorithm; blur and sharpen use its reflect-padded
Gaussian kernel, quantize approximates Pillow's median cut and dithering, and
crop clamps its origin into the image and slices like the backend. Crop and
rotate change the image's size, so the rendered image takes the new size.
Filters without a renderer, such as noise, pass their source through. Until a
render lands, crop, painter, and bounding boxes show the recipe's source image,
which is uncropped when the chain holds a crop.

Image compare and Preview Image read `useRenderedImageUrls`, which returns a URL
only once every step of the recipe has rendered exactly. They show nothing
while a render is pending, when a step has no renderer, or when a step only
approximates the backend, as quantize does, because the source
image would misrepresent what reaches them. Preview Image shows this live image
only until it has executed images of its own.

### `outputPreview` ties them together

```ts
outputPreview(output) =
  previewFunction(output)?.(inputsVia(sourceOf), widgetValues(output))
  ?? executedImages(output)
```

A node with a preview function always derives, so an edit upstream of a node
that already ran shows at once. Run results stand in only for nodes without a
preview function and for derivations that return nothing.

`executedImages` reads the output by the slot's `NodeExecutionId` when its
host chain reaches the root, so two hosts of one definition each show what
ran inside them. `nodeOutputStore` keeps its locator-keyed entries, which
`app.nodeOutputs` exposes to extensions, and records each executed output
under its `NodeExecutionId` as well, tagged with a generation it shares with
the locator entry written alongside it. A write without an execution ID, such
as a legacy `app.nodeOutputs` assignment or a widget's input preview, gives
the locator entry no generation. The store returns an instance entry only
while the locator entry still carries that entry's generation, so such a
write sends every host back to the locator entry, and a later execution
cannot revive what ran before it.

A `value` preview is a widget value carried along a link. Only nodes whose
output is their widget's value register one: the primitive float, int,
boolean, string, multiline string, and bounding box nodes, the legacy
Primitive node, the curve editor, the custom combo's choice and its index
among the options, and the colour-to-RGB node. Text and logic nodes compute
one with Python's semantics: Concatenate, Replace, Substring, Trim, Convert
Case, Length, Contains, Compare, And, Or, and Not, where And and Or read only
their linked inputs, and the If/Else Switch passes on its selected input's
preview of any kind. Format Text previews named string and Boolean substitutions
and escaped braces. The regular expression nodes preview literal patterns;
case-insensitive matching is limited to ASCII. Unsupported features and text
expansions beyond the preview budget require a run. Math Expression has no
registration. An output with no registration publishes no value. A virtual node with no inputs, such as the legacy Primitive node,
is the source of its own outputs. A consumer reads the value an input receives with
`inputValue(input)`: its source's `value` preview when linked, else the widget
of the outermost host input the input is promoted to, else its own widget.

`outputPreview` is cached per output slot the same way. A preview function can
return a typed reason when it cannot match execution. A dependent output can
carry that reason forward, and changes to the inputs re-evaluate it. These
reasons are derived, so they are not persisted with run results. A consumer
reads `outputPreview(sourceOf(input))`. Image crop, painter, bounding boxes, image
compare, Preview Image, and the camera angle subject image read through this
path, and `resolveInputSourceNode` is deleted. The GLSL preview reads its
uniforms with `inputValue` and renders each image input's preview on a canvas
it binds as a texture, so a shader sees unrun filters upstream and a shader
inside a subgraph reads the host it is shown on. The curve, range, and image
crop widgets show the value their linked input receives the same way, and
`useUpstreamValue` is deleted. Video still walks links itself and moves over
with a video recipe kind.

## Alternatives considered

- **A shared procedural walker.** One function replacing the current walkers
  removes the duplication but still cannot derive values through intermediate
  nodes, and every read walks the whole chain again.
- **A precomputed input-to-source index in a store.** O(1) reads with eager
  maintenance, but it must be invalidated by subgraph structure,
  `isVirtualNode`, and extension `resolveVirtualOutput` code that no store
  holds. Per-slot `computed`s get the same reads and invalidate from what each
  step actually read.
- **Reuse `ExecutableNodeDTO` for previews.** It has the right resolution
  rules, but it is a snapshot built per queue rather than a reactive read of
  the stores, and it throws on cycles.
- **Address slots by index.** Matches the link store's keys, but an index
  names a different slot after dynamic inputs grow.
- **Preview values as rendered images.** Direct to display, but expensive to
  recompute, impossible to compare cheaply, and not deterministic across
  devices. Rendering stays a step each consumer runs after derivation instead.
- **Share rendered images in a bounded cache.** Renders each recipe once, but
  evicting an entry revokes a URL a mounted preview may still show, and with
  more previews mounted than the cache holds, each eviction forces another
  render that evicts the next entry.
- **Publish an unregistered output's widget value.** Guessing by the widget
  named after the output, else the only widget of a single-output node,
  covers custom value nodes without registrations, but publishes the input as
  the output for nodes that compute it, such as String Length or
  TextToUppercase. No rule visible on the node separates a passthrough from a
  computation, so a wrong value reaches every consumer.
- **Declare preview behavior on `LGraphNode` subclasses.** Violates the
  no-god-object rule in ADR-ECS-entity-component-system and ties the behavior to class
  inheritance that extensions replace.

## Consequences

### Positive

- One cached implementation of upstream resolution, with the execution rules
  and per-host subgraph routing.
- Live previews through chains of nodes before the graph runs.
- Recomputation follows the state each step read, without deep watchers on
  the output store.
- Preview functions are pure and testable with plain data.

### Negative

- Executed outputs are per host only while the active workflow stays loaded.
  Workflow switches, the change tracker, and queue history restore
  locator-keyed outputs, so after a restore both hosts show whichever image
  last ran. Live sampler previews and widget values stay keyed by definition
  and by root graph and node.
- Registrations are keyed by output name, so a backend that renames an output,
  as Blur and Sharpen did with `blurred` and `sharpened`, needs the new name
  registered beside the old one.
- `isVirtualNode`, `resolveVirtualOutput`, subgraph structure, and node lookup
  by id are class state. A change to them alone does not recompute a cached
  slot.
- Output names are not guaranteed unique; a preview function on a node with
  two outputs of one name sees the first.
- Client-side previews of image operations can differ from backend results.
  Quantize picks its palette differently from Pillow on images with many
  colours. Derived previews stay after a run, so such a node keeps showing
  its client-side version, while Preview Image downstream shows the backend
  result.
- A painter's published drawing is keyed by root graph and node, like its
  widget value, so every host of one definition composites the same drawing.
- Node types without a preview function still break live derivation at that
  node.

## Compatibility

Extensions that resolve upstream nodes themselves keep working; this decision
adds an API and removes no extension-facing one.

## Open questions

- Preview Image shows its own run result over the live preview, so an edit
  upstream of it does not show there until it runs again. Recording each
  node's input recipe hash when a prompt is queued would make staleness exact.
- Widget panels resolve at most one host from navigation state, so a view
  nested two subgraphs deep stops at the outer boundary.
- Whether the GLSL renderer should replace the 2D canvas for filters it can
  express, such as blur and sharpen on large images.
- Whether bypass and passthrough rules should come from backend node
  definitions so the frontend and backend cannot drift.
