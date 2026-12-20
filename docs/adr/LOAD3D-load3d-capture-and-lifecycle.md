# ADR-LOAD3D-load3d-capture-and-lifecycle: Load3D Capture and Lifecycle

Date: 2026-12-05

## Status

Accepted

## Context

The Load3D extension captures scenes for queueing and renders thumbnails offscreen. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

- `onSceneInvalidated` lets callers drop frontend capture caches when `model_file`, `width` or `height` change, local or remote.
- Popover exclusivity is managed in shared state because `@pointerdown.stop` on the container blocks reka-ui outside dismissal (on Safari even the focus fallback).
- `generateModelThumbnail` serialises renders, gives up on deadline or abort, and keeps the renderer lease until parse work settles or a grace period expires.
- Capture waits for `whenLoadIdle` so it captures the scene the queue will run. Executed results always reapply even for the same path. Matrices apply only if the load generation is unchanged. The advanced preview (`createPreview3DAdvancedExtension`) installs `onExecuted` outside `waitForLoad3d` so results that arrive before the viewer mounts are not dropped; the `Preview3D` path installs it inside `waitForLoad3d` and has no such guarantee.
- Snapshots write the camera through `toRaw(node.properties)`; writing through the proxy re-dirties the scene and the capture loop never settles.
- `load3dService` lazy-imports so THREE.js stays out of the main bundle.

## Consequences

Captures match what is queued and the main bundle stays small.
