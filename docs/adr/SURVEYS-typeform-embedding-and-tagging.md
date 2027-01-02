# ADR-SURVEYS-typeform-embedding-and-tagging: Typeform Embedding and Tagging

Date: 2026-12-05

## Status

Accepted

## Context

Feedback and feature surveys are Typeform forms embedded in popovers and
dialogs. Typeform's embed script has its own parsing and scanning rules.
These records were moved out of code comments when the repository adopted a
no-comments policy.

## Decision

- Distribution and entry-point tags travel as Typeform hidden fields so
  responses can be segmented: the embedded feedback dialog passes them in
  `data-tf-hidden` (`buildFeedbackHiddenFields`), and the standalone feedback
  link puts them in the URL fragment (`buildFeedbackTypeformUrl`).
- In `data-tf-hidden` values only commas are escaped, because Typeform's
  parser splits on `,` and unescapes `\,`.
- `data-tf-auto-resize` is omitted when disabled, because Typeform reads it by
  presence.
- The dialog form (`TypeformDialogContent`) uses `redirectTarget: '_self'` so
  a completion redirect stays inside the iframe. `TypeformEmbed` has no
  default, and `NightlySurveyPopover` sets none.
- `window.tf.load()` runs for each new container, because the embed's initial
  scan runs once and its MutationObserver misses later containers; `load()` is
  idempotent for initialised elements.
- Survey popovers keep their Teleport mounted after the first open, and the
  error-panel popover state lives at module scope, so the iframe survives
  closing the popover and workflow switches for as long as the
  `NightlySurveyPopover` component itself stays mounted; unmounting it or an
  ancestor removes the Teleport and the iframe.
- A survey without a published Typeform id must stay disabled, or users would
  see an empty dialog.

## Consequences

- Survey popovers keep their iframe for the session once opened.
