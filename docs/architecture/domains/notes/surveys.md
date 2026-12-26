# In-app surveys notes

Constraints that code in the `surveys` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Typeform embedding

- In `data-tf-hidden` values only commas are escaped, because Typeform's parser splits on `,` and unescapes `\,`.
- `TypeformEmbed` omits `data-tf-auto-resize` when disabled, because Typeform reads it by presence.
- `TypeformDialogContent` uses `redirectTarget: '_self'` so a completion redirect stays inside the iframe; `TypeformEmbed` has no default and `NightlySurveyPopover` sets none.
- `useTypeformEmbed` runs `window.tf.load()` for each new container, because the embed's initial scan runs once and its MutationObserver misses later containers; `load()` is idempotent for initialised elements.
- Survey popovers keep their Teleport mounted after the first open, and the error-panel popover state lives at module scope, so the iframe survives closing the popover and workflow switches while `NightlySurveyPopover` stays mounted; unmounting it or an ancestor removes the iframe.
- A survey without a published Typeform id stays disabled, or users would see an empty dialog.
- The shared `createScriptLoader` polls readiness under its timeout when a matching script tag already exists, because that tag's load or error event may already have fired and the global may arrive after load.

## Survey eligibility

- `NightlySurveyPopover` mode `eligible` (the default, used by the global controller for floating surveys) opens itself once the survey is eligible, marks it seen when shown and offers Not Now; mode `manual` (inline-CTA surveys) leaves `v-model:open` to the parent, and the feature site decides when to mark the survey seen or dismissed.
- A survey's `featureId` must not change once `useSurveyEligibility` has started, because the usage tracker is created once from the initial id.
