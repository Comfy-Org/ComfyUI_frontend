# ADR-API-TYPES-comfyui-api-types-generation-layout: comfyui-api-types generation layout and pin check

Date: 2026-12-05

## Status

Accepted

## Context

`@comfyorg/comfyui-api-types` generates types from a vendored core `openapi.yaml` (ADR-API-TYPES-core-request-types-are-generated-from-a-pinned-spec). These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### Output directory (`openapi-ts.config.ts`)

Generated output goes to `packages/comfyui-api-types/src/generated/` because the generator's `clean` option wipes the directory it writes to; `packages/comfyui-api-types/src/index.ts` is hand-written and must survive regeneration.

### Pin check (`packages/comfyui-api-types/scripts/check-pin.mjs`)

The spec hash is computed in Node rather than with `sha256sum`, which is coreutils and absent on macOS; the pre-push hook would otherwise fail there for a reason unrelated to drift.

## Consequences

Never point the generator at `src/` directly, and keep the pin check free of platform-specific shell tools.
