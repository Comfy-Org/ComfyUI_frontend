# ADR-SURVEYS-0186: Typeform Embedding and Tagging

Date: 2026-12-05

## Status

Accepted

## Context

Feedback and feature surveys are Typeform forms embedded in popovers and
dialogs. Typeform's embed script has its own parsing and scanning rules.
These records were moved out of code comments when the repository adopted a
no-comments policy.

## Decision

- Distribution and entry-point tags travel in the URL fragment, Typeform's
  hidden-field convention, so responses can be segmented.
- In `data-tf-hidden` values only commas are escaped, because Typeform's
  parser splits on `,` and unescapes `\,`.
- `data-tf-auto-resize` is omitted when disabled, because Typeform reads it by
  presence.
- Forms use `redirectTarget: '_self'` so a completion redirect stays inside
  the iframe.
- `window.tf.load()` runs for each new container, because the embed's initial
  scan runs once and its MutationObserver misses later containers; `load()` is
  idempotent for initialised elements.
- Survey popovers keep their Teleport mounted after the first open, and the
  error-panel popover state lives at module scope, so the iframe survives host
  component unmounts and workflow switches.
- A survey without a published Typeform id must stay disabled, or users would
  see an empty dialog.

## Consequences

- Survey popovers keep their iframe for the session once opened.
