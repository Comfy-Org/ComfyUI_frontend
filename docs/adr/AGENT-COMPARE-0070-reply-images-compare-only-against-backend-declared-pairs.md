# ADR-AGENT-COMPARE-0070: Reply images compare only against backend-declared pairs

Date: 2026-12-04

## Status

Accepted

## Context

An upscale or edit shown alone at chat size looks like its input. The Agent
panel will show such a result as a before/after slider, with an inspect
lightbox that zooms both images together.

The hard part is naming the "before". The first design had the frontend walk
the executed graph back to one reachable image loader. Review rejected it: on
a text-to-image run that walk labels a ControlNet, mask, size-only or
style-reference image as "Before", and a reply image is not tied to a specific
output. Showing the wrong "before" is worse than showing none.

## Decision

**The agent backend declares `compare_pairs` on `wait_for_job` / `get_output`
tool calls, from an allowlisted table of transform paths. The frontend only
binds a reply image to a declared pair and renders it; it holds no node
semantics.**

- **Binding** (`utils/comparePairBinding.ts`): a reply image binds only when
  its URL is this app's own `/view` route with an explicit `type`, and exactly one distinct pair from
  the same assistant turn matches its filename + subfolder + type. The same
  pair repeated by two waits on one output counts once; two different pairs
  for one file bind nothing.
- **Local freshness**: Local inputs are mutable paths. On Local only, the
  Before's `/view` `Last-Modified` must be earlier than `job_started_at`
  truncated to whole seconds; a missing or unparseable header fails closed.
  Both views use an object URL for the bytes from that same response.
  Only a stale answer is cached: a fresh or failed one is asked again on the
  next mount. Cloud inputs are content-addressed and skip it.
- **Alignment**: `align: "exact"` draws Before stretched to the After's frame;
  `align: "cover"` (centre-cropping edits such as Kontext / Qwen) draws Before
  with centred `object-fit: cover`. The tile frame takes the After's aspect so
  both line up in a chat column or a grid cell.
- **Interaction**: the tile is drag-only (no hover-to-move) with
  `touch-action: pan-y`, a reka-ui slider thumb (←/→ 5%, Home/End), and a
  separate Inspect button. On touch only the thumb moves the divider, because
  reka jumps on pointerdown, before the browser can claim a scroll. The
  lightbox puts both images in one transformed container (wheel/pinch 1–8×,
  pan) with a screen-space divider. The shared position is a share of the image
  width; the lightbox converts it to and from viewport space and updates it
  after a zoom or pan under a moved divider.
- **Fail closed**: no pair, an ambiguous pair, a stale Local input, or a failed
  image load renders today's plain tile.

`ComparePair` derives from the generated ingest contract. The turn provides
its pairs through `AGENT_TURN_COMPARE_PAIRS`.

## Alternatives considered

- **Frontend graph walk** (one reachable loader): rejected; mislabels
  references and masks as "Before" (see Context).
- **Bind by `job_id`**: reply image URLs carry no job; turn scope plus an
  exact file match is what the frontend can verify.
- **Hash-checked Local freshness**: stronger, but needs the backend to record
  an input hash. Deferred until `Last-Modified` proves unavailable through the
  Desktop proxy.
- **Reuse `MediaLightbox` or the canvas Image Compare widget**: synced
  zoom-compare is a different component; changing shared queue/canvas UI was
  out of scope.

## Consequences

- Nothing renders until the backend emits pairs and the turn renderer provides
  them; either side alone is inert, so there is no flag.
- A wrong "before" report is handled by reverting the frontend renderer.
- New transform kinds need only a backend table row; the frontend is unchanged.

### Revisit if

- Users report misaligned `cover` compares.
- `Last-Modified` does not reach the Local/Desktop frontend.
- Design unifies compare UIs across canvas, queue and chat.
