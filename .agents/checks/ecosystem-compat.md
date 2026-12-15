---
name: ecosystem-compat
description: Checks whether changes break exported symbols that downstream consumers may depend on, or call backend endpoints that have no contract
severity-default: high
tools: [Grep, Read, glob, mcp__comfy_codesearch__search_code]
---

Check whether this PR introduces breaking changes to exported symbols that downstream consumers may depend on.

## What to Check

- Renamed or removed exported functions/classes/types
- Changed function signatures (parameters added/removed/reordered)
- Changed return types
- Removed or renamed CSS classes used for selectors
- Changed event names or event payload shapes
- Changed global registrations or extension hooks
- Modified integration points with external systems
- Narrowed parameter types or changed defaults on optional parameters

## Public Surface

Custom node extensions consume these, so treat a rename, removal, or signature change as breaking:

- **Window globals** assigned in `src/composables/useGlobalLitegraph.ts` (`window.LiteGraph`, `window.LGraphNode`, `window.LGraphCanvas`, and the other LiteGraph classes), plus `window.app` and `window.graph`.
- **`window.comfyAPI`**: `build/plugins/comfyAPIPlugin.ts` exposes each named `const`, `let`, `var`, `function`, `class`, or `async function` export in `.ts` files under `src/scripts/` and `src/extensions/core/` as `window.comfyAPI.<module>.<name>`, keyed by file basename, and emits a shim at the same relative path (`scripts/<name>.js`, `extensions/core/<name>.js`) that custom nodes import; moving or renaming such a file breaks that import even when the `window.comfyAPI` key survives.
- **Extension hooks**: `app.registerExtension`, the `ComfyExtension` lifecycle, and `ComfyApp` / `ComfyApi` members.
- **Entity callbacks and fields** listed under "Extension ecosystem impact" in the root `AGENTS.md`.

Do not flag additive exports, optional members, or internal changes. A required member added to a public interface that extensions implement, such as `ComfyExtension`, is breaking. Check whether the diff already keeps a re-export or compatibility shim before flagging.

## Backend Endpoints

The frontend consumes backend contracts too. Flag a new backend route, or a changed method, path, request body or response field, that the diff calls (`api.fetchApi`, `api.apiURL`, or the ingest client) when the route is in neither contract:

- **Core**: `packages/comfyui-api-types/openapi.yaml`, vendored from `Comfy-Org/ComfyUI`.
- **Cloud**: `@comfyorg/ingest-types`, generated from Cloud's ingest spec.

Do not flag the change when the PR description links the Core or Cloud pull request that adds the route to its spec, or when shared behavior stays off until both backends serve it. Otherwise report it as high: an endpoint shipped by the frontend first tends to land as a temporary route and get rebuilt once the backend contract exists. Cloud's spec owners and gates are described in `Comfy-Org/cloud` `docs/systems/05-public-api.md`.

## Method

1. Read the diff and identify any changes to exported symbols.
2. For each potentially breaking change, try to determine if downstream consumers exist:
   - If `mcp__comfy_codesearch__search_code` is available, search for usages of the changed symbol across downstream repositories.
   - Otherwise, use `Grep` to search for usages within the current repository and note that external usage could not be verified.
3. If consumers are found using the changed API, report it as a finding.

## Severity Guidelines

| Ecosystem Usage | Severity | Guidance                                                     |
| --------------- | -------- | ------------------------------------------------------------ |
| 5+ consumers    | critical | Must address before merge                                    |
| 2-4 consumers   | high     | Should address or document                                   |
| 1 consumer      | medium   | Note in PR, author decides                                   |
| 0 consumers     | low      | Note potential risk only                                     |
| Unknown usage   | medium   | Require explicit note that external usage was not verifiable |

## Suggestion Template

When a breaking change is found, suggest:

- Keeping the old export alongside the new one
- Adding a deprecation wrapper
- Explicitly noting this as a breaking change in the PR description so consumers can update

## ComfyUI Code Search MCP

This check works best with the ComfyUI code search MCP tool, which searches across all custom node repositories for usage of changed symbols.

If the `mcp__comfy_codesearch__search_code` tool is not available, install it:

```
amp mcp add comfy-codesearch https://comfy-codesearch.vercel.app/api/mcp
# OR for Claude Code:
claude mcp add -t http comfy-codesearch https://comfy-codesearch.vercel.app/api/mcp
```

Without this MCP, the check will fall back to searching within the current repository only, and cannot verify external ecosystem usage.
