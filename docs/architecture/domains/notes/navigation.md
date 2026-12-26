# Router navigation policy notes

Constraints that code in the `navigation` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Preserved queries

- Every namespace a URL loader hydrates must be listed in `PRESERVED_QUERY_DEFINITIONS` for the router to capture it automatically. A namespace only in `PRESERVED_QUERY_NAMESPACES` is captured only if its own code calls `capturePreservedQuery` (as `SHARE_AUTH` and `PAYMENT_WORKSPACE` do); otherwise the deep link is lost.
- Keys marked `stripAfterCapture` are removed from the URL before navigation completes, so later guards and views read them from the stash. Because the stash is then the only carrier, captures for that namespace merge into it and an empty value clears a key; other namespaces replace on capture.
- With `rejectRepeated` and `markEmpty`, a repeated or bare (`?key`) value is captured as an ambiguous marker (values joined with `,`, or a lone `,`) instead of picking one. A consumer must reject any value containing `,` so the marker reads back as invalid rather than as one of several values or as absent; a real name can contain a comma, so `useFolderWorkflowsUrlLoader` rejects it explicitly, which leaves a folder named `a,b` unreachable through that link.

## URL action loaders

- A `UrlActionStep.run` that resolves `true` means a reload is in flight (a workspace switch or a deployment pick), so `runUrlActionSteps` runs no further steps.

## Subgraph navigation hash and viewports

- `suppressRootGraphHash` swallows the one hash write caused by moving the canvas onto a newly loaded root graph; the workflow load that follows publishes the real hash, so the intermediate root hash never reaches the router.
- `subgraphNavigationStore` returns `viewportCache` only for test assertions; production code reads and writes viewports through `saveViewport` and `restoreViewport`.
