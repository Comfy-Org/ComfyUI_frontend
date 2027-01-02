# ADR-AUTH-WORKSPACE-url-action-loader-ordering: URL Action Loader Ordering

Date: 2026-12-05

## Status

Accepted

## Context

Deep-link query params are consumed by loaders run on mount, some of which reload the page. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

- A step returning `true` means a reload is in flight; the loop stops because `location.reload()` does not halt the script and later URL cleanup would land on the live page. One loader's failure never blocks the rest.
- The deployment link is read before the workspace link and owns `?workspace` too; it keeps both params across its own switch reload so the next boot can pick. Nothing, including the sweep, may strip them first.
- Pending checkout recovery runs from `onMounted` after overlays settle, is not awaited (it can take hours), and is skipped when a switch reload is in flight because the active workspace context is already stale.

## Consequences

Deep links compose correctly with workspace switching; new loaders must report reloads and never strip another loader's params.
