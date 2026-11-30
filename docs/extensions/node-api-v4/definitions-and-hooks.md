# Node definitions and hooks

`comfy.defs` reads node types, defines the pack's own, and extends types with
hooks.

## The pack's id

`define` and `extend` take the pack's id first. A module gets it with
`comfy.registerPack(import.meta)`; every module of the pack gets the same
object. Its `id` and `version` are the `[project] name` and `version` of the
pack's own `pyproject.toml`, which the backend checks at startup and serves to
the editor before any pack loads, so nothing about the pack is typed in
JavaScript. A module outside `/extensions/<folder>/` (under the install's base
path), or of a folder the backend refused, throws a `TypeError`, and so does a
pack whose id is a field a node saves (`title`, `properties`, `extensions` and
the like), which the backend also refuses at startup. Against an older backend
that does not check packs, the `id` is `folder:` and the folder name as it is
served (`folder:ComfyUI_MyPack`), and the `version` is `undefined`. So is a
folder the backend's list names ambiguously (one id under two folders, or two
records for one folder, as a stale file can): it loads unverified, and the
editor logs a warning naming the id and the folders. A registry id has no
`:`, so such an id is never a verified pack's.

```ts
import { comfy } from '/comfy/api/v4.js'

export const packId = comfy.registerPack(import.meta)
console.info(packId.id, packId.version)
```

The pack id says which pack a definition and a saved field belong to: the
fields a pack's `onSerialize` hooks return are saved under the node's
`extensions[packId.id]`, and the nodes of a type the pack defines are made with
`properties.cnr_id` (and `ver`), so a workflow opened without the pack can
offer to install it. Each is stamped only when a workflow can save it: a
version such as `7.8`, which is no semver, is left out. `setProperty` refuses
`cnr_id`, `aux_id` and `ver`.

## Extending a type

`extend(packId, selector, apply)` calls `apply` once for each type the selector picks,
now and as types register later, and again for each type when the
definitions reload (`defs.refresh`, or the editor reloading them). The selector is a type name, a list of
names, a pattern, `{ category }`, or a test of the definition. The builder's
methods can be called only while `apply` runs.

```ts
import { comfy } from '/comfy/api/v4.js'

const packId = comfy.registerPack(import.meta)
const stop = comfy.defs.extend(packId, 'KSampler', (builder) => {
  builder.onCreated((node, event) => {
    if (!event.loading) node.setColor('#353')
  })
  builder.onExecuted((node, result) => {
    console.info(node.id, result.text, result.images.length)
  })
  builder.onConnectionsChanged((node, event) => {
    console.info(node.id, event.side, event.name, event.connected)
  })
  builder.addMenuItem({
    label: 'Reset seed',
    run: (node) => node.widgets.get('seed')?.setValue(0)
  })
})
stop()
```

### When hooks run

- Hooks are listeners, not overrides. They run after the method the node's
  class already had, in the order the extensions were made, and can change
  the outcome only where their contract says: `onBeforeConnect` returns
  `false` to refuse, `onSerialize` returns fields to save, a property event's
  `setValue` replaces the value, and `onDragOver` and `onDrop` return `true`
  to take a drop. `onPropertyChanged` cannot refuse a change: check a value
  before setting it. A load never rewrites saved data: `onPropertyChanged`
  hears each property a workflow restores, but its `setValue` leaves the
  restored value as it was saved.
- `onBeforeConnect` is told the node's own slot (`side`, `index`) and the
  other end: `peerNodeId` and `peerIndex`, which are `undefined` for a
  subgraph's own input or output, and `peerType`, the type of the slot there.
- A menu item has either `run` or `items`, a function of the node that gives
  the submenu each time the menu opens.
- A hook reaches a node that joined a graph after the `extend` call, from the
  moment it joins. **A late `extend` reaches only nodes that join afterwards**:
  it never reaches a node already in a graph, and `onCreated` is not replayed
  for existing nodes. Read those through `comfy.graph`.
- A hook runs only for a node in a graph, with that node's handle. App mode
  does not ask `onDragOver` or `onDrop`: it calls the drag methods on a copy
  of the node's state, which no hook can reach (core issue #23732).
- A load, an undo and a redo rebuild the graph: their nodes are `loading` in
  `onCreated`, and `onRemoved` is called for every node they replace, not only
  for a node the user deleted. Opening another document, `workflow.open` and a
  new blank workflow included, replaces no node: each open tab keeps its own
  graph (#21571), so the nodes of the document shown before stay in its tab.
  `onRemoved` is tied to a node leaving that graph, not to the tab: it is
  called for them when the tab closes, and also when a workflow sync drops the
  graph of a clean tab not on screen whose file changed on disk (the tab stays
  open and loads the file again when shown). The handle it gets then is
  already retired, as every handle in a tab not on screen is, but
  still gives `id` and `graphId`. Two open tabs can each hold a live node with
  the same id, so keep per-node state by handle, or by `graphId` and `id`, never
  by `id` alone.
- In a load's `onCreated` the node has not taken its saved state yet, and
  that state replaces what an edit sets, so an edit to the node then answers
  `false` and changes nothing. Make it in `onConfigured`, which runs once the
  node has its saved state.
- A hook that throws is reported; the editor and the other hooks go on.
- Unsubscribing removes the extension's hooks.

`onSerialize` returns fields to save with the node. They are saved under the
pack's own entry of the node's `extensions`, never on the node itself, so they
cannot change what the node is or meet another pack's fields. Any name is the
pack's own, even one the node saves itself; only a result naming
`extensions` is refused, whole. The results of a pack's hooks merge, a later
one winning, and a hook that returns nothing keeps what the node loaded with.
`onConfigured` gives the saved node with, over it, the pack's own fields, and
no other pack's. It also has the fields a V1 extension saved at the top level
of the node, so a pack converted from V1 reads what its V1 version saved in
old workflows; those fields carry no owner, so every pack sees every V1
extension's. The pack's own field wins over the node's field and a V1 field of
the same name, and the node's field wins over a V1 one.

A verified pack reads only the entry under its id. An entry saved against a
backend that does not check packs, under `folder:` and a folder name, stays
in the workflow as it is: a folder name says where a pack was installed, not
which pack it was, and another machine can have an unrelated pack in a
folder of the same name. The same pack loaded unverified reads it again. A
pack reads no other entry either: one saved under a plain name that is not
its id stays as it is, whoever saved it, an absent pack included. A newer
editor on a backend without `/extension_packs` (an opt-in setup such as
`--front-end-version`, or Cloud for now) names packs by their folders: it
does not see the fields a verified pack saved under its id, and what the pack
saves there goes under its folder key, which a verifying backend never reads.
The fields of both stay in the workflow.

```ts
import { comfy } from '/comfy/api/v4.js'

const packId = comfy.registerPack(import.meta)
comfy.defs.extend(packId, /^MyPack\./, (builder) => {
  builder.onSerialize((node) => ({
    myPackLastRun: node.getProperty('lastRun')
  }))
  builder.onConfigured((node, data) => {
    console.info(node.id, data.myPackLastRun)
  })
  builder.onPropertyChanged((node, event) => {
    if (event.name === 'scale' && typeof event.value !== 'number')
      event.setValue(1)
  })
})
```

## Defining a type

`define(packId, definition, apply)` registers a type the pack owns, and stamps
each of its nodes with the pack's `cnr_id` and `ver` as it is made; a
workflow that saved any of them keeps its own set when it loads, and a node it
saved with none gains the stamp. A defined type runs in the frontend: its
nodes are left out of the prompt, and a type the backend runs is the
backend's to declare. `apply`, which is optional, gets the type's builder, as
`extend`'s does, and adds the type's own hooks: they run before every other
extension's hooks on the type, an all-type `extend` made earlier included,
and `undefine()` removes them with the type. Its `widgets` are saved with a
node only once `node.setSerializeWidgets(true)` is called, and that choice is
not saved, so a type whose widget values should be kept calls it as each node
is made. `presentation.resizable: false` lasts until the user unpins a node,
as in the editor, and a load or undo sets it again.

```ts
import { comfy } from '/comfy/api/v4.js'

const packId = comfy.registerPack(import.meta)
const undefine = comfy.defs.define(
  packId,
  {
    type: 'MyPack.Note',
    title: 'Pack note',
    category: 'MyPack',
    widgets: [{ type: 'text', name: 'text', value: '' }]
  },
  (builder) => {
    builder.onCreated((node, event) => {
      node.setSerializeWidgets(true)
      if (!event.loading) node.setSize({ width: 300, height: 120 })
    })
  }
)
console.info(comfy.defs.has('MyPack.Note'), typeof undefine)
```

## Reading types

```ts
import { comfy } from '/comfy/api/v4.js'

const sampler = comfy.defs.get('KSampler')
console.info(
  sampler?.inputs.map((input) => input.name),
  sampler?.category
)
console.info(
  comfy.defs.typeColor('MODEL'),
  comfy.defs.isTypeCompatible('MODEL', '*')
)
const stopColor = comfy.defs.setTypeColor('MYPACK_MASKS', '#c80')
comfy.defs.onRefreshed(() => console.info(comfy.defs.all().length, 'types'))
stopColor()
```

`setTypeColor` gives a type one color: a type the palette colors, or one that
another call colors until it is unsubscribed, throws a `TypeError`.
