# Missing media detection notes

Constraints that code in the `missing-media` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Labels

- Missing media labels use the leaf node's type, the same as missing models, because a subgraph node's own type is a UUID.

## Scanning

- `scanNodeMediaCandidates`'s `includeTemp` admits `temp/` values; only the deleted-asset path (`markDeletedAssetsAsMissingMedia`) passes it, for known deletions, and ordinary scans and verification leave it off.
- After node removals, `dropOutOfScopeMissingMedia` is coalesced into one microtask per burst, because each pass checks every candidate's scope against the graph.

## Promoted widgets

- Missing-media entries for a promoted media widget are keyed by the subgraph host's execution id and the host-side widget name, with the interior execution ids in `promotedSources`, while the backend validation error stays keyed by the interior execution id; absorbing and retiring that error maps between the two.
- `createPromotionErrorReconciler` keeps the missing-media error on the side that owns the value as a widget is promoted or demoted: a demote first removes the host-keyed candidate, and after either event it waits a microtask, then drops candidates whose widget no longer owns the value and rescans the host and its interior nodes.
