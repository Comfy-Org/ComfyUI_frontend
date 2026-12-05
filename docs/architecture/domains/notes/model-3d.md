# 3D model viewer notes

Constraints that code in the `model-3d` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Model loading

- Adapters declare their extensions. When two share an extension (`.ply`), the adapter with an async `matches()` tiebreaker is registered first and the unconditional one is the fallback, so splats take precedence over point clouds. New adapters must be registered in that order.
- Capabilities travel with each `ModelLoadResult`, because one adapter can report different capabilities for different files.
- `createLoad3d` creates a single `AdapterRef`. `LoaderManager` writes it and `SceneModelManager` and `Load3d` read it, so lookups do not depend on construction order.
- `Load3d.loadModel` publishes the load tail before it waits, so `whenLoadIdle()` sees loads that are still queued. The queue swallows rejections only because they have already reached the `loadModel` caller.
- Parsers ignore abort signals, so an aborted load can still resolve. Adapters write to the model manager synchronously during `load()`, so those writes are gated on the load id and abort state, which makes superseded results safe to dispose.
- The agent path may pass a URL that contains credentials. Silent loads never log the URL, and the unknown-type error never includes it.
- `MeshModelAdapter` uses the pre-bundled `wwobjloader2` worker module, because the unbundled worker has ES imports that fail in production builds.
- `FastPLYLoader` exists because it parses simple ASCII PLY files four to five times faster than three.js `PLYLoader`.
- three.js stays out of the main bundle: `load3dService` lazy-imports the viewport.

## Capture and lifecycle

- `onSceneInvalidated` lets callers drop frontend capture caches when `model_file`, `width` or `height` changes, whether the change is local or remote.
- Capture waits for `whenLoadIdle`, so it captures the same scene the queue will run. Executed results are always reapplied, even for the same path. Matrices are applied only if the load generation has not changed.
- `createPreview3DAdvancedExtension` installs `onExecuted` outside `waitForLoad3d`, so results that arrive before the viewer mounts are not lost. The `Preview3D` path installs it inside `waitForLoad3d` and has no such guarantee.
- Snapshots write the camera through `toRaw(node.properties)`. Writing through the proxy marks the scene dirty again, and the capture loop never settles.
- `generateModelThumbnail` renders one thumbnail at a time and gives up on a deadline or an abort. It keeps the renderer lease until parsing settles or a grace period expires.
- Popover exclusivity is kept in shared state, because `@pointerdown.stop` on the container blocks reka-ui's outside-click dismissal (and, on Safari, even its focus fallback).
