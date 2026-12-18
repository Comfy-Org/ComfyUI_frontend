# ADR-EXTENSIONS-NODE-API-0071: Node definitions and the hooks a pack adds to them

Date: 2026-11-12

## Status

Proposed

## Context

Packs work with node types: they read a type's definition, add types of their
own, and add behavior to a type, which today they do in the
`beforeRegisterNodeDef` hook by patching the class the host generates for each
type. In the census of the old contract `Comfy.defs` is the most used member:
112 of 125 stored packs reach it, and 109 call `DefRegistry.extend`.

Two facts shape the API. The host registers node types more than once: at
startup, again for every definition when node definitions reload, and again
when [late custom nodes turn on](EXTENSION-LOADING-0048-late-custom-nodes-turn-on-after-the-editor-opens.md).
And a pack's module may run before or after the types it extends register, so
`extend` cannot depend on the order.

## Decision

Use `comfy.defs` to read node definitions, register a pack-owned type, or add
hooks and menu items to a type. Hooks receive the document-scoped node handles
of [ADR-EXTENSIONS-NODE-API-0070](EXTENSIONS-NODE-API-0070-versioned-node-api-with-document-scoped-handles.md)
instead of patching generated node classes. A pack takes its id from
`comfy.registerPack(import.meta)` (decision 43) and passes it to `define` and
`extend`. Register hooks while the module evaluates: the type can register
before or after the pack, but an extension reaches only nodes that join a
graph after the call. Use `comfy.graph` for nodes already in the graph.

For example, a pack can define a frontend type and add a context-menu action
to it:

```js
import { comfy } from '/comfy/api/v4.js'

const packId = comfy.registerPack(import.meta)
const unregister = comfy.defs.define(
  packId,
  { type: 'ExampleLabel', title: 'Label' },
  (builder) => builder.onCreated((node) => node.setColor('#335'))
)
const stop = comfy.defs.extend(packId, 'ExampleLabel', (builder) => {
  builder.addMenuItem({
    label: 'Reset title',
    run: (node) => node.setTitle('Label')
  })
})
```

Both calls return disposers. `stop()` removes the menu item and prevents
future applications; `unregister()` unregisters the type and the hooks its
`define` added.

### Registration and lookup

Both orders of pack and type reach the same application step:

```mermaid
flowchart LR
  lateExtend["beforeRegisterNodeDef, then extend"] --> scan["extend applies to the indexed types"]
  lateType["extend, then beforeRegisterNodeDef or define"] --> register["typeRegistered checks every extension"]
  scan --> apply["applyIfSelected calls apply"]
  register --> apply
```

1. When the store publishes the API, it registers one extension with the
   host's extension service, `Comfy.NodeApi.v4.NodeTypes`, once however often
   the API is published and before any pack module loads. Its
   `beforeRegisterNodeDef` hook records each type the host registers and
   applies the matching extensions. No host function changes what it does. The
   extension is in the extension store's always-enabled list, so switching it
   off cannot silently turn off every pack's hooks, and the extension list
   shows it as read-only. Its name lives in its own module so the store can
   name it without depending on the API.
2. One index backs `get`, `has`, `all` and `extend`: each type the hook heard
   of and each type `define` registered, in first-registration order, with a
   frozen JSON copy of the host's definition as the hook heard it, before the
   extensions after it change it (the image upload extension adds an `upload`
   input, for example). So `get` and `builder.def` see the same declaration
   whenever `extend` runs. A type registered again
   replaces its entry in place.
3. `extend(packId, selector, apply)` calls `apply` with a builder for each
   type the selector picks: at once for indexed types, and later for each
   type as it registers. A type registered again is extended again, with its
   new definition, as the legacy hook is. The hooks on a type run in the
   order their extensions were made, whatever order the applications ran in,
   so an extension made inside another's `apply` keeps its place. Every stored
   pack extends while its module evaluates: the 63 `extend` calls not at the
   top of their module, in 30 packs, run in a loop or a function the module
   calls as it loads.
4. A selector is a type name or a list of at least one name: an extension
   lists the types it extends. The definition is built only when an `apply`
   needs it, once per registration.
   - The 4.0 proposal also took a `RegExp` tested against the name,
     `{ category }` with a name or a `RegExp`, and a function given the
     definition. They are withdrawn, and with them every generic extend:
     `extend` refuses a pattern, a test, a category and the name `'*'`. In
     the converted corpus (mxToolkit excluded) 44 calls in 22 packs pass a
     `RegExp` (`/.*/` and `/./` among them), about 32 calls in 13 packs a
     function and 1 call a category; 124 calls in 46 packs pass a name and 29
     calls in 10 packs a list. The converter turns a pattern or test that
     matches a fixed set of the pack's own types, read from its stored server
     definitions, into that list, and lists every other one for a person; that
     feature stays on V1 for now.
5. Anything else is refused with a `TypeError` before anything is
   registered: a value of another kind, an empty list or name, a list holding
   a non-name, or an `apply` that is not a function. A selector, definition or
   menu item whose reads throw, as a revoked `Proxy`'s do, is refused with a
   `TypeError` naming the member, not with the error it threw; only the
   API's own refusal (`isInvalidArgument`) passes through as it is.
6. `apply` is synchronous. One that throws is reported, none of its hooks is
   kept, and the other extensions still apply. One that returns a promise has
   its rejection reported, and a hook it adds after its first `await` is
   refused because the builder closed when `apply` returned. An extension
   made, or a type defined, inside an `apply` applies once to each type. An
   `apply` whose type was unregistered or registered again while it ran
   keeps none of its hooks: the new registration has its own application,
   and the abandoned one would add a second set to it. A definition that
   cannot be read is reported and skipped, and the extension
   stays whole.
7. The disposer stops later applications and removes the hooks already
   added, even those of an `apply` that calls its own disposer, and is safe
   to call twice.
8. `get(type)` gives a new frozen copy of the definition each time: type,
   title, category, description, inputs, outputs, hidden inputs and whether
   it is an output node. Inputs are the required ones then the optional ones,
   in the order the server declared them, read list by list so an optional
   input with a numeric name does not move ahead of the required ones. An
   input's `options` and the hidden inputs are frozen JSON copies. A combo input carries its `values`
   from either combo spelling the server uses. The title, description and
   input `localizedName` are the ones the editor shows, in the user's
   language; a type with no display name, or a definition given `''` as its
   title, is titled by its name, as `registerNodeType` titles it. A part of a
   malformed server definition the API cannot use reads as empty, an input
   whose spec is not a list is left out, and one bad definition changes
   nothing for the others.
9. `has(type)` and `all()` read the same index, so a type `extend` applies to
   is exactly a type `has` reports; `all()` lists types in first-registration
   order. `get` and `has` refuse a type name that is not text.

A type a legacy pack registers directly with LiteGraph is outside the index,
and so are the core frontend types `Reroute`, `Note` and `PrimitiveNode`. So
is a subgraph placed as a node: `registerSubgraphNodeDef` does not call
`beforeRegisterNodeDef`. Hooks still reach indexed types inside a subgraph.

### Pack-owned types

10. `define(packId, definition, apply?)` registers a node type the pack
    owns through `LiteGraph.registerNodeType`, as packs register frontend
    types today, and `apply` adds its own hooks (decision 24). The class is
    the API's own subclass of `LGraphNode`: it adds the declared
    inputs and outputs and takes the title, category and description. The
    type joins the index and every extension that picks it applies.
    - Its nodes are virtual, so the prompt leaves them out: a type the
      backend runs is the backend's to declare. The `execution` field of the
      4.0 proposal, `'frontend'` by default or `'backend'` to send the type as
      its `class_type`, is withdrawn and refused as an unknown field. Every
      converted pack that defines a type passed `'frontend'` (17 defines in 9
      packs), so the converter drops the field.
    - An output's `shape` is given to `addOutput` as the host's `RenderShape`,
      through the name table `updateSlot` uses (`edit/slotVocabulary.ts`), so
      the host draws and saves it and a load keeps it; `'default'` leaves the
      host's choice. Inputs take no shape, as in V2. The `'directional'`
      arrow is deferred from 4.0: one converted pack declares it (rgthree,
      for its relay's output), and Vue nodes draw it as a round dot
      ([#24161](https://github.com/Comfy-Org/ComfyUI_frontend/issues/24161)),
      so it waits for the slot visuals of both renderers; the converter
      lists rgthree's site for a person.
    - `presentation` uses the three fields the host already owns in both
      renderers, set on the class, so a node a load, paste or undo rebuilds
      gets them again. `title: 'hidden'` is the class's `title_mode`
      `TitleMode.NO_TITLE`, which the canvas draws without a title bar and Vue
      nodes read when the node is constructed. `collapsible: false` is the
      class's `collapsable`, so every user path's `collapse()` without
      `force` does nothing and the canvas menu leaves out Collapse; as in the
      host, Vue nodes still show the header's collapse button and Minimize
      Node, which do nothing, and `setCollapsed` collapses such a node, as
      `collapse(true)` does. `resizable: false` sets `LGraphNode.resizable` on
      each node as it is constructed, through the edit core's
      `chooseResizable` (ADR-EXTENSIONS-NODE-API-0073 decision 8), so neither
      renderer offers a resize handle and the canvas menu leaves out Resize.
      The host's `pin()` sets the flag to `!pinned`, so a node the user pins
      and unpins is resizable until a load or an undo constructs it again
      ([#23731](https://github.com/Comfy-Org/ComfyUI_frontend/issues/23731));
      the API keeps the host's behavior and the JSDoc says so. rgthree
      declares presentation on its Label and Reroute.
    - `get` reports neither `shape` nor `presentation`, as a server definition
      has none.
11. A definition is checked whole before anything is registered: a plain
    object of the documented fields only; a type name that is non-empty, not
    an `Object.prototype` member and not registered yet; text for the title,
    category and description; slot lists with no holes (a hole is read as a
    missing slot and refused, since the class could not make a node); slots
    of exactly a text `name` and a `type`
    that slot edits accept (ADR-EXTENSIONS-NODE-API-0073 decision 16: the
    host's slot-type registry fails to make a node otherwise); for an output
    an optional `shape` of `'default'`, `'optional'` or `'list'`; and a
    presentation of `title` (`'default'` or `'hidden'`), `resizable` and
    `collapsible` (booleans) only. A slot name may be empty, because a stored
    pack declares one. Whether the type name is taken is checked last, after
    every read of the definition and just before the class registers,
    against LiteGraph's registry and the type the host is registering: a
    getter in the definition that defined the same name meanwhile keeps its
    registration and the outer call is refused, and so is a `define` from an
    `apply` for the type the host is registering, whose extensions run before
    LiteGraph has it.
12. The disposer unregisters the type and removes it from the index only if
    the type is still the one this call registered. A type the host has
    registered under the same name since is left alone.
13. `refresh()` and `onRefreshed(listener)` are withdrawn: a pack should not
    need to reload the node definitions or hear a reload, and the 4.0
    proposal's pair is not built. One converted pack called `refresh()`
    (custom-scripts, after it saves model info) and one listened
    (rgthree, twice, to rebuild its own lists); the converter lists the three
    sites for a person. A reload still applies every extension again to the
    types it registers again (decision 3). The editor's own reload keeps
    checking the HTTP status, which this change brought to the host
    (see Consequences).
14. Every pack callback the API calls (`apply`, hooks, menu entries and
    `onReady` listeners) goes through one isolation of
    ADR-EXTENSIONS-NODE-API-0070, `callIsolated`: a callback that throws is
    reported, and a returned promise's rejection is reported the same way,
    so an `async` hook's failure does not become an unhandled rejection.

### Hook eligibility and lifecycle

15. The builder offers `onCreated`, `onConfigured`, `onRemoved`,
    `onExecuted`, `onSerialize` and `onResized`. Each takes a function. It
    also declares a setting of the type's nodes, `setSerializeWidgets`
    (ADR-EXTENSIONS-NODE-API-0073 decision 25). The builder's methods throw a `TypeError` once `apply` returns: no stored
    pack registers a hook later, and a hook added then would have no owner
    to remove it with.
16. A hook gets the node's handle, resolved in the node's own graph. A hook
    runs only for a node in a graph: a node being built, or one configured
    before it joins, has no handle yet.
17. Hooks are listeners, not overrides.
    - A hook reaches a node that joined a graph after its extension was made,
      for every event of that node it covers, from the moment it joins. It
      never reaches a node that was already in a graph, and is never replayed
      for past events. Each extension has a number, and the API stamps a node
      with the number of extensions made so far when it joins, through the
      host's `add_node` graph intent, which a load, a paste, an undo or redo
      and a node added to a subgraph all raise. A node is eligible for an
      extension whose number is not above its stamp. The API listens for the
      intent only while some extension has a hook, so a node that joined
      while none did has no stamp and is eligible for none made later.
      Because the rule does not depend on how the host wired a node, a node
      core gave its own copy of a method (`useErrorClearingHooks`'
      `onConnectionsChange`, a DOM widget's `onRemoved`) behaves like every
      other node.
    - The API puts one dispatcher per required method on the prototype of
      the class the host made for the type, calling what was there first, the
      first time a hook needs it, and leaves it there. It never changes a
      prototype chain or patches a node. A pack that assigns its own method
      over a dispatcher, on the prototype or a node, replaces it as it would
      replace any wrapper, and that node then hears no hook through that
      method.
    - For a notification the class's own method runs first, unchanged; then
      each reached extension's hooks, in the order the extensions were made.
      A failing hook is reported and the others run. A hook removed during a
      delivery, even by an earlier hook of it, is skipped, and one added
      during it waits for the next. A callback is known by the application
      that added it, not by the function, so a function two extensions share
      is still called for the one that stays. A hook sees a frozen copy and changes the
      outcome only where its contract says (`canConnect` refuses with
      `false`, `onSerialize` returns fields, `validateProperty` takes,
      normalises or refuses the value, `canDrop` answers `true`); with
      several extensions any `false` refuses, returned fields merge in
      order, and each `validateProperty` sees the value the one before it
      normalised to.
    - A dispatcher delivers only for a node whose type is the one it was made
      for: a class registered under another name that extends a registered
      class hears none of its hooks; extend that type. `onCreated` and menus
      are found by the node's type name, so they are given only for a node
      whose class, or one it extends, has a dispatcher. A class a legacy pack
      registers directly over an extended type hears no hook until the host
      registers the type again.
18. `onCreated` hears a node join a graph through the `add_node` intent
    `LGraph.add` announces. Its `loading` is the intent's `load` source,
    which a workflow load, the API-JSON and A1111 imports, and the rebuilds
    of undo, redo and subgraph conversion set for every node they add.
    `restored` is true while loading, and for a node configured before it
    joined. Paste, duplicate and alt-drag copy
    (`LGraphCanvas._deserializeItems`) add the node first and configure it
    after, so such a node is not `restored`: its saved state reaches
    `onConfigured` right after `onCreated` and overwrites what `onCreated`
    set from defaults. Telling a paste apart needs the host to mark clipboard
    adds.
    - A load (`LGraph.configure`, which undo and redo use too) adds every node
      before it configures any, so during the load's `onCreated` the node has
      not taken its saved state, which then replaces what an edit set. Until
      it does, an edit to it through the API (its title, a slot, a link, an
      added slot) is refused: it answers `false` or `undefined` and changes
      nothing, so the answer does not claim an edit the load undoes. The host
      owns the mark: `LGraph.configure` marks each node it adds, and
      `LGraphNode.configure` ends the mark as it applies the saved state,
      before the node's `onConfigure`, whether or not a pack extends the type;
      so a later node's `onConfigured` can edit a peer the load has already
      configured. For an import that adds nodes and gives them no saved state,
      the mark ends when the task that added them ends. A pack that needs the
      edit makes it in `onConfigured`.
19. `onConfigured` gives a frozen JSON copy, made only when a hook asks, of
    the saved node's own fields (`isNodeCanonicalField`), the top-level
    fields legacy extensions saved on it (`getLegacyExtensionSnapshot`), and over
    both the hook's own pack's saved fields (decision 22); no other pack's
    entry and not `extensions`. If configuration precedes the join, the
    event is held until just after `onCreated`. Stored packs read the saved
    node there (`widgets_values`, `properties`, `inputs`: 23 callbacks in 13
    converted packs), and a pack converted from V1 reads what its V1 version
    saved. The pack's own field wins over the node's and a legacy field of
    the same name, in that pack's view only, so a field the host starts to
    save later never shadows one a published pack saves. Legacy fields carry
    no owner: every V4 pack sees every V1 extension's top-level fields.
20. `onRemoved` runs when the host reports the node leaving its graph, and
    its handle may already be retired: in a tab not on screen it is retired
    as it is made (ADR-EXTENSIONS-NODE-API-0070 decision 10), and a load in
    place retires the outgoing document's handles at the tracker freeze,
    before the old nodes are removed. The JSDoc promises neither a live read
    nor a call for every node. A load, undo or
    redo of the node's document removes every node and adds it again, so the
    hook does not mean the user deleted the node. The hook is tied to the
    node leaving the graph its workflow owns, not to the life of a tab.
    Opening another document removes no node: each open workflow keeps its
    own graph (#21571). A node leaves when that graph is released: its tab
    closes, or a workflow sync drops the graph of a clean tab not on screen
    whose file changed on disk, while the tab stays open and loads the file
    again when shown. V4 dispatches this hook from the node's own `onRemoved`
    callback, after any existing callback returns (one that throws stops
    it), so it fires when a V1 extension's does; it adds no removal the host
    does not make.
21. `onExecuted` gives an `ExecutionResult`: the string `text` entries and
    the object `images` of the server's output, and a frozen JSON copy of all
    of it as `raw`, built only when a hook receives it.
22. `onSerialize` returns fields to save with the node, under the node's
    `extensions[packId.id]`, the namespaced bucket of the host's extension
    payload, which a load keeps aside and never copies onto the node; so no
    saved field can change what the node is (`isVirtualNode`, `comfyClass`,
    `resizable`). The results of one pack's hooks on a node merge in order, a
    later one winning, and replace that pack's entry. A pack whose hooks all
    return nothing keeps the entry the node loaded with, as does every pack
    whose hooks do not reach the node. Two packs that save the same field
    name do not meet, and any field name is the pack's own: only a result
    that is not a plain object, or that names `extensions`, is refused whole
    and reported, and a loaded entry's `extensions` field is left out. A pack
    saves through one API version: each version replaces the pack's entry
    whole. A V1 extension that saves a top-level field named like a V4 pack's
    id overwrites that pack's entry on save, because the host writes
    `{ ...namespaced, ...legacy }`; that is the host's merge order, left as
    it is.
23. `onResized` gives the node's new size, frozen.
24. `define`'s optional third argument, `apply`, is given the type's
    builder, as `extend`'s is, and adds the type's own hooks. They are
    applied as an extension of that registration only, before the type is
    announced, so they run before any other extension's hooks on the type,
    one made earlier included, and they are removed by the
    definition's disposer; a type registered later under the same name does
    not get them. They reach only nodes made from that registration's class,
    or a class that extends it: a node of an earlier definition of the name
    that joins a graph again after the type was defined anew does not hear
    the new definition's hooks. An `apply` that throws is reported and the
    type registers without its hooks, as for `extend`.
    - The 4.0 proposal took six hook fields on the definition itself
      (`onCreated`, `onConfigured`, `onRemoved`, `onSerialize`,
      `onConnectionsChanged`, `onPropertyChanged`). They duplicated the
      builder's hooks under a second spelling and are withdrawn: `define`
      refuses them as unknown fields. Every converted define (17 in 9 packs)
      used them, always with `onCreated`; the converter moves them into
      `apply`. A plain `extend` of the type would not do: it runs after any
      extension of the type made earlier and outlives the type.

Both join paths deliver `onCreated` before `onConfigured`, although
`LGraphNode.configure` can run before or after `LGraph.add`:

```mermaid
flowchart TD
  loadPath["LGraph.configure or LGraphCanvas._deserializeItems"] --> addFirst["LGraph.add emits add_node"]
  addFirst --> createdFirst["onCreated"] --> configureLater["LGraphNode.configure"] --> configured["onConfigured"]
  configureFirst["LGraphNode.configure before join"] --> addLater["LGraph.add emits add_node"]
  addLater --> createdLater["onCreated"] --> configured
```

### Connection, property and pointer hooks

25. `onConnectionsChanged` gives the side, index and name of the node's slot,
    whether it is now connected, and the peer node id and slot index of the
    link the host reports, on a disconnect too; a subgraph's own input or
    output is no node, so both are `undefined` there. When a node takes saved
    state, `LGraphNode.configure` reports every input as connected, with no
    link for the unlinked ones; the API passes on only the inputs with a
    link. The name is read from the slot the host passes, not looked up by
    index, because removing a connected slot shifts the later slots before
    the host reports the disconnect. For a link to a subgraph's input or
    output the host passes the subgraph's slot instead, so the API names the
    node's slot at that index, which after a removal can be the slot that
    moved into its place; the JSDoc says only that the name may be stale
    there.
26. `canConnect((node, { side, index, peerNodeId, peerIndex, peerType }) =>
    boolean)` is the host's question whether a link may join one of the
    node's slots and the slot at the other end, with the side and index of
    the node's own slot and the other end: `peerNodeId` and `peerIndex`,
    `undefined` for a subgraph's own input or output as in decision 25, and
    `peerType`, the type of the slot at the other end, read as a slot handle
    reads a type. Questions the host asks have no `on` prefix (`canConnect`,
    `canDrop`, `validateProperty`); notifications keep it.
    - The host asks it wherever it decides whether two slots can link: while
      a link is dragged, on the canvas (each slot's highlight,
      `LGraphNode.canConnectTo` and the hover over a slot or a node body),
      on Vue nodes (the compatible-slot map the drag builds) and on a
      subgraph's own input and output (`isValidTarget`, which the canvas IO
      nodes, the IO drop check and the Vue IO panel ask; the dragged slot's
      node is asked, with no peer node); when it
      picks a slot by type (a drop on a node body, the link-release search's
      `connectToNode`, `connectByType` and `connectByTypeOutput`, which skip
      a refused slot for the next one); and in LiteGraph's three link
      commits (`connectSlots`, `SubgraphInput.connect`,
      `SubgraphOutput.connect`), so every link a pack's `connectTo` makes is
      asked too. The hooks at both ends are asked; any `false` refuses. A
      hook that throws is reported and does not refuse.
    - It is pure and synchronous: an edit it makes through the API throws a
      `TypeError` (decision 28), and the hook fails. The host asks it at most
      once per slot pair in a drag and keeps the answer until the drag ends
      (`linkQuestion.ts`), so the drop reuses what the highlight showed.
    - It is never asked for links a load, undo or redo restores (they come
      back through `configure`, which makes no link), nor for those a paste
      or a subgraph conversion or unpack re-creates, nor for the links a
      remote collaborator's edit applies (`LiveGraphApplier` runs every
      remote apply in `restoringLinks`): that edit is already decided, and a
      local refusal would make the two documents diverge. A local drag to
      the same slot is still asked. Moving the slot end of a floating link
      (one whose other end is on a reroute) links no two slots, so it is not
      asked either; linking that chain to a real slot later is.
    - The type's own `onConnectInput` and `onConnectOutput` stay connect-time
      only and are never called during a drag; at the commit the hooks are
      asked first, so a link a hook refuses never reaches them. Those V1
      callbacks can still edit, so after them each commit checks that both
      ends are still the slots it was asked about, on nodes still in the
      graph (LiteGraph's `slotStays`), and refuses the link if not. The same
      check runs when a paste, a subgraph conversion or unpack, or a remote
      edit makes a link, since those call the V1 callbacks too.
    - Of the 38 V1 packs whose connection hooks answer a literal `false`, 22
      read the peer (cg-use-everywhere among them), so a veto without it
      could not be ported; the tests port two stored V1 vetoes that read it:
      cg-use-everywhere's Combo Clone, which links only to a `COMBO` input or
      an Everywhere node, and pixaroma's Text Pixaroma, which takes a link
      only from its subgraph's own input (`connectionHooks.test.ts`). A
      declared rule (accepted peer types or classes) covers 15 of their 43
      sites, so the hook stays.
    - Replaced: the 4.0 proposal's `onBeforeConnect`, asked only inside
      `onConnectInput` and `onConnectOutput` at the commit, so a drag showed
      a refused slot as a target; and its rule that a hook which removes or
      moves either end refuses the link. A hook can no longer edit, so that
      rule is gone; the `slotStays` check behind it stays for V1 callbacks.
27. Property changes have a check and a notification, both delivered from
    the node's `onPropertyChanged`, which `setProperty` and each property
    `configure` restores call.
    - `validateProperty((node, { name, value }) => true | { valid: true,
      value } | { valid: false, message? })` runs first. It is the host's
      question, so it has no `on` prefix (decision 26). `value` is a lazy
      frozen copy as a workflow would save it. `true` takes the value;
      `{ valid: true, value }` stores that value instead, as a copy; `{ valid:
      false, message? }` refuses the change: the host puts the old value back,
      `setProperty` answers `false`, and the host shows the message in a
      warning toast. The toast, not the Properties panel, because a property
      is set from many places (a pack's `setProperty`, a widget, the canvas
      property dialog, the Properties panel, legacy code) and only the toast
      reaches the user from all of them. Each hook sees the value the one
      before it normalised to, and the first refusal wins: later hooks are
      not asked. Any other answer (`undefined`, a bare value, `{ valid: true
      }` without a value, a message that is not text), a hook that throws,
      and a value the workflow cannot save are reported as a failing hook
      and refuse the change: a check that cannot be read is not taken as
      valid. It is pure and synchronous: an edit it makes throws (decision
      28). It is not asked for a value a load restores, nor for `cnr_id`,
      `aux_id` and `ver`, which no pack may change (decision 45). A
      deletion through `setProperty(name, undefined)` is asked about with
      `value` `undefined`, and `{ valid: true, value }` keeps the property.
    - `onPropertyChanged` is a pure notification of the value stored, after
      the checks.
    - The 4.0 proposal let `onPropertyChanged` replace the value with
      `event.setValue(value)`; it is withdrawn, and the check replaces it.
    - Replaced: an earlier draft's `onBeforePropertyChange((node, { name,
      value }) => valueToStore)`, where `undefined` stored the value as given
      and returning the current value refused. An answer that says whether
      the value is valid replaces a value that refused by equality, and a
      refusal can carry a message.
      Converted packs call it at 2 sites (rgthree-comfy's fast actions button
      and power prompt), which the converter lists for a person.
      `reject()` is withdrawn too: one converted pack called it
      (comfy-join-prompt, 2 sites; 2 V1 packs did the same); returning the
      current value refuses a change now.
    - A load never rewrites saved data: no check is asked about a value
      `configure` restores, which the API knows by a dispatcher on the
      class's `configure` that holds the saved node while it runs. A property
      a pack sets during the load (from `onConfigured`, say) is not a
      restored value, and an explicit `setProperty` from a hook is an edit
      like any other. A refusal by the type's own method stands and the hooks
      are not told. A bound widget can still show the original edit after a
      check replaces it, because the host updates the widget after the hooks
      run.
28. `onHover` is delivered from the node's `onMouseEnter` and
    `onMouseLeave`, which both renderers call (Vue nodes from
    `useNodeMouseCallbacks`). `onDoubleClick` is delivered from `onDblClick`,
    which Vue nodes never call, so it fires in the canvas renderer only; the
    host fix is the Nodes 2.0 team's
    ([#24162](https://github.com/Comfy-Org/ComfyUI_frontend/issues/24162)),
    and once it lands the hook fires under Vue nodes with no change here.
    `onDoubleClick` stays in 4.0, registered by node type only: through an
    `extend` that lists its types (decision 4) or a definition's `apply`,
    never on every node. Three converted packs use it: rgthree's Label and
    KJNodes' Set and Get nodes on their own types, and cg-use-everywhere on
    every node, which the converter lists for a person.
    Each renderer claim the JSDoc makes is tested: the canvas paths in
    `defs/hostPaths.test.ts`, the drop through the editor's own `drop`
    handler in `app.test.ts`, and Vue nodes by mounting `LGraphNode.vue` on
    a real graph and canvas (`LGraphNode.nodeApi.test.ts`: hover, drag-over,
    the node dropped on becoming the drop target, a widget's height and a
    node move).
    - A drop is decided synchronously and handled asynchronously. `canDrop`
      gets the node's handle and a frozen `DraggedFile` for each file the
      drag holds: its MIME type, and no name while it is dragged, since the
      browser gives names only at the drop. Both renderers call the node's
      `onDragOver` while a drag is over it; the node is the drop target if
      the type's own method accepts or a `canDrop` takes a file. At the drop
      the dispatcher reads the files while the browser still delivers the
      event, asks the type's own `onDragDrop` first (awaiting it if it is
      async) and, if that does not claim the drop, asks every `canDrop` again
      with each file's name and type. The node claims the drop, and the
      editor leaves it alone, if a `canDrop` takes a file; each `onDrop` then
      gets each `File` a `canDrop` of its own builder took. The editor does
      not wait for `onDrop`; a rejection is reported, as is a `canDrop` that
      throws, which takes nothing. `canDrop` only answers, as it is asked
      again for every drag-over: an edit it makes through the API (the edit
      core, a batch, `setStatus` or `setProgress`) throws a `TypeError`, so
      the hook fails and takes nothing.
    - The 4.0 proposal's `onDragOver` (the `DragEvent`, `true` to accept)
      and its promise-based `onDrop` claim are withdrawn: the claim waited on
      pack code while the browser's event had already been delivered. One
      converted pack uses the pair, for drop-to-import on every node type
      (rgthree-comfy), which the converter lists for a person.
    - The canvas renderer gives the drop only to the node that accepted the
      drag (`app.dragOverNode`); Vue nodes make any node the pointer drops
      on the target unless something under it handled the drop. App mode
      copies the node's drag methods into its widget data and calls them
      without the node as `this`, so the hooks are not asked there, and its
      drop zone can still stop the editor's own handling
      ([#23732](https://github.com/Comfy-Org/ComfyUI_frontend/issues/23732)).
      Upload widgets (`useNodeDragAndDrop`) assign `onDragOver` and
      `onDragDrop` on the node itself, which replaces the dispatchers there
      (decision 17).
29. A definition may also declare `onConnectionsChanged` and
    `onPropertyChanged`.

### Menus and colors

30. `addMenuItem(item)` adds an entry to the context menu of the type's
    nodes through the host extension's `getNodeMenuItems` hook, which both
    renderers' menus collect. The item is checked whole and copied when it is
    added: a plain object of `label` (text or a function), `when`, `run`,
    `items` and `order` only, with exactly one of `run` (a command) and
    `items` (a submenu, given as a function of the node). Submenus are one
    level deep, as every stored pack uses them. Two forms of the 4.0 proposal
    are withdrawn and refused: a static `items` array (7 sites in 4
    converted packs, rewritten as `items: () => [...]`), which duplicated the
    function, and an item with both `run` and `items` that ran when its
    submenu was empty (1 site, custom-scripts, rewritten as two entries
    whose `when` tests are each other's opposite).
31. Each time a node's menu opens, an item with `when` shows only if it
    returns `true`; a label and a submenu function are asked then, with the
    node's handle, inside the listener isolation. An item whose function
    throws or gives something unusable is left out for that open and
    reported the first time only. An empty submenu is not shown. A
    `run`, in a submenu too, does nothing for a node removed since the menu
    opened, or once the extension that added the item is disposed: the entry
    the menu holds checks at the click that the item is still one of the
    node's, since disposal cannot reach a closure the menu kept.
    - Where a pack's items go. The host's own sections stay as they are. The
      menu's extension area gets one section per pack, packs sorted by display
      name (the pack folder's name as the node source badge shows it, since
      the registry's display name does not reach the editor). `order` is a
      path, `'seed/2'` or `['seed', '2']`, compared segment by segment, two
      numbers by value and anything else by code unit, a prefix first; none
      counts as `'0'` and ties keep insertion order. It sorts only within its
      own pack, so no pack can move ahead of another. Orders of two or more
      segments are grouped by their first segment, with a divider between
      groups; a one-segment order is a position among the pack's ungrouped
      items, so the converter rewrites the old numbers (`order: 1` becomes
      `order: '1'`) with no dividers between them. A pack with more than five
      items shown (`PACK_MENU_ITEM_LIMIT`) is collapsed into one submenu named
      after it, a divider between its groups; a submenu item inside it is
      flattened to `Label › Item`, since the Nodes 2.0 menu nests one level
      only. The 4.0 proposal's numeric `order`, compared across every pack,
      is withdrawn and refused.
      - Both menus are built from the canvas's `getNodeMenuOptions`. The
        classic canvas shows that flat list itself; the Nodes 2.0 menu
        (`useMoreOptionsMenu`) converts it and sorts it into the host's
        sections with `buildStructuredMenu`, every entry with no host id
        going to its "Extensions" section. The API marks each pack entry with
        its section (`markExtensionMenuSection` in
        `lib/litegraph/src/types/nodeMenu.ts`); the classic list puts the
        sections after the node's own and legacy extension items, before
        Clone, a divider around each, and the Nodes 2.0 menu puts them after
        the legacy items in its Extensions section, a divider before each.
        Legacy items keep their place: in the classic list where they put them
        (a returned array at the top, a `push` after the host's items), in the
        Nodes 2.0 menu first in the Extensions section, as before.
      - V1 packs mostly add at the ends of the host menu (registry snapshot,
        mxToolkit excluded): 307 packs only append or return items from the
        extension hooks, 175 put them first (`unshift` or a returned array,
        including kjnodes, rgthree, easy-use, VideoHelperSuite and Impact),
        30 place them relative to a named host item (mostly after "Save
        Image", "Shapes", "Outputs" or "Open Image", or before the first
        divider), 5 at a fixed index and 7 remove or edit a host item (mostly
        "Open in MaskEditor"). Placement in the host's sections is not built.
32. `typeColor(type)` reads the host's link-color table
    (`LGraphCanvas.link_type_colors`); a missing or empty entry gives
    `undefined`, not the default link color.
33. `setTypeColor(type, color)` is withdrawn. One converted pack called it
    (comfyui-easy-use, 1 site); the converter lists it for a person. A pack
    colors its own slot types in its stylesheet with the CSS variable
    `--color-datatype-<TYPE>`, the type upper-cased, as the palettes do.
    Only Nodes 2.0 reads that variable, for the slot dots it draws (each
    slot carries `data-slot-type`). The classic canvas draws its slot dots,
    and both renderers draw links, from the canvas's color tables, which a
    palette fills and no CSS reaches; so in the classic canvas a type colored
    only in CSS keeps the default color, and its links do in both renderers.
    No color API replaces it in 4.0.
34. Without `setTypeColor` nothing re-colors a type after a palette is
    applied, so the theme service no longer calls into the API when it
    applies one: the `reapplyTypeColors` seam is gone from the version host.
35. `nodeColor(name)` gives a frozen copy of an entry of
    `LGraphCanvas.node_colors`, or `undefined` for a name the menu lacks, an
    `Object.prototype` name included.
36. `isTypeCompatible(outputType, inputType)` is
    `LiteGraph.isValidConnection`, the rule the host links by.
37. Type names given to `define` or `typeColor`, and every color name, must
    be non-empty text. `extend` refuses `''` (decision 5); `get` and `has`
    take it as a name no type has.

### Deferred and omitted APIs

38. Members of the old contract that no stored pack calls are not built:
    `NodeDefBuilder.setTitle`, `setCategory` and `setExecution`;
    `NodeDef.source`; `PropertyChangeEvent.previous`;
    `NodeDefinition.supply`, `onExecuted`, `onDragOver`, `onDrop` and
    `onPromptSerialize`. `NodeDefBuilder.onDrop` was counted with them, but
    rgthree calls it beside `onDragOver`, so it is built (decision 28).
    Without `setTitle` a late extension cannot rename a type other packs
    target; without `setExecution` only `define` decides whether a type runs
    in the frontend, on a class it owns, so disposing an extension cannot
    change how its nodes run.
39. Members that need another part of the API are left to it:
    `NodeDefinition.widgets`, `NodeDefBuilder.hideWidget` and `addWidget`,
    and `DefRegistry.defineWidgetType` to the widgets
    ([ADR-EXTENSIONS-NODE-API-0072](EXTENSIONS-NODE-API-0072-widgets.md));
    `NodeDefinition.resolve`, `NodeDefBuilder.setSupply`,
    `onPromptSerialize` and `onPreview` to frontend execution
    ([ADR-EXTENSIONS-NODE-API-0076](EXTENSIONS-NODE-API-0076-frontend-execution.md)).
    Pack-owned drawing belongs to a future canvas API. The V2 presentation
    fields with no host owner are refused as unknown presentation fields:
    `chrome: 'none'` (a node with no box), `sizing: 'fixed'` (Vue nodes
    keeping a declared rectangle) and `pinnedInteraction: 'pass-through'`
    (a pinned node letting clicks through) each need a renderer change. The
    converter drops them and tells a person.
40. `NodeDefBuilder.onUnplacedLink` and its event wait for a core change.
    `LinkConnector` announces `dropped-on-node` before it tries to place a
    link and nothing when placement fails. The proposed change is a
    cancelable `link-unplaced` event carrying the node, the link, the side
    and the pointer event, filed as
    [#24317](https://github.com/Comfy-Org/ComfyUI_frontend/issues/24317).
41. Nothing here exists for a sandbox: no proxies, no capability checks, and
    no hook made asynchronous for one, so the awaited `onPromptSerialize` of
    the old contract is not built here. `onDrop` is the one hook whose
    promise the API awaits, because the editor already awaits a node's
    `onDragDrop`.
42. Converting V1 code:
    - A prototype patch or `nodeCreated` override made after nodes exist
      becomes a late `extend`, which reaches only nodes that join afterwards;
      the pack reads existing nodes through `comfy.graph`.
    - An override that reads or writes `this` becomes a hook given a handle
      and frozen copies; fields go through the read and edit members.
    - Running before the previous method, changing its arguments or return
      value outside a hook's contract, stopping the caller by throwing, or
      handling a drop before the type's own method has no V4 form (decision
      17).
    - An override that also ran for a node being built or not yet added (a
      `setSize` or `setProperty` in a constructor) has no hook: hooks run
      only for a node in a graph (decision 16).
    - `nodeCreated` at construction becomes `onCreated` when the node joins a
      graph; an `onSerialize` override that edits the saved object returns
      the fields to save instead.
    - Overrides that ran in module order become hooks in the order the
      extensions were made. An assignment over a method still replaces the
      dispatcher, and a subclass registered under another name is extended
      by its own type (decision 17).

### The pack that owns a definition

43. A pack's module calls `const packId = comfy.registerPack(import.meta)`
    for its `PackId`, a frozen `{ id, version }`. The identity is the pack's
    own `pyproject.toml`: `[project] name`, which the registry keeps unique
    and owner-checked, lower-cased, is the id, and `[project] version` the
    version (`undefined` when there is none).
    - The backend checks every pack whose JavaScript calls `registerPack`
      before it imports any custom node, refuses one that fails (it does not
      load at all, so its JavaScript is never served), and serves the
      verified records at `GET /extension_packs`, one per served folder
      (`segment`). The extension loader fetches them beside the extension
      list and gives them to the API through `useNodeApiHost().providePacks()`
      before any custom script loads, so `registerPack` is synchronous. A
      startup the canvas disposes before they arrive stops its request and
      gives none, so it cannot replace the records of the startup after it.
    - A list that gives one id for two folders, or two records for one
      folder (a stale or hand-edited file), says nothing reliable about
      those folders: each of them loads unverified, as with no list at all,
      with its own `folder:<segment>` `PackId`, so no folder shares another's
      `PackId`, version or folder entry, and a pack the backend did check is
      not refused for a file it cannot vouch for. The API logs one warning
      naming the id and the folders. The other records stand.
    - `registerPack` reads `meta.url`, takes its path below the install's
      `<base>/extensions/` (an install may run under a prefix), decodes the
      folder segment and gives that record's `PackId`; every module of a pack
      gets the same object, at a later startup of the app too while the
      backend gives the same record. It throws a `TypeError` for a `meta` with no text
      `url`, a URL not under `<base>/extensions/<segment>/`, a segment with
      no record, an id that is not a registry id (the workflow schema's
      `cnr_id`: letters, digits, `.`, `_` and `-`, so never a `:`), and an id
      that is a field the node saves or `extensions`, since the configure view
      spreads each pack's entry over the node's fields. The backend refuses
      such ids at startup; both read the one list of the node's saved fields
      (`NODE_CANONICAL_FIELDS` here).
    - The registry keeps names unique and owner-checked only for packs
      published to it: a git-only pack whose `[project] name` matches
      another author's registry pack is given that id.
    - The host keeps the `PackId`s it issued; `define` and `extend` refuse
      anything else, a copy included, with a `TypeError`.
44. An older backend has no `/extension_packs`, and Cloud can run a newer
    frontend against one. A failure to get the records (an error status, a
    network error, a reply that is not JSON or not a list of records, or a
    reply not read to its end within the bound `api.fetchApi` sets on
    headers, which the lookup applies to the body too) means no verification
    is available: the loader logs it once, and `registerPack` gives a
    `PackId` whose id is `folder:` and the decoded folder segment exactly as
    served (`folder:ComfyUI_MyPack`), and whose version is `undefined`. Such a
    `PackId` stamps nothing (decision 45) and saves under that id.
    - The two key spaces are disjoint: a verified id is a registry id, which
      has no `:` (decision 43), so a folder key is never a pack's id, and two
      folders whose names differ only in case are two packs with two
      entries.
    - A verified pack saves under its id only and reads only
      `extensions[id]`. It never reads, moves or deletes a `folder:` entry,
      even one whose folder names its id: a folder key records where a pack
      was served, not which pack wrote the entry, and another machine can
      have an unrelated pack installed under the same folder name (#23786,
      a saved `folder:Outline` entry was delivered to, and on the first save
      moved under, a verified `outline` that happened to install there).
      Nothing persisted names the owner of a folder entry, so the entry stays
      in the workflow untouched, and the pack that wrote it, loaded
      unverified again, reads it. A pack never reads or moves a key that is
      neither its id nor, unverified, its own folder key, so the entry of a
      pack that is not installed is kept too. Nothing had been released
      under the earlier bare folder keys, so nothing migrates them.
    - A newer frontend on a backend without `/extension_packs` (opt-in setups
      such as `--front-end-version`, and Cloud until its ingest passes the
      route through) uses folder keys. Once a verifying backend has saved a
      workflow, such a frontend no longer sees the fields saved under the id,
      and what it saves goes under its folder key, which a verifying backend
      never reads. Both are kept in the workflow.
    - The `ServedPack` type in `shared/versionHost.ts` and the zod schema in
      `extensionPacks.ts` describe the same record; the dependency rules keep
      the host's parse apart from the API's type.
45. `define` stamps `properties.cnr_id` with the pack's id and
    `properties.ver` with its version, when there is one, on each node of its
    types as the node is constructed, so a workflow opened without the pack
    names the pack to install. The workflow schema takes every id
    `registerPack` gives (decision 43); the version is stamped only when the
    schema takes it (`zNodePackMetadata`, as `executionUtil` checks before it
    sends them): a PEP 440 version such as `7.8` is not semver, and stamping
    it would make every saved workflow fail validation. `aux_id`, the GitHub
    repository id the missing-node dialog falls back to, is not stamped. A
    workflow's saved pack properties are kept as one unit: if it saved any of
    the three, the node takes all of them, and loses a stamped one it
    lacks, before the host restores its properties one by one, so a load
    never makes a pair that never existed and no hook the load calls
    (`onPropertyChanged`, in any key order, or `onConfigured`) sees one. A node saved with none of them gains the
    stamp when it loads, the one exception to "a load never rewrites saved
    data" (decision 27). A pack cannot change `cnr_id`, `aux_id` or `ver`:
    `setProperty` and the edit core's property patch refuse those names with
    a `TypeError`, and `validateProperty` is not asked about them.

## Known gaps in the current code

These are places where the code at this point does not yet meet the decisions
above. Each is open work for this API, not part of the contract.

- **Backend.** The backend check and `/extension_packs` are a release
  dependency: ComfyUI's side is
  [Comfy-Org/ComfyUI#17746](https://github.com/Comfy-Org/ComfyUI/pull/17746),
  and Cloud's route is in review. Until a backend serves the records, every
  pack runs on the fallback of decision 44.
- **Unplaced links (decision 40).** `onUnplacedLink` is not built until
  `LinkConnector` announces a link dropped on a node that it cannot place
  ([#24317](https://github.com/Comfy-Org/ComfyUI_frontend/issues/24317)).

## Alternatives considered

- Call the API from `litegraphService.registerNodeDef`. That changes a host
  function to serve the API, when the extension hook it already calls gives
  the same information early enough for `extend`.
- Read definitions from the node-definition store. It updates only after the
  types register and only when the Vue app is ready, and it lists
  frontend-only types without their slots. The LiteGraph registry has classes
  but no definitions. The API's index holds one frozen JSON copy of each
  definition (4 ms to 12 ms for 1,000 types).
- Hear `onCreated` through the prototype's `onAdded`. It runs before the
  host's graph intent, so it cannot tell a load from an import, and the
  graph's load state (`isGraphLoading`) is set only for `loadGraphData`.
- Hear node lifecycle through each graph's `node:added` and `node:removed`.
  A listener per graph would have to follow every graph the host makes and
  replaces, and `node:removed` fires after the node has left, too late to
  read it through its handle.
- Store a `setValue` replacement through `setProperty`. That runs inside the
  host's `setProperty`, which then stores its own value over it or puts the
  earlier one back.
- Remove a dispatcher when its last callback goes. Another pack may have
  wrapped the method since, and taking ours out would drop theirs.
- Index extensions by type name. Registration tests each extension once per
  type, a string comparison for most selectors, with one path for names,
  patterns and functions; nobody has measured a cost an index would remove.
- Have the pack declare its id in JavaScript (`registerPack({ id })`), or
  take it from the folder alone. A declared id is unchecked, so two packs can
  claim one, and a folder name is chosen by whoever cloned the repository;
  the registry id in `pyproject.toml`, checked by the backend, is neither.
- Keep `onSerialize` fields at the top level of the saved node and refuse a
  name the node already has. The node's fields change as the host does, and
  two packs would still share one namespace.

## Consequences

- Hooks on a type run in the order their extensions were made, a
  definition's own first, however the pack modules loaded.
- An extension made late reaches the nodes that join a graph afterwards and
  never one already there; a pack that needs the existing nodes reads them
  with `comfy.graph`.
- A legacy pack that replaces a prototype method without calling the one it
  replaced drops the API's dispatcher for that type, as it drops another
  pack's today.
- `ExecutionResult` is declared with these hooks because `onExecuted`
  delivers it; frontend execution uses the same type.
- A pack's own slot types are colored only in CSS, so the classic canvas
  and every renderer's links show them in the default color (decision 33).
- Host changes: the extension loader fetches `GET /extension_packs`
  (`extensionPacks.ts`) beside the extension list and gives the records to
  `useNodeApiHost().providePacks()` before custom scripts load; the v4 store
  tells the API where extensions are served (`api.fileURL`) and its
  `publish()` registers the extension; the extension store lists the extension as always enabled,
  reading its name from `defs/nodeTypeHooksName.ts`, the host's only runtime
  import from the API's folder. Every other host call reaches the API
  through the node API host. LiteGraph asks `canConnect` through one
  seam, `linkQuestion.ts` (decision 26): a method the API puts on a node
  class under a symbol, asked by `LGraphNode.canConnectTo`, the slot
  highlight in `drawSlots`, the canvas hover, the type searches
  (`findInputByType`, `findOutputByType`, `findConnectByTypeSlot`, through
  `utils/collections.ts`), `LinkConnector` (which starts and ends a drag's
  remembered answers), the Vue drop resolver (`linkDropOrchestrator.ts`)
  and the three link commits; paste (`graphTransfer.ts`) and subgraph
  conversion and unpack (`LGraph.ts`) and the collaboration applier
  (`liveGraphApplier.ts`) restore links without asking; a subgraph's own
  slots ask in `SubgraphInput.ts` and `SubgraphOutput.ts`. V1
  callbacks are not asked during a drag. After them, each of the three
  commits checks with `slotStays` (`node/slotLinks.ts`) that a legacy
  `onConnectInput` or `onConnectOutput` left both ends in place, and refuses
  the link if one moved or left the graph.
  `LGraph.configure` and `LGraphNode.configure` mark and end a loaded node's
  wait for its saved state (`awaitingSavedState.ts`, decision 18), and the
  editor's definition reload checks the HTTP status on every reload, which
  the withdrawn `refresh()` needed and the host keeps (decision 13). A refused reload with no late custom-node hooks owed is
  now reported, as `node_defs_reload_failed`; before, the editor did not
  check the status then. A refusal while hooks are owed is still reported as
  `late_extension_failed`, so a dashboard watching that key sees no change.

## What this feature replaces or duplicates, and why

- **The type index** sits beside `LiteGraph.registered_node_types` and the
  node-definition store: the first has no definitions and includes types
  that were never defined, the second updates later than the hook.
- **Reading a definition** does not use `transformNodeDefV1ToV2` from
  `@comfyorg/object-info-parser`. It names an unnamed output
  `output_<index>` where the host's nodes and this API use the type, spreads
  an input's declared options into the spec (renaming some, as `type`
  becomes `chartType` for a chart) instead of keeping the declaration as
  written, and assumes a well-formed definition, which decision 8 does not.
  Input types and combo values come from its `getInputSpecType` and
  `getComboSpecComboOptions`, and the shown names from the host's
  `resolveNodeDefText` and `resolveNodeDefSlotText`.
- **Copying a definition** uses the JSON copy and deep freeze handles use
  for property values, in `nodeApi/shared/savedCopy.ts`.
- **Reading the load state** uses the source the host's graph intents carry
  (`onGraphIntent`), not a new flag.
- **Saved fields** go through the host's extension payload in
  `extensionPersistence.ts`: its namespaced `extensions` bucket, which it
  already keeps aside on load and writes back on save, keyed by the pack's
  id.
- **Pack identity** is the registry's: `properties.cnr_id` and `ver`, which
  the host already reads for missing nodes and sends with the prompt, and
  the backend's check of `pyproject.toml`. The `PackId`s are kept in a
  `WeakMap` so only an issued object passes.
- **Type colors** are the host's own table, with a record of each pack's
  claim beside it so a disposer takes back only its own color.
  `getLinkTypeColor` in `litegraphUtil.ts` reads the same table but gives the
  default link color for a type with none, which would hide that the type is
  uncolored.
- **A defined type's presentation** uses the host's class fields
  (`title_mode`, `collapsable`) and the edit core's `chooseResizable`;
  nothing new holds it, and nothing puts it back after the host's unpin.
- **Calling a pack callback** goes through `callListener`, the isolation the
  listener primitive already had, exported so every callback the API calls
  is reported the same way.
