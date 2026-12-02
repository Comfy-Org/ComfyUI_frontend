# Reading and editing the graph

`comfy.graph` reads the graph, and the handles change it. Every edit of a
node, slot, link or group runs through one edit core inside the editor, so the
editor's undo, modified state and rendering stay right. The handle methods
(`node.setTitle`, `slot.modify`, `node.inputs.add`, `group.setBounds`) and
`comfy.graph.add` and `comfy.graph.batch` are the way in; the core itself is
not published. Widget values and the workflow's `extra` have their own
members ([Widgets](./widgets.md), `workflow.setExtra`).

## Reading

Reads go to the live node each time and return frozen copies. A position is
a `Point`, `{ x, y }`, and a size a `Size`, `{ width, height }`, both in graph
space; `getBounds` gives a `Bounds`, which has all four fields. A `Bounds`
passed to `setPosition` or `setSize` is refused for its extra fields: pass
`{ x, y }` or `{ width, height }`.

```ts
import { comfy } from '/comfy/api/v4.js'

for (const node of comfy.graph.selection()) {
  const position = node.getPosition()
  const size = node.getSize()
  console.info(node.type, node.getTitle(), node.getMode(), position, size)
  console.info(node.getProperty('Node name for S&R'))
  for (const input of node.inputs) {
    console.info(input.name, input.type, input.link()?.sourceNodeId)
  }
}
```

`comfy.graph.links()`, `groups()` and `resolvedSupplies()` are empty, never
`undefined`, before there is a graph.

## Editing

Each edit is one undo step and returns `false` when its node is gone. After
an undo or redo, until the user's next action (a pointer or key press, a wheel
turn or a drop), the next undo or redo, a switch to its tab, or one second
after the restore, whichever comes first, an edit becomes part of the restored state instead: no
undo step, and redo is kept. That covers what a pack does as a rebuilt node
mounts again, such as fitting its widgets from a `ResizeObserver`. An edit
after that is one undo step again, so do not wait longer than that to settle
what a restore rebuilt.
`setProperty` stores a copy of what the workflow saves unchanged; a `Date`, a
`NaN` or a function inside the value throws, and `undefined` deletes the
property.
`setColor` and `setBgColor` restore the default for `null` or `undefined`.
`node.fitHeight()` sets the height once to what the node's slots and widgets
need, keeping the width. Nodes have no size limits: nothing holds a node to a
least or greatest size, and whether the user may resize a node is its type's
`presentation.resizable` (see [Node definitions and hooks](./definitions-and-hooks.md#defining-a-type)).

```ts
import { comfy } from '/comfy/api/v4.js'

const node = comfy.graph.selection()[0]
if (node) {
  node.setTitle('Upscaled')
  node.setBgColor('#335')
  node.setColor(null)
  node.setPosition({ x: 100, y: 200 })
  node.setMode('bypass')
  node.setProperty('upscale', 2)
  node.fitHeight()
}
```

`comfy.graph.batch` runs several edits as one undo step. Loop inside one
batch, not one batch per item. `comfy.graph.add` adds a node to the graph on
screen.

```ts
import { comfy } from '/comfy/api/v4.js'

comfy.graph.batch(() => {
  const loader = comfy.graph.add('CheckpointLoaderSimple', {
    position: { x: 0, y: 0 }
  })
  const sampler = comfy.graph.add('KSampler', { position: { x: 400, y: 0 } })
  if (loader && sampler) {
    loader.outputs.byName('MODEL')?.connectTo(sampler.id, 'model')
  }
})
```

## Slots and links

A slot is named by a `SlotRef`: its id, else its name, else
`{ index: n }` for its position. A bare number is not a `SlotRef`.
`inputs.at` and `outputs.at` take a negative index to count back from the
end, as `widgets.at` does.

```ts
import { comfy } from '/comfy/api/v4.js'

const [source, target] = comfy.graph.selection()
if (source && target) {
  const input = target.inputs.add('extra', 'IMAGE', { shape: 'optional' })
  input?.modify({ label: 'Extra image' })
  const output = source.outputs.at(0)
  output?.connectTo(target.id, { index: 0 })
  output?.links()?.forEach((link) => {
    console.info(link.targetNodeId, link.targetIndex, link.type)
  })
  console.info(target.inputs.at(-1)?.name)
  target.inputs.remove('extra')
}
```

A slot's shape is set when the slot is made, with `shape` in the options of
`inputs.add` and `outputs.add` or on an output of a definition; `modify`
refuses it. The canvas renderer draws the shape; under Vue nodes the dot is a
circle until the Nodes 2.0 fix (#24161), while `direction` shapes the links in
both renderers. A slot's position and the `'directional'` arrow are not in
4.0, so `modify` refuses them.

A slot has no color of its own: `modify` refuses `color` and
`colorWhenUnconnected`, and there is no color API in 4.0. A pack colors its
own slot types in its stylesheet with the CSS variable
`--color-datatype-<TYPE>`, the type upper-cased. Only Nodes 2.0 reads it, for
its slot dots. The classic canvas draws its dots, and both renderers draw
links, from the canvas's color tables, so a type colored only in CSS has
default-colored links in both renderers and default-colored dots in the
classic canvas (see
[Slot type colors](./definitions-and-hooks.md#slot-type-colors)).

A load, undo or redo rebuilds the slots a node's type makes. For a backend
type, their type, shape, translated name, widget and place come back from the
type, a removed one comes back, and a renamed input comes back under its own
name beside the renamed one. For any other type, such as one `define` makes,
the saved slots are merged into the type's by position, and a removed one
comes back after the others. Labels, directions and every edit of a
slot the pack added are kept. A subgraph node's slots follow its subgraph, so
they take no edit: edit the subgraph's inputs and outputs inside it. A
reorder of inputs leaves floating
links (links detached onto a reroute) at their slot index, as the host does,
so such a link then names the input that moved there (core issue #23466,
fixed by PR #24205 once it lands). Removing an input removes its floating
links.

While the workflow is shared with other participants, as the editor's agent
shares it in its collaborative mode, the slot edits (`modify`, `add`,
`remove`, `reorder`) change nothing and answer `false`, or `undefined` where
they give a slot: the editor cannot yet send these
edits to the others (core issue #23382). Titles, modes, connections and the
other edits work as usual.

## Groups, status and the view

```ts
import { comfy } from '/comfy/api/v4.js'

const packId = comfy.registerPack(import.meta)

for (const group of comfy.graph.groups()) {
  console.info(group.getTitle(), group.getBounds(), group.nodes()?.length)
}

const node = comfy.graph.nodes()[0]
if (node) {
  node.setStatus(packId, 'warning', 'Preset missing')
  node.setProgress(packId, 0.5)
  comfy.graph.centerOn(node)
  comfy.graph.setZoom(1.5)
  node.setStatus(packId, 'info', null)
  node.setProgress(packId, null)
}
```

`select` and `centerOn` act on the graph on screen and return `false` for a
node that is gone or not on screen.

A pack shows a node's state with `setStatus(packId, level, text)`, not with
badges of its own. The level is `'info'`, `'warning'` or `'error'`, drawn in
the editor's style for it in both renderers; a status has no colors, no click
and no function asked on each draw, and `null` clears it. A node shows one
status per pack. About 24 characters show; under Nodes 2.0 the whole text, up
to 200 characters, shows in a tooltip. `setProgress(packId, fraction)` shows a
fraction from 0 to 1 on the editor's progress bar of the node, and `null`
clears the pack's. The latest pack's progress shows, and a running node's own
progress shows over it. Neither is an edit: they make no undo step, are not
saved, and are gone when undo or a load rebuilds the node. A help "?" marker
has no API: the editor's own node help covers it.
