# ADR-VIEWPORT3D-0108: Load3D capture, model loading and viewport rendering

Date: 2026-12-05

## Status

Accepted

## Context

`@comfyorg/viewport3d` loads meshes, point clouds and Gaussian splats through
adapters and renders them with three.js and Spark. The Load3D extension
captures scenes for queueing and renders thumbnails offscreen. These decisions
were recovered from code comments in the comment purge.

## Decision

### Adapter dispatch (`defaultAdapters`, `ModelLoadResult`, `AdapterRef`)

Adapters declare their extensions. For a shared extension (`.ply`) the
adapter with an async `matches()` tiebreaker comes first and the unconditional
one is the fallback, so splats precede point clouds. Capabilities ride with
each load result because one adapter can report different capabilities per
file. A single `AdapterRef` created in `createLoad3d` is written by
`LoaderManager` and read by `SceneModelManager` and `Load3d`, so lookups do
not depend on construction order.

### Load serialisation and cancellation (`Load3d.loadModel`, `LoaderManager`)

The load tail is published before waiting so `whenLoadIdle()` sees queued
loads; the queue swallows rejections only because they already reached the
`loadModel` caller. Parsers ignore abort signals, so an aborted load can still
resolve. Adapters write to the model manager synchronously during `load()`, so
those writes are gated on load id and abort state, which makes superseded
results safe to dispose.

### Capture and lifecycle (Load3D extension)

- `onSceneInvalidated` lets callers drop frontend capture caches when
  `model_file`, `width` or `height` change, local or remote.
- Capture waits for `whenLoadIdle` so it captures the scene the queue will
  run. Executed results always reapply, even for the same path. Matrices apply
  only if the load generation is unchanged.
- The advanced preview (`createPreview3DAdvancedExtension`) installs
  `onExecuted` outside `waitForLoad3d` so results that arrive before the
  viewer mounts are not dropped; the `Preview3D` path installs it inside
  `waitForLoad3d` and has no such guarantee.
- Snapshots write the camera through `toRaw(node.properties)`; writing
  through the proxy re-dirties the scene and the capture loop never settles.
- `generateModelThumbnail` serialises renders, gives up on deadline or abort,
  and keeps the renderer lease until parse work settles or a grace period
  expires.
- Popover exclusivity is managed in shared state because `@pointerdown.stop`
  on the container blocks reka-ui outside dismissal (on Safari even the focus
  fallback).

### Credential-bearing URLs

The agent path may pass a URL with credentials. Silent loads never log the
URL, and the unknown-type error is URL-free.

### Spark renderer (`SceneManager`)

Spark 2.x needs a `SparkRenderer` in the scene or splats render nothing. Its
`onDirty` fires twice per first paint and is exposed as a passive promise;
wiring it to `forceRender` caused a render/dirty cascade that made splats
balloon during camera interaction.

### OBJ worker (`MeshModelAdapter`)

The pre-bundled `wwobjloader2` worker module is used; the unbundled worker has
ES imports that fail in production builds.

### Bundle boundary

three.js stays out of the main bundle. `load3dService` lazy-imports the
viewport, and `constants.ts` and `interfaces.ts` import three.js types only,
so the main bundle can use them without loading three.js.

### Conventions

World space is right-handed and Y-up. `FastPLYLoader` exists because it parses
simple ASCII PLY files four to five times faster than three.js `PLYLoader`.

## Consequences

- New adapters must register in the right order, report capabilities per
  load, and respect the load-id gate.
- Captures match what is queued.
- Spark upgrades must re-check the `onDirty` behaviour.
