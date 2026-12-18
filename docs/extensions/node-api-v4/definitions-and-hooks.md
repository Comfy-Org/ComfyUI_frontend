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

`extend(packId, selector, apply)` calls `apply` once for each type the
selector lists, now and as types register later, and again for each type when
the editor reloads the definitions. The selector is a type name or a non-empty
list of names: an extension lists the types it extends. A pattern, a test,
`{ category }` and `'*'` throw a `TypeError`, so no extension applies to every
type. The builder's methods can be called only while `apply` runs.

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
    order: 'seed/1',
    run: (node) => node.widgets.get('seed')?.setValue(0)
  })
})
stop()
```

### When hooks run

- Hooks are listeners, not overrides. They run after the method the node's
  class already had, in the order the extensions were made, and can change
  the outcome only where their contract says: `canConnect` returns `false`
  to refuse a link, `onSerialize` returns fields to save, `validateProperty`
  takes, normalises or refuses a value, and `canDrop` returns `true` to take
  a file.
- A hook the host asks a question has no `on` prefix: `canConnect`,
  `canDrop` and `validateProperty`. These only answer. They may read the
  node and the graph, but an edit they make (a `set…` call, a slot or link
  change, `batch`, `setStatus`, `setProgress`) throws a `TypeError`, and the
  hook fails. Notifications keep the prefix: `onPropertyChanged`,
  `onConnectionsChanged`, `onDrop` and the rest.
- `canConnect` is told the node's own slot (`side`, `index`) and the other
  end: `peerNodeId` and `peerIndex`, which are `undefined` for a subgraph's
  own input or output, and `peerType`, the type of the slot there. The host
  asks it while a link is dragged, so a slot it refuses is not shown as a
  target, when it picks a slot by type, and before any link is made,
  including by the pack's own `connectTo`. The hooks at both ends are asked.
  A drag asks each slot once and keeps the answer until it ends. It is not
  asked for links a load, an undo, a redo, a paste or a collaborator's edit
  restores. A subgraph's own input and output ask the dragged slot's node,
  with no peer node. A type's own
  `onConnectInput` and `onConnectOutput` still run only when a link is made.
- `validateProperty` is asked before a property is stored, with its `name`
  and new `value`. It answers `true` to take the value, `{ valid: true,
  value }` to store another value instead, or `{ valid: false, message }` to
  refuse: the old value stays, `setProperty` answers `false`, and the host
  shows the message in a warning toast. Each check sees the value the one
  before it normalised to, and the first refusal wins. Any other answer
  refuses the change and is reported. `onPropertyChanged` then reports the
  value stored; it changes nothing. A load never rewrites saved data: no
  check is asked about a value a workflow restores, and `onPropertyChanged`
  hears it as it was saved.
- `canDrop` is asked, synchronously, for each file a drag holds over a node,
  and again for each file at the drop. While the file is dragged it has only
  its MIME `type`; its `name` is `undefined` until the drop. `true` takes the
  file: the node is the drop target and the editor leaves the drop alone.
  `onDrop` then gets each dropped `File` a `canDrop` of the same builder
  took. The editor does not wait for `onDrop`, and a rejection is reported.
  Neither is asked when the type's own drop handling takes the drag.
- `onDoubleClick` fires in the canvas renderer, and under Vue nodes once
  #24162 lands. Like every hook, it is registered for the types an `extend`
  lists or through `define`'s `apply`, never on every node.
- A menu item has either `run` or `items`, a function of the node that gives
  the submenu each time the menu opens. Each pack's items get their own
  section of the menu, after the legacy extension items: in the classic menu
  before Clone, in the Nodes 2.0 menu in its Extensions section. The sections
  are sorted by the pack's display name, its folder's name as the node source
  badge shows it.
- `order` places an item among its own pack's items only. It is a path,
  `'seed/2'` or `['seed', '2']`, compared segment by segment, numbers by
  value; an item with none counts as `'0'`, and ties keep the order the items
  were added. Items whose orders have two or more segments are grouped by the
  first segment, with a divider between groups. A pack with more than five
  items shows them in one submenu named after the pack. A number as `order`
  throws a `TypeError`: write `order: '2'`, not `order: 2`.
- A hook reaches a node that joined a graph after the `extend` call, from the
  moment it joins. **A late `extend` reaches only nodes that join afterwards**:
  it never reaches a node already in a graph, and `onCreated` is not replayed
  for existing nodes. Read those through `comfy.graph`.
- A hook runs only for a node in a graph, with that node's handle. App mode
  does not ask `canDrop` or `onDrop`: it calls the drag methods on a copy
  of the node's state, which no hook can reach (core issue #23732).
- A load, an undo and a redo rebuild the graph: their nodes are `loading` in
  `onCreated`, and `onRemoved` is called for every node they replace, not only
  for a node the user deleted. `onRemoved` says the host reported the node
  leaving; its handle may already be retired, as it is in a tab not on screen
  and when a load replaces the document in place, so it may read nothing but
  `id` and `graphId`. Keep what the pack needs from the node before then.
  Opening another document, `workflow.open` and a
  new blank workflow included, replaces no node: each open tab keeps its own
  graph (#21571), so the nodes of the document shown before stay in its tab.
  `onRemoved` is tied to a node leaving that graph, not to the tab: it is
  called for them when the tab closes, and also when a workflow sync drops the
  graph of a clean tab not on screen whose file changed on disk (the tab stays
  open and loads the file again when shown). Two open tabs can each hold a live node with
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
comfy.defs.extend(packId, ['MyPack.Loader', 'MyPack.Saver'], (builder) => {
  builder.onSerialize((node) => ({
    myPackLastRun: node.getProperty('lastRun')
  }))
  builder.onConfigured((node, data) => {
    console.info(node.id, data.myPackLastRun)
  })
  builder.validateProperty((node, { name, value }) => {
    if (name !== 'scale') return true
    if (typeof value !== 'number') {
      return { valid: false, message: 'Scale must be a number' }
    }
    return { valid: true, value: Math.min(Math.max(value, 0.1), 10) }
  })
  builder.canConnect(
    (node, { side, peerType }) => side !== 'input' || peerType !== 'LATENT'
  )
  builder.onPropertyChanged((node, { name, value }) => {
    console.info(node.id, name, value)
  })
})
```

A drop is decided at once and handled later: `canDrop` sees the file's type,
and `onDrop` reads the file.

```ts
import { comfy } from '/comfy/api/v4.js'

const packId = comfy.registerPack(import.meta)
comfy.defs.extend(packId, 'MyPack.Loader', (builder) => {
  builder.canDrop((node, file) => file.type === 'application/json')
  builder.onDrop(async (node, file) => {
    node.setProperty('preset', JSON.parse(await file.text()))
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
extension's hooks on the type, an `extend` made earlier included, and
`undefine()` removes them with the type.

Whether a node saves its widget values is declared per type. A builder's
`setSerializeWidgets(serialize)`, in `define`'s `apply` or an `extend`, sets it
on each node of the type as it joins a graph, a load's nodes included, before
`onCreated`; the last extension to set it wins. A defined type's `widgets` are
saved only after `setSerializeWidgets(true)`. `false` throws a `TypeError` for
a type whose widget values are the user's content, such as the editor's notes.
`presentation.resizable: false` lasts until the user unpins a node, as in the
editor, and a load or undo sets it again. There is no setter for it on a node.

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
    builder.setSerializeWidgets(true)
    builder.onCreated((node, event) => {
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
console.info(comfy.defs.all().length, 'types')
```

A pack does not reload the definitions or listen for a reload; when the editor
reloads them, every extension applies again to the types it lists.

## Slot type colors

There is no color API in 4.0. `typeColor` reads the color the canvas draws a
type's links in. A pack colors its own slot types in its stylesheet, with the
CSS variable `--color-datatype-<TYPE>`, the type upper-cased:

```css
:root {
  --color-datatype-MY_PIPE: #c08040;
}
```

Only Nodes 2.0 reads the variable, for the slot dots it draws (each slot
carries `data-slot-type`). The classic canvas does not: it draws slot dots and
links from the canvas's color tables, which the palette fills. Links are drawn
on the canvas in both renderers, so a type colored only in CSS has
default-colored links in both renderers, and default-colored dots in the
classic canvas.
