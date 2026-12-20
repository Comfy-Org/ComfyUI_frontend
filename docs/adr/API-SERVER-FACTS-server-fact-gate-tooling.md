# ADR-API-SERVER-FACTS-server-fact-gate-tooling: Server-Fact Gate Tooling

Date: 2026-12-05

## Status

Accepted

## Context

ADR-API-SERVER-FACTS-server-facts-are-rendered-not-derived is enforced by an oxlint rule, a changed-lines gate, agent hooks and a pending-ticket checker. Their failure behaviour is a deliberate choice. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

- **Hooks fail open, loudly (`scripts/hooks/server-fact-hook.ts`, `server-fact-approve-guard.ts`).** A broken guard must never block the tool, so `runHook` allows on any internal failure, including network and git errors from `decideApproval`. Each skip is appended to a log in the git common directory, shared by worktrees and never committed, so a broken hook cannot become a silent bypass. When the git directory lookup or the append fails, `recordSkip` writes no entry and the warning says the skip log is unavailable, so the log can miss skips.
- **Changed-lines gate (`server-fact-gate-core.ts`, `touches`).** Unwrapping a `pendingServerFact` call deletes lines at the edges of the wrapped expression, so a deletion on either boundary of a finding counts as touching it.
- **Pending tickets (`scripts/pendingServerFacts.ts`).** Tickets are fetched with a filter query, because `issue(id:)` is non-nullable and one unknown ticket would null the whole aliased response. Online runs exchange a token even with no call sites, so broken credentials surface immediately. A 2xx body that fails validation is reported by schema issues only, because it may contain the access token.
- **Error-text rule (`tools/oxlint-plugins/serverFacts.ts`).** Matching on `message` text is reported only in `src/platform/workflowErrors/errorCatalog/`, where the receiver is a server error; elsewhere `message` is usually a browser or library error.

## Consequences

- A broken hook lets changes through until someone reads the skip log.
