# Onboarding coachmark tours notes

Constraints that code in the `onboarding-tours` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Tour engine

- Each tour activation gets a branded `RunId`; events answering an `await` carry it, and `reduceTour` refuses events from another run, because a tour name cannot tell a late reply from a previous run apart. `entering` is a separate phase because `onEnter` runs between it and `showing`.
- A step that cannot be presented, or a tour postponed by something outside it, ends without marking the tour seen, so the user is offered it again. Losing the context a tour points at ends that tour.
- `resolveSteps` fixes the steps at start: it drops steps whose target is not mounted and keeps targetless and deferred steps, so the step count is stable.
- `registerTour` exists because higher layers build some tours and layer rules forbid this module from importing them.
- `FIRST_RUN_COACH_IDS` stays outside `COACH_IDS`, because the e2e drift guard asserts every `COACH_IDS` entry resolves in App mode, where canvas anchors do not exist.
- `CoachmarkLanding` emits skip on Escape itself, because the global keybinding handler `preventDefault`s Escape before Reka sees it.
- `onboardingOverlayStore` lets overlays outside the tour store (the agent `OnboardingCoach` is the first) report themselves active, so the release store's What's New popup defers to them as it does to an active tour.
- `onboardingOverlayStore.registerSource` wraps each registration so identical getters stay distinct, and drops it with the caller's scope.
- A `selfAdvancing` step renders no primary button; only doing what it asks moves past it, and the consumer that defined it advances the tour then (the first-run tour's Run step).

## Coachmark targeting

- Canvas nodes report their own rect (`RectTarget`) since they move without DOM events; placement is polled only while a candidate is registered.
- Targets animating via CSS transform report no scroll or resize, so for a step with `deferTarget` the rect is polled each frame until it holds still (`MOTION_SETTLE_MS`); a non-deferred target is not tracked during a transform.
- `shift` uses `crossAxis` so centred placements stay on screen. The top inset is read on resize only, because Floating UI re-runs middleware every frame.
- The card transitions to a new target and then tracks it; the first card does not animate.
- In `coachmarkLayout`, `CURSOR_GAP` is wider than `CARD_GAP` so the cursor glyph sits centred between card and target, and `SPOTLIGHT_PAD` stays small so the spotlight glow does not spill onto an adjacent clickable control.
- `hitRegionPath` lets input through the spotlight hole only under `fill-rule="evenodd"`, which `TourSpotlight` sets on that path.
- `TourSpotlight` prevents the `FocusScope` mount auto-focus so focus lands on the card's primary action (`focusPrimary`).
- `CoachPlacement` `'auto'` starts the card right of the target and flips it left when the right lacks room (floating-ui `flip` in `useCoachmarkTarget.ts`); it never moves above or below. `'leftCenter'` and `'rightCenter'` centre vertically and shift to stay in the viewport.
