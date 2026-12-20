# GLSL preview notes

Constraints that code in the `glsl-preview` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Activation and backend parity

- `useGLSLPreview` has two tiers. Every node gets the outer tier: cheap computed refs that detect whether the node is a `GLSLShader` or a subgraph containing one, and a single watcher on `isGLSLRelated`. Only a GLSL-related node creates the inner tier in its own `effectScope`, with the store reads, watchers, debounce and WebGL renderer. A non-GLSL node must never cost more than the outer tier.
- `detectPassCount` parses `#pragma passes N` the same way as `_detect_pass_count()` in the backend's `nodes_glsl.py`. Changes to the backend's pass handling must be mirrored here.
- For pass > 0, the previous pass's output is bound to texture unit 0 in place of `u_image0`, as the backend does, so shaders read the previous pass through the same sampler.
- `useGLSLUniforms` reads uniform values from `hostWidgetId` when present. Under ADR-SUBGRAPH-PROMOTION-represent-promoted-widgets-as-linked-inputs, a promoted widget's live value is stored at the host widget key, while the uniform source is found on the interior node (#13875).
