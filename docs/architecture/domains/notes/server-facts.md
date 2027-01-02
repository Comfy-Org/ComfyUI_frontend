# Server facts marker notes

Constraints that code in the `server-facts` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Fact typing

- `FactValue` widens a `true` literal to `boolean`, because a literal `true` types as always truthy and `fact || local` would collapse to `fact` and pass the gate.

## Enforcement tooling

- The server-fact agent hooks (`scripts/hooks/server-fact-hook.ts`, `server-fact-approve-guard.ts`) fail open: `runHook` allows on any internal failure, including network and git errors from `decideApproval`, because a broken guard must never block the tool; the lint gate stays authoritative.
- Each hook skip is appended to a log in the git common directory, shared by worktrees and never committed, so a broken hook is not a silent bypass; when the lookup or append fails, `recordSkip` writes nothing and the warning says the log is unavailable.
- The write guard's `proposedContent` returns undefined when the tool would refuse the edit (an empty or missing `old_string`, an ambiguous one without `replace_all`, or an unknown tool), so there is no proposed file to check.
- The changed-lines gate (`server-fact-gate-core.ts`, `touches`) counts a deletion on either boundary of a finding as touching it, because unwrapping a `pendingServerFact` call deletes lines at the edges of the wrapped expression.
- `scripts/pendingServerFacts.ts` fetches tickets with a filter query, because `issue(id:)` is non-nullable and one unknown ticket would null the whole aliased response.
- Online pending-ticket runs exchange a token even with no call sites, so broken credentials surface immediately; a 2xx body that fails validation is reported by schema issues only, because it may contain the access token.
- The error-text rule in `tools/oxlint-plugins/serverFacts.ts` reports `message` matching only in `src/platform/workflowErrors/errorCatalog/`, where the receiver is a server error; elsewhere `message` is usually a browser or library error.
