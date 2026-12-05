# 3D viewport notes

Constraints that code in the `viewport-3d` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Rendering

- `SceneManager` adds a `SparkRenderer` to the scene, because Spark 2.x renders no splats without one. Spark's `onDirty` fires twice on the first paint and is exposed only as a passive promise. Wiring it to `forceRender` caused a render/dirty cascade that made splats balloon during camera interaction. Spark upgrades must re-check this behaviour.
- `constants.ts` and `interfaces.ts` import only three.js types, so the main bundle can use them without loading three.js.
- World space is right-handed and Y-up.
