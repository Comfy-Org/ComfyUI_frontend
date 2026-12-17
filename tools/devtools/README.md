# ComfyUI DevTools

This directory contains development tools and test utilities for ComfyUI, previously maintained as a separate repository at `https://github.com/Comfy-Org/ComfyUI_devtools`.

## Contents

- `__init__.py` - Server endpoints for development tools (`/api/devtools/*`)
- `dev_nodes.py` - Development and testing nodes for ComfyUI
- `fake_model.safetensors` - Test fixture for model loading tests

## Purpose

These tools provide:

- Test endpoints for browser automation
- Development nodes for testing various UI features
- Mock data for consistent testing environments

## Usage

During CI/CD, these files are automatically copied to the ComfyUI `custom_nodes` directory. For local development, copy these files to your ComfyUI installation:

```bash
cp -r tools/devtools/* /path/to/your/ComfyUI/custom_nodes/ComfyUI_devtools/
```

## Try widget augmentation

ComfyUI loads the example from `web/widgetAugmentations.js`. Restart ComfyUI and reload the frontend. Add **Node With Augmented Textarea**.
Type `studio` in **prompt** to open suggestions, then press Enter to insert one.
Press Undo to restore the query. The **notes** field has no extension suggestions.
With Nodes 2.0 enabled, expand **prompt** and try the same query in the dialog.
The live hint counts prompt tags. Enter `blue_eyes ; soft_focus`, then click
**Normalize tags** to produce `blue eyes, soft focus`. Undo restores the original.

The example declares `widgetAugmentations` through `app.registerExtension`.
Each contribution has an extension-scoped `id`, a `target`, and a `kind`. A
`target` is either an exact `{ nodeType, widgetName }` or a predicate that
receives the widget and returns `true` for each widget it augments. The widget
is `{ nodeType, widgetName, nodeLocator }`: `nodeLocator`, when core knows it,
finds the widget's node through `extensionManager.workflow.nodeLocatorIdToNode`,
in the root graph or a subgraph. Every callback below that receives `widget`
receives this same object.
The kinds are:

- `text-completion` supplies synchronous suggestions through
  `suggest(query, { widget, textAfter })`. A suggestion is a string, or a
  `{ label, insert }` pair that shows `label` and inserts `insert` in place of
  the query; empty labels and inserts are skipped. `widget` is the widget being
  edited and `textAfter` is the text after the caret. The query is the text
  before the caret after the last of the optional `delimiters` characters
  (default `,;` and newline), without leading whitespace. Core asks for
  suggestions once the query reaches `minQueryLength` code points (default
  2). Suggestions open on input; a provider with `openOnClick: true` is also
  asked when the textarea is clicked, and only such a provider may set
  `minQueryLength` to 0.
- `hint` returns plain text from the current widget value through `text(value)`.
- `text-action` supplies a button `label` and a synchronous
  `transform(value, { widget })` returning the replacement text. An action
  whose result arrives later, such as speech recognition, can keep
  `widget.nodeLocator` with `extensionManager.workflow.activeWorkflow`, and
  write the widget's value when it lands only if that workflow is still the
  active one: a locator names a node in the open workflow, and another
  workflow can have a node with the same locator.
- `path-completion` supplies asynchronous `suggest(value, { signal,
  showAllFiles, widget })` results and `parent(value)` navigation. Results distinguish
  directory and file entries from an unavailable listing.

Core renders contributions, isolates callback failures, honors extension
enablement, and removes contributions when an extension unregisters. Text edits
use the normal input pipeline and native undo. Read-only, disabled, composing,
stale, and over-length edits are refused. There is no direct-value fallback
when native insertion is unsupported.

The prototype supports multiline native textareas in both node renderers and
the expanded editor. It does not expose widget elements, callbacks, arbitrary
mounting, or a generic value setter. It does not augment canvas-painted controls
or the ProseMirror agent editor. Register immutable contributions; replace the
extension registration rather than mutating an installed contribution.

The Vite development server does not load backend extension scripts. To try the
example there, register its exported `extension` through
`app.registerExtension` after startup.

### Try path completion

Enable Nodes 2.0 and add **Node With Path Completion** and **Node With Image
Path Completion**. One registration covers both, the way VideoHelperSuite could
cover all of its path nodes. Its predicate matches `path` and `image` widgets on
node types ending in `PathCompletion`. **notes** is a neighboring, unaugmented
single-line field.

1. Click **path**, initially `/media/`, to open the draft editor and wait for the listing.
   The directory `clips/` and `.mp4` files appear. Select `clips/` to
   navigate to `/media/clips/`, then use parent navigation to return.
2. Focus the draft and use arrow keys and Tab to fill a suggestion without
   confirming. Native undo restores the previous draft. Clicking a file
   confirms it; workflow undo restores the previous widget value. Core inserts
   punctuation as typed. Type quickly to exercise cancellation of stale requests.
3. Return to `/media/` and enable **Show all files** to reveal `notes.txt`.
   Disable it to restrict files to `.mp4` again; directories remain visible.
4. Enter `/unavailable/` and retry the listing. It stays unavailable by design;
   enter `/unavailable/manual.mp4` manually and select **Confirm**. Suggestions
   never validate the path. `/media/missing` instead has a ready,
   empty listing.
5. In **image**, open `/images/`. The same provider lists `portrait.png` and
   hides `intro.mp4`, because it filters by the widget it serves.
6. Type `/media/` in **notes** and confirm no path suggestions appear. In the
   legacy canvas renderer, **path** stays a plain manual widget.

This example uses a deterministic in-memory directory tree, not the backend
filesystem or a VHS endpoint. Aborted requests clear their timer and listener;
completed requests release the listener. Path completion currently hosts only
native single-line STRING widgets in Vue Nodes 2.0, not legacy canvas widgets
or multiline textareas. The textarea example above works in both renderers.

## DynamicGroup contract test

`Node With Dynamic Group` repeats a LoRA-shaped widget template and returns its
received rows as JSON. It does not load models. Connect its output to Preview as
Text. Enable Modern Node Design (Node 2.0) to edit its dynamic rows; legacy
canvas shows one Node 2.0-only notice per group instead of editable controls.

This test-only node imports the unstable internal `_DynamicGroup` implementation
from [ComfyUI #16811](https://github.com/Comfy-Org/ComfyUI/pull/16811).
Backends without that internal class do not register it. The browser scenarios in
[`dynamicGroup.spec.ts`](../../browser_tests/tests/vueNodes/widgets/dynamicGroup.spec.ts)
use real `/object_info`, workflow storage and execution, and run in the regular
E2E shards against the CI image's backend.

## Migration

This directory was created as part of issue #4683 to merge the ComfyUI_devtools repository into the main frontend repository, eliminating the need for separate versioning and simplifying the development workflow.

## Node menu compatibility fixtures

`web/ecosystemSimulacra.js` includes reduced custom-node menu additions that run
against the real frontend when `Comfy.DevTools.EcosystemSimulacra` is `true`
in localStorage. They contain no substitute core producer, converter, or
renderer. Synthetic removal, reordering, and complete-override probes belong to
the Playwright tests rather than the devtools extension.

- [Custom Scripts SwapResolution](https://github.com/pythongosssss/ComfyUI-Custom-Scripts/blob/609f3afaa74b2f88ef9ce8d939626065e3247469/web/js/swapResolution.js)
  wraps the previous node hook, swaps the actual width and height widgets, and
  returns the previous hook's result.
- [Custom Scripts NodeFinder](https://github.com/pythongosssss/ComfyUI-Custom-Scripts/blob/609f3afaa74b2f88ef9ce8d939626065e3247469/web/js/nodeFinder.js)
  groups graph nodes by type, orders them by horizontal position, and centers
  the chosen node through nested declarative menus. The original wraps the
  canvas menu; the fixture applies this addition to the node menu to exercise
  its compatibility boundary. Execution-following features are not reproduced.
- [rgthree Connections Layout and menu helper](https://github.com/rgthree/rgthree-comfy/blob/bc48c6aaeca87bedbc14245d89f9bc6be37a630e/web/comfyui/utils.js)
  inserts a submenu after Shape, opens a real native menu from its callback,
  and writes the selected `connections_layout` property.
  The fixture preserves that imperative callback and global child-menu callback.
  It does not reproduce rgthree's connection-position renderer overrides.

These additions stress the legacy callback contract:

- [rgthree Queue Selected Output Nodes](https://github.com/rgthree/rgthree-comfy/blob/bc48c6aaeca87bedbc14245d89f9bc6be37a630e/src_web/comfyui/menu_queue_node.ts)
  inserts an item with `className`, an `&nbsp;` entity, and `disabled` until an
  output node is selected, positioned relative to core labels. The fixture
  marks the selected output nodes as `queued` instead of queueing a prompt.
- [rgthree Power Primitive Set type](https://github.com/rgthree/rgthree-comfy/blob/bc48c6aaeca87bedbc14245d89f9bc6be37a630e/src_web/comfyui/power_primitive.ts)
  splices a submenu of plain strings handled by one `submenu.callback` at the
  top of the menu and returns `[]`. The fixture sets the KSampler sampler.
- [use-everywhere UE Connectable Inputs](https://github.com/chrisgoringe/cg-use-everywhere/blob/61e7bb9399b5f3cac9b1ff9a1197c5abc45edf21/js/use_everywhere_settings.js)
  reads the node from the callback's fifth argument, opens a native child menu,
  decorates `submenu.root`, and returns `true` from the child callback to stay
  open while toggling `input_ue_unconnectable`.

These are attributed adaptations, not copies of complete extensions. Passing
their browser scenarios does not establish compatibility with those packages
as a whole.
