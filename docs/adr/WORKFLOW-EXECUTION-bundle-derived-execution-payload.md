# ADR-WORKFLOW-EXECUTION-bundle-derived-execution-payload: Bundle a derived execution payload with the workflow

Date: 2026-08-23

## Status

Superseded (2026-12-23)

## Outcome

This proposal was never accepted or prototyped. Later review favored
eliminating nontrivial frontend-only derivation rather than standardizing or
persisting it. A successor ADR must define the executable workflow model and
the compatibility boundary for existing custom nodes.

The narrower idea of storing a concrete execution snapshot remains useful as a
transport or run record. It does not by itself define a canonical editable
workflow format.

## Context

ComfyUI has two related JSON representations:

- `ComfyWorkflowJSON` is the editor save format. It contains graph structure,
  subgraph definitions, widget values, positions, metadata, and canvas state.
- `ComfyApiWorkflow` is the flat execution payload sent to the server. It is
  keyed by node ID and contains resolved inputs, node types, and metadata.

The frontend currently derives both representations during queueing. The main
conversion happens in `graphToPrompt()` in `src/utils/executionUtil.ts`:

1. Virtual nodes can mutate the live graph through `applyToGraph()`.
2. `graph.serialize()` produces the editor workflow.
3. Subgraphs are flattened into executable node DTOs.
4. Widget values and input links are resolved into the API workflow.
5. Inputs that point to absent executable nodes are removed.

Other behavior is distributed across extension and queue-time hooks. Dynamic
prompts override `widget.serializeValue`; promoted widget controls run before
`graphToPrompt`; capture widgets can upload or materialize assets during
serialization; custom nodes can run arbitrary JavaScript and rewrite graph
topology. The resulting API workflow can therefore contain execution facts
that are not recoverable by reading the saved editor graph alone.

This is a portability problem for Agent, Hub, MCP, CLI, and other consumers
that need to execute or modify workflows without running the browser frontend.

### Confirmed proposal and provenance

The original ADR overstated Ben Cooley's proposal because it was reconstructed
from Christian Byrne's recollection of an API v2 discussion. The originating
Slack thread was later recovered. Ben clarified the proposal there:

- Save a copy of the resolved API workflow at the end of the normal workflow.
- Optionally store it as a compressed base64 block.
- Produce both sections in the same frontend serialization pass.
- Include a hash of the editor workflow if consumers need to detect edits that
  make the derived API workflow stale.

The goal was to keep resolved connectivity in one portable artifact and make
API execution simpler. Ben did not propose the portable transform IR,
cross-runtime replay contract, or centralized transform registration system
described by earlier revisions of this ADR. Those were extrapolations made
while trying to generalize the idea.

## Proposal considered

Persist an editor workflow and its derived API workflow together in one
artifact:

```text
workflow artifact
├── editor workflow
└── derived execution payload
```

Both sections are written by one frontend save operation. The execution payload
is treated as a snapshot derived from the editor workflow, not as a second
editable source of truth. A workflow digest can identify whether the two
sections still correspond.

The existing `ComfyApiWorkflow` shape remains unchanged. Compression and the
exact envelope are transport choices rather than architectural requirements.

## Why this was not adopted

### It solves execution portability, not portable editing

A consumer can execute the bundled API workflow without reproducing frontend
behavior. A consumer that changes the editor workflow outside the frontend
cannot regenerate the execution payload unless it also implements the same
conversion behavior. A digest detects disagreement but cannot repair it.

This distinction matters because Agent, Hub, MCP, and other systems modify
workflows, not only execute immutable files.

### The derivation is not replayable across runtimes

The conversion is not a pure schema transform. Custom nodes can execute
Turing-complete JavaScript, inspect frontend state, mutate topology, resolve
virtual links, and perform effects such as asset uploads. Reproducing that
behavior identically in TypeScript, Python, and Go is not a sustainable
contract. A single Go service may also need to serve multiple Python backend
versions, so even synchronized implementations would not imply one stable
meaning.

### A serialized transform IR moves the compatibility problem

One alternative was to encode graph operations in a portable, sandboxed
language or transform manifest. That could make a bounded set of pure
operations replayable, but it would introduce another executable format and
would still need an explicit boundary around arbitrary custom-node behavior.
No prototype established that the useful operation set is sufficiently small,
safe, or stable.

### The preferred target removes the frontend transform

The December 2026 review preferred one authoritative executable
representation. In that model, the workflow artifact is directly executable,
or execution is obtained through a trivial extraction such as reading one
field. Editor-only relationships can be stored as an overlay, but they do not
require each execution consumer to reproduce browser-side graph rewriting.

That target still needs a separate ADR. In particular, it must define:

- whether the executable graph or the editor graph is authoritative;
- how editor-only and virtual-node relationships reconcile with it;
- how runtime bindings and authored defaults differ from run snapshots;
- how queue-time effects such as capture-widget asset materialization work;
- what compatibility promise applies to custom nodes that rewrite topology;
- how orchestration reasons about a graph without executing custom-node code.

## Alternatives considered

### Standardized replayable derivation

Centralize all graph-to-payload transforms, version them, and encode enough
metadata to replay them outside the frontend. This was the main direction in
earlier revisions of this ADR, but it was not Ben's confirmed proposal. It was
not selected because arbitrary custom-node JavaScript makes the replayability
claim false unless the contract excludes the most difficult ecosystem cases.

### Backend-owned transformation

Send the editor workflow to the backend and move graph rewriting into Python,
preferably through node schemas. This gives the transformation one
authoritative implementation, but existing custom nodes would need to migrate
away from frontend-only behavior. It also does not automatically let an
orchestrator inspect the final DAG without running the transformation.

### Portable transform language

Compile supported operations to a small sandboxable language that can run in
TypeScript, Python, and Go. This reduces implementation drift for those
operations, but adds a language runtime and a security boundary. It does not
cover arbitrary frontend state or effects and was considered too risky without
a prototype.

### Immutable run snapshot

Store the authored workflow separately from a concrete execution snapshot.
Editing defaults or graph meaning creates a workflow version; supplying prompt
text, a seed, an uploaded image, or other values for one execution creates a
run snapshot. This avoids pretending that a stale execution payload is the
current editable workflow, but requires a separate product and storage
contract for versions, defaults, runtime bindings, and history.

## Consequences

- This ADR preserves the narrow proposal and the reasons it was attractive
  without attributing a broader transform architecture to Ben.
- A bundled API workflow may still be used as a cache, export convenience, or
  immutable run snapshot when its authority and freshness are explicit.
- A workflow digest can detect a stale pairing, but consumers must not treat it
  as a regeneration mechanism.
- New architecture work should not standardize frontend-only graph rewriting
  as a cross-runtime execution contract.
- Existing `graphToPrompt`, `serializeValue`, virtual-node, and custom-node
  behavior remains migration work for the successor executable-workflow
  design.
