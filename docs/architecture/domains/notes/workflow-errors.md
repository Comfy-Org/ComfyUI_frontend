# Workflow error panel notes

Constraints that code in the `workflow-errors` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Errors tab

- The errors tab keeps the severity chips mounted in its empty state, because they are the control that releases the filter.
- The context strip is a status line and is never filtered by search. While a selection is emphasised, it shows the selected node count and their error count (`selectedNodeCount`, `selectionErrorCount`); otherwise it shows numbers for the whole workflow.
- Summary messages have a count-only `none` key, so errors that belong to no node never read as "0 nodes".
- The emphasis transition class is always present, so emphasis animates both on and off.
- In `MissingMediaCard`, the emphasis sits on an inner element. The list item is a `TransitionGroup` child, and the emphasis transition property would override the list transitions.

## Selection emphasis

- Selection never hides an error group (only search and the severity filter do): selecting nodes expands the groups holding those nodes' errors, collapses the others and highlights the matching rows, and ending the selection expands every group again, because selection as a filter would hide errors that still block the run.
- Apart from search, which drops execution groups with no matching card, the severity filter is the only filter in the errors tab, and it never selects a severity on its own. It releases when a hidden severity gains a member, when the active severity has no members left, or when a changed selection emphasises groups of the hidden severity.
- Severity totals are counted across the whole workflow, not within the search, because search-scoped totals would let a query that empties one severity silently disengage the filter.
- Groups scoped to a selection report `blockedLastRun` as `false`, because absorption is a fact about the whole graph and cannot be computed for one selection.

## Lifted validation errors

- `executionErrorStore` caches each recorded validation error's lifted boundary surfaces (host execution id and error) in a WeakMap keyed by the raw error, captured while the root graph is available, so clearing and retiring a lifted error still match its host after the interior or host node has been deleted.
