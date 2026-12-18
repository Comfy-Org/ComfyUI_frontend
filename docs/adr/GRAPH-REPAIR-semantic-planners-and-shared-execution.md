# ADR-GRAPH-REPAIR-semantic-planners-and-shared-execution: Separate repair semantics from graph mutation

Date: 2026-12-17

## Status

Accepted

## Context

Splitting a node and folding an expression require different proofs of semantic
equivalence. A fold must account for repeated evaluation, external readers,
literal escaping, and cycles. A split must preserve selected state across
different target schemas. Combining those proofs into a universal graph matcher
would make simple rules depend on policy they do not need.

Separate mutation implementations create a different risk: repairs can disagree
about which connections may disappear or how extensions observe a change.

## Decision

Keep semantic matching in specialized planners and share graph mutation. Static
split templates describe copies and routing; expression templates describe
evaluation. Both resolve to a replacement region with explicit boundary-port
substitutions before execution.

Require explicit disposition of external connections. Repeated expression
sources may share a replacement input, but the planner must explicitly consume
redundant incoming connections. Distinct sources cannot silently compete for one
input. Resolve existing ports by object identity so slot-index changes do not
redirect the wrong connection.

Reuse the existing ownership-transfer lifecycle for same-ID replacements.
Separate preparation from commit so planners can finish target state and the
executor can validate port substitutions before transferring ownership. Keep
the initial integration limited to independent single-node replacements;
mixed fresh-node and same-ID regions require a recovery design before they
can share a commit boundary.

Keep plans short-lived and retain live graph identities. Serializing and
reloading a whole workflow would reconstruct unrelated nodes and change the
extension lifecycle. A future durable repair protocol needs its own ownership
and replay contract.

## Alternatives considered

- A universal pattern language: rejected because structural similarity cannot
  establish equivalent evaluation or safe treatment of shared readers.
- Per-rule mutation callbacks: rejected because every rule would need its own
  connection preservation and failure handling.
- Serialized workflow replacement: rejected because unrelated live objects and
  extension state must survive a repair.

## Consequences

Rule authors can express mechanical splits as data while retaining specialized
compatibility checks. Default split placement follows the replacement row;
precise reproduction of each rule's former offsets is not a requirement.

The executor preserves retained link identity and validates endpoint updates as
a batch. Extension callbacks can still mutate arbitrary external state. This
separation does not promise transaction isolation or rollback of those effects.
