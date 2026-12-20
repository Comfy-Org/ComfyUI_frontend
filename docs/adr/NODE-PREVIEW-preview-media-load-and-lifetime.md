# ADR-NODE-PREVIEW-preview-media-load-and-lifetime: Preview Media Load and Lifetime

Date: 2026-12-05

## Status

Accepted

## Context

Node previews load from the server or from websocket blobs that cannot be refetched. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

- `useNodePreview` distinguishes a stalled load from a rejected one with a timeout sentinel compared by identity (not a flag set by the timeout callback), and reports one failure per URL after retries, not per attempt.
- `useImageQuiet` suppresses vueuse's forwarding of image errors to `globalThis.reportError`; broken images are expected and the `error` ref still surfaces them.
- `nodeOutputStore` stashes previews of open but inactive workflows by path; the stash owns the object URL retain. A `b_preview` frame cannot be refetched, so switching tabs must never revoke a preview that is still needed. On restore, a stashed preview is released when its locator no longer resolves in the graph or a live preview already holds that locator.
- `replaceNodeOutputImages` drops `animated`, `video` and similar metadata, which is parallel to the images it came with.

## Consequences

Telemetry separates stalls from failures, and live previews survive tab switches.
