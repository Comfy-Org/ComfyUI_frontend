# ADR-VIEWPORT3D-load3d-model-loading-and-rendering-constraints: Load3D model loading and rendering constraints

Date: 2026-12-05

## Status

Accepted

## Context

`@comfyorg/viewport3d` loads meshes, point clouds and Gaussian splats through adapters and renders them with three.js and Spark. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### Adapter dispatch (`defaultAdapters`, `ModelLoadResult`, `AdapterRef`)

Adapters declare their extensions; for a shared extension (`.ply`) the adapter with an async `matches()` tiebreaker comes first and the unconditional one is the fallback, so splats precede point clouds. Capabilities ride with each load result because one adapter can report different capabilities per file. A single `AdapterRef` created in `createLoad3d` is written by `LoaderManager` and read by `SceneModelManager` and `Load3d`, so lookups do not depend on construction order.

### Load serialisation and cancellation (`Load3d.loadModel`, `LoaderManager`)

The load tail is published before waiting so `whenLoadIdle()` sees queued loads; the queue swallows rejections only because they already reached the `loadModel` caller. Parsers ignore abort signals, so an aborted load can still resolve; adapters write to the model manager synchronously during `load()`, so those writes are gated on load id and abort state, which makes superseded results safe to dispose.

### Credential-bearing URLs

The agent path may pass a URL with credentials. Silent loads never log the URL, and the unknown-type error is URL-free.

### Spark renderer (`SceneManager`)

Spark 2.x needs a `SparkRenderer` in the scene or splats render nothing. Its `onDirty` fires twice per first paint and is exposed as a passive promise; wiring it to `forceRender` caused a render/dirty cascade that made splats balloon during camera interaction.

### OBJ worker (`MeshModelAdapter`)

The pre-bundled `wwobjloader2` worker module is used; the unbundled worker has ES imports that fail in production builds.

### Bundle boundary (`constants.ts`, `interfaces.ts`)

These modules import three.js types only, so the main bundle can use them without loading three.js.

### Conventions

World space is right-handed and Y-up. `FastPLYLoader` exists because it parses simple ASCII PLY files four to five times faster than three.js `PLYLoader`.

## Consequences

New adapters must register in the right order, report capabilities per load, and respect the load-id gate. Spark upgrades must re-check the `onDirty` behaviour.
