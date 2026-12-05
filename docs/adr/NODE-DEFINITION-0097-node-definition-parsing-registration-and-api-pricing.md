# ADR-NODE-DEFINITION-0097: Node definition parsing, registration and API pricing

Date: 2026-12-05

## Status

Accepted

## Context

`@comfyorg/object-info-parser` validates `/object_info` and migrates V1 node
definitions to V2. Backend serialisation and custom nodes produce shapes the
core schema would not choose. `ComfyNodeDefImpl`, `litegraphService` and
`nodeDefStore` then register the definitions with LiteGraph under constraints
from extensions and Vue. API node price badges are declared by the backend
(`price_badge`) as JSONata expressions the frontend evaluates. These decisions
were recovered from code comments in the comment purge.

## Decision

### `/object_info` parsing tolerance

- Input spec tuples may omit options because the backend serialises
  `("IMAGE",)` as `["IMAGE"]` (`zInputSpecTuple`).
- Numeric inputs accept a list default because many node authors pass lists
  through INT/FLOAT inputs.
- `input.hidden` is accepted as an arbitrary record: the frontend does not use
  it, but custom nodes pass values through it.
- The autogrow template `min` (`zAutogrowOptions`, `template.min`) is optional
  although the backend declares it mandatory with a minimum of 1.
- V2 CHART inputs carry `chartType`, because `type` is the discriminator key
  (`transformInputSpecV1ToV2`).
- A bare `[COMFY_DYNAMICCOMBO_V3, undefined]` tuple migrates to an empty
  options list; synthetic subgraph-blueprint node definitions produce it.
- `zDynamicComboSpecV2` leaves `options` unvalidated so one malformed option
  does not discard its siblings; consumers validate each with
  `zDynamicComboOption`.
- `DYNAMIC_CONTROL_TYPES` enumerates container and constraint input types
  once, and registries keyed by `DynamicControlType` make a missing entry a
  type error.

### Node definition fields

- `category` is writable because the bookmark system assigns nodes to custom
  folders.
- `display_name` and `description` resolve against the active locale on read
  (see ADR-PLATFORM-FRONTEND-0100). The raw fields use TypeScript `private`,
  not `#private`, because `#private` reads throw through Vue's store proxy.
  Bookmark re-categorisation must clone with prototype-preserving `clone`, or
  the accessors vanish.
- Optional inputs with `defaultInput` migrate to `forceInput`, which
  distinguishes the null state (for example `seed_override`).

### Registration with LiteGraph

- `comfyClass` is set before `beforeRegisterNodeDef` because extensions expect
  it; `category` and `title` are assigned after `LiteGraph.registerNodeType`,
  which overwrites them.
- Late registration (installing an extension mid-session) must not touch
  existing entities. Unknown types load as bare `LGraphNode` carrying the
  original serialisation so saving never drops them.
- `skip_list` on registered `dev_only` types follows the DevMode setting so
  LiteGraph's context menu hides dev-only nodes. Subgraph types registered by
  `litegraphService` always set `skip_list`, independent of DevMode.

### API node pricing evaluation

- JSONata 2.x `evaluate` is async, so `useNodePricing` exposes a synchronous
  getter returning the cached or last-known label, evaluates asynchronously
  into a per-node signature cache, and bumps a reactive tick (`pricingTick`,
  read inside `getNodeDisplayPrice`) when a result lands. In Vue nodes mode a
  per-node revision ref is bumped instead so only that node re-renders.
- A failed evaluation caches an empty label for its signature so it is not
  retried repeatedly.
- `scanPartnerNodesInGraph` is synchronous and unthrottled because it gates
  queue decisions. The reactive list is throttled leading and trailing so the
  gate reacts immediately while drags rescan at most twice per burst.

## Consequences

- Tightening any parser schema can reject node packs that load today; check
  the custom-node ecosystem first.
- Registration order and the private-field style are load-bearing for
  extensions and reactivity.
- Price labels never block rendering; consumers must read through the getter
  to subscribe to updates.
