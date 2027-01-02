# ADR-ERROR-CATALOG-catalog-matching-and-error-lifecycle: Run Error Catalog Matching and Error Lifecycle

Date: 2026-12-05

## Status

Accepted

## Context

Run errors from validation, execution and prompt submission are resolved into catalog entries for display, and several server errors share generic types. Execution errors and missing model and media candidates are recorded, scoped, surfaced and cleared by `executionErrorStore`, `useErrorClearingHooks` and `useNodeErrorFlagSync`. These records were moved out of code comments when the repository adopted a no-comments policy. See ADR-ERROR-CATALOG-one-catalog-id-for-every-run-error-surface for the catalog id contract.

## Decision

### Catalog resolution and matching rules

#### Account preconditions (`accountPreconditionRouting`)

Sign-in, subscription and credit refusals are gating states. They open their
own modal and are excluded from the error panel and the error count.

#### Raw fields are kept (`catalogI18n`)

Resolvers keep the raw API message and details as fallbacks when no catalog
key exists. The i18n helpers stay internal to the catalog folder so UI code
consumes only resolved display fields.

#### Catalog ids (`catalogIds`)

Front-end catalog ids exist only for errors that normalise several sources or
do not map one-to-one to an API error type. Simple validation mappings stay in
the validation resolver.

#### Runtime matching (`runtimeErrorMatcher`)

Runtime errors share generic exception labels, so targeted matches use narrow,
stable messages, matched exactly or by prefix where possible. Some signatures,
such as GPU out-of-memory and content rejection, use `message.includes` and can
match text in the middle of a message. Rules are ordered: the
first match wins, so narrow user-actionable signatures come before broad
fallbacks. Messages that embed a validation response body are left to the more
specific parser.

#### Validation overrides (`validationErrorResolver`)

Image-not-loaded shares the `custom_validation_failed` type, so it is matched
by a dedicated rule that also keeps it on default copy keys instead of the raw
details variant.

### Run and missing-resource error lifecycle

- Error-clearing hooks are installed per node, decoupled from the Vue render lifecycle, so auto-clearing works in legacy canvas mode.
- Cloud scans return `isMissing: undefined` for asset-supported widgets until async verification resolves (OSS only for generated output media); realtime add and un-bypass paths must verify pending candidates rather than drop them. Late results are accepted only if the node still exists in the current root graph and is active.
- Subgraph container errors are removed by prefix `${execId}:`; the trailing colon prevents `70` matching `705`. Removal derives the full execution id from the graph the hook is installed on. `node:before-removed` is used because it covers `graph.clear()`.
- `reconcileNodeErrorFlags` sets each flag once to avoid true→false→true transitions. Legacy nodes suppress missing-resource flags when the Errors tab is hidden because they lack per-widget highlighting; missing-node placeholders stay flagged regardless.
- Run errors belong to the workflow that produced them, keyed by path and root graph id, and follow it back into view. `setActiveGraph(null)` detaches; the overlay is dismissed on every move. Missing-resource state describes the loaded graph, not the run, so `clearRunErrors` leaves it.
- In candidate maps `undefined` means no verdict yet; `null` or `[]` is a verified empty result. Absorbed validation errors retire by content when their candidate leaves, and missing-node retirement also reruns after a load settles.
- Recorded bounds win only for interior lifted targets; the base target uses the caller's live widget bounds.

## Consequences

- New runtime matches must be added in priority order and stay narrow.
- UI code never formats raw catalog keys itself.
- Errors stay attached to the right workflow and node through background runs, subgraphs and async verification. New scan paths must honour the pending/verified distinction and the staleness check.
