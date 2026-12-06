# Node badges notes

Constraints that code in the `node-badges` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Asynchronous price labels

- The backend declares API node price badges (`price_badge`) as JSONata expressions the frontend evaluates. JSONata 2.x `evaluate` is async while badges are read synchronously during canvas draws and Vue node renders, so `useNodePricing` exposes a synchronous getter that returns the cached or last known label and evaluates asynchronously into a per-node signature cache. Awaiting evaluation would block node rendering, and pinning JSONata 1.x for synchronous evaluation would tie the frontend to an old evaluator for one feature.
- Price results are signalled reactively through a shared `pricingTick` read inside `getNodeDisplayPrice`, bumped after every evaluation; Vue nodes mode also bumps a per-node revision ref, but the shared tick still invalidates every computed that calls the getter. Consumers must read through the getter, because reading the cache directly misses updates.
- A failed price evaluation caches an empty label for its signature so it is not retried on every read.
- A price label can be stale between a widget change and its evaluation landing.
- Each name in a price badge's `depends_on.input_groups` reaches the JSONata expression as `g.<groupName>`, the count of connected inputs in that autogrow group (`reference_videos` counts `reference_videos.character1` and its siblings).

## Cost estimates

- `ApiNodeCostEstimate` covers API-node per-run cost only, in USD and unrounded credits, excluding cloud GPU/execution cost; while `isLowerBound` holds it is presented only as a floor ("from X").
