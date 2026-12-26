# 3D model viewer notes

Constraints that code in the `model-3d` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Model loading

- Adapters declare their extensions. When two share an extension (`.ply`), the adapter with an async `matches()` tiebreaker is registered first and the unconditional one is the fallback, so splats take precedence over point clouds. New adapters must be registered in that order.
- Capabilities travel with each `ModelLoadResult`, because one adapter can report different capabilities for different files; an adapter's `capabilities` property is only the family default, so consumers read the live value from `adapterRef.capabilities`.
- `createLoad3d` creates a single `AdapterRef`. `LoaderManager` writes it and `SceneModelManager` and `Load3d` read it for capability, bounds and dispose lookups, so lookups do not depend on construction order.
- Callers check the `LoadModelOutcome` of `loadModel` before post-load steps (camera restore, widget commit, capability capture): `loaded` means fetched, parsed and set up; `cancelled` means a newer load or `dispose()` superseded it and the manager may be torn down; `empty` means no filename, no claiming adapter or no model; `unknown-type` means the type could not be told from the name; `not-found` means HTTP 404; `failed` means fetch, parse or setup threw. With `{ silent: true }` every outcome except `loaded` and `cancelled` rejects instead.
- `Load3d.loadModel` publishes the load tail before it waits, so `whenLoadIdle()` sees loads that are still queued. The queue swallows rejections only because they have already reached the `loadModel` caller.
- Parsers ignore abort signals, so an aborted load can still resolve. Adapters write to the model manager synchronously during `load()`, so those writes are gated on the load id and abort state, which makes superseded results safe to dispose.
- The agent path may pass a URL that contains credentials. Silent loads never log the URL, and the unknown-type error never includes it.
- `MeshModelAdapter` uses the pre-bundled `wwobjloader2` worker module, because the unbundled worker has ES imports that fail in production builds.
- `FastPLYLoader` exists because it parses simple ASCII PLY files four to five times faster than three.js `PLYLoader`.
- three.js stays out of the main bundle: `load3dService` lazy-imports the viewport.

## Adapter capabilities

- `fitToViewer` controls both auto-normalize/centering on load and the explicit fit-to-viewer action; splats set it false because they render self-sized at a fixed camera distance.
- `requiresMaterialRebuild` makes a material mode change rebuild the scene object instead of traversing the mesh tree; it is true only for point-cloud PLY, which swaps Mesh and Points.
- `gizmoTransform` is false for adapters whose already-normalized output makes user transforms meaningless, such as PLY point clouds, which hides the translate/rotate/scale gizmo.
- An empty `materialModes` array hides the material-mode dropdown.
- `fitTargetSize` is the world-space size of the largest dimension after fit-to-viewer, relative to the 20-unit scene grid; splats use a larger value so they do not shrink to a quarter of the floor.
- An adapter implements `computeBounds` when `Box3.setFromObject` does not walk its renderer's geometry (Gaussian splats); otherwise `Box3.setFromObject` is used.
- An adapter implements `disposeModel` to release renderer-owned state beyond THREE's geometry/material dispose (sparkjs `SplatMesh` GPU and worker state); it runs when the model is removed on reload or teardown.
- Adapters that opt out of fit-to-viewer provide `defaultCameraPose`, whose size/center pair goes to `CameraManager.setupForModel` as if the model had been normalized.

## Capture and lifecycle

- `onSceneInvalidated` lets callers drop frontend capture caches when `model_file`, `width` or `height` changes, whether the change is local or remote.
- Capture waits for `whenLoadIdle`, so it captures the same scene the queue will run. Executed results are always reapplied, even for the same path. Matrices are applied only if the load generation has not changed.
- `createPreview3DAdvancedExtension` installs `onExecuted` outside `waitForLoad3d`, so results that arrive before the viewer mounts are not lost. The `Preview3D` path installs it inside `waitForLoad3d` and has no such guarantee.
- Snapshots write the camera through `toRaw(node.properties)`. Writing through the proxy marks the scene dirty again, and the capture loop never settles.
- `generateModelThumbnail` renders one thumbnail at a time and gives up on a deadline or an abort. It keeps the renderer lease until parsing settles or a grace period expires.
- The Load3D viewer dialog content only removes its own listeners and observers when it unmounts; the viewer itself is disposed by the dialog's `onClose`, which calls `useLoad3dService().handleViewerClose`.
- `getNodeToLoad3dMapSync`, and so `useLoad3dService().getLoad3d`, returns null until an async accessor such as `getLoad3dAsync` has lazy-imported `useLoad3d` and cached its node map.
- Popover exclusivity is kept in shared state, because `@pointerdown.stop` on the container blocks reka-ui's outside-click dismissal (and, on Safari, even its focus fallback).
