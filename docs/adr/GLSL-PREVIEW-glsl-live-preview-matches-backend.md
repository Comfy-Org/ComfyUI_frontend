# ADR-GLSL-PREVIEW-glsl-live-preview-matches-backend: GLSL live preview matches the backend and stays lazy

Date: 2026-12-05

## Status

Accepted

## Context

The GLSL live preview renders shaders in the browser and must agree with the backend's GLSL node. Its cost model and backend parity rules were in code comments. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### Two tiers (`useGLSLPreview`)

Every node gets the outer tier: cheap computed refs that detect whether the node is a `GLSLShader` or a subgraph containing one, and one watcher on `isGLSLRelated`. Only then is the inner tier created in its own `effectScope`, holding the store reads, watchers, debounce, and WebGL renderer. Non-GLSL nodes pay only for that one outer watcher, never for the inner watchers or the renderer.

### Backend parity

- `detectPassCount` parses `#pragma passes N` the same way as `_detect_pass_count()` in `nodes_glsl.py`.
- For pass > 0, the previous pass output is bound to texture unit 0, replacing `u_image0`, as the backend does, so shaders read the previous pass through the same sampler.

### Promoted uniforms (`useGLSLUniforms`)

Under ADR-SUBGRAPH-PROMOTION-represent-promoted-widgets-as-linked-inputs, a promoted widget's live value is stored at the host widget key while the uniform source is found on the interior node. Uniform values are read from `hostWidgetId` when present (#13875).

## Consequences

Changes to the backend GLSL node's pass handling must be mirrored here. Per-node cost for non-GLSL nodes must stay limited to the outer tier.
