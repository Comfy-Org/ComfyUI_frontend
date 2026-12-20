# ADR-NODE-DEFINITIONS-node-definition-registration-rules: Node Definition Registration Rules

Date: 2026-12-05

## Status

Accepted

## Context

`ComfyNodeDefImpl`, `litegraphService` and `nodeDefStore` register backend definitions with LiteGraph under constraints from extensions and Vue. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

- `category` is writable because the bookmark system assigns nodes to custom folders.
- `display_name` and `description` keep raw `/object_info` text and resolve against the active locale on read, so a locale switch retitles every def without a refetch. The raw fields use TypeScript `private`, not `#private`, because `#private` reads throw through Vue's store proxy. Bookmark re-categorisation must clone with prototype-preserving `clone`, or the accessors vanish.
- Optional inputs with `defaultInput` migrate to `forceInput` (it distinguishes the null state, e.g. `seed_override`).
- `comfyClass` is set before `beforeRegisterNodeDef` because extensions expect it; `category` and `title` are assigned after `LiteGraph.registerNodeType`, which overwrites them.
- Late registration (installing an extension mid-session) must not touch existing entities; unknown types load as bare `LGraphNode` carrying the original serialisation so saving never drops them.
- `skip_list` on registered `dev_only` types follows the DevMode setting so LiteGraph's context menu hides dev-only nodes. Subgraph types registered by `litegraphService` always set `skip_list`, independent of DevMode.

## Consequences

Registration order and the private-field style are load-bearing for extensions and reactivity.
