# ADR-ERRORS-PANEL-selection-emphasis-and-severity-filter: Selection Emphasis and Severity Filter

Date: 2026-12-05

## Status

Accepted

## Context

The errors tab shows every error group, reacts to the canvas selection and
offers a severity filter and search. These records were moved out of code
comments when the repository adopted a no-comments policy.

## Decision

### Selection is emphasis, not a filter

The tab always shows all groups. A selection expands the groups that contain
the selected nodes' errors, collapses the rest and highlights matching rows;
when the emphasis ends, all groups re-expand. Selection-scoped groups report
`blockedLastRun` as `false`, because absorption is a graph-wide fact that
cannot be computed per selection. The emphasis signature dedupes the
Set-valued computed so watchers fire only on membership changes.

### Severity filter

Severity totals are workflow-wide, not search-scoped, so a search that empties
one severity does not disable an engaged filter. The filter only releases
itself when a hidden severity gains a member, when the active severity has no
members left, or when a changed selection emphasises groups of the hidden
severity; it never auto-selects, and an unchanged selection does not release
it. The empty-state block keeps the chips
mounted so they remain the release control. The context strip is a status
line, never search-filtered: under selection emphasis it shows the selected
node count and their error count (`selectedNodeCount`,
`selectionErrorCount`), and otherwise workflow-wide numbers.

### Copy and styling

Summary messages have a count-only `none` key so node-less errors never read
as "0 nodes". The transition class is always present so emphasis animates
both ways. In `MissingMediaCard`, emphasis sits on an inner element because
the list item is a `TransitionGroup` child and the emphasis transition
property would override the list transitions.

## Consequences

- Selecting nodes never hides errors.
- Filter state survives searching.
