# ADR-SUBGRAPH-NAVIGATION-navigation-and-viewport-state: Navigation and Viewport State

Date: 2026-12-05

## Status

Accepted

## Context

`subgraphNavigationStore` and `subgraphStore` coordinate subgraph navigation, the URL hash and blueprint workflows. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

- The workflow-switch flag resets via `setTimeout`, not rAF, so it resets in background tabs. The outgoing viewport is captured in a sync-flush watcher.
- A depth counter keeps overlapping async navigations from releasing suppression early and blocks re-entrant `navigateToHash` during `router.replace`. A failed workflow-load intent is cleared and the live graph republished.
- Navigating to a locator in another workflow opens it and re-reads `app.rootGraph`, which has been swapped.
- Blueprint workflows never unload, because they must remain loaded to be added to a graph.

## Consequences

Hash and viewport stay consistent across workflow switches and failures.
