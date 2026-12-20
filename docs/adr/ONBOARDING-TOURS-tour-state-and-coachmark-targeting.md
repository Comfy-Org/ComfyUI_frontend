# ADR-ONBOARDING-TOURS-tour-state-and-coachmark-targeting: Tour State Machine and Coachmark Targeting

Date: 2026-12-05

## Status

Accepted

## Context

Onboarding tours spotlight elements that may mount late, animate, or live on
the canvas. These records were moved out of code comments when the repository
adopted a no-comments policy.

## Decision

- **Run ids**: each activation gets a branded `RunId`; events answering an
  `await` carry it, and `reduceTour` refuses events from another run, because a
  tour name cannot tell a late reply from a previous run apart. `entering` is a
  separate phase because `onEnter` runs between it and `showing`.
- **Seen flag**: a step that cannot be presented, or a tour postponed by
  something outside it, ends without marking the tour seen, so the user is
  offered it again. Losing the context a tour points at ends that tour.
- **Steps fixed at start**: `resolveSteps` drops steps whose target is not
  mounted, keeping targetless and deferred steps, so the step count is stable.
- **Layering**: `registerTour` exists because higher layers build some tours
  and layer rules forbid this module from importing them.
- **`FIRST_RUN_COACH_IDS`** stays outside `COACH_IDS` because the e2e drift
  guard asserts every `COACH_IDS` entry resolves in App mode, where canvas
  anchors do not exist.
- **Targets**: canvas nodes report their own rect (`RectTarget`) since they
  move without DOM events. Placement is polled, only while a candidate is
  registered. Targets animating via CSS transform report no scroll or resize,
  so the rect is polled each frame until it holds still (`MOTION_SETTLE_MS`).
  `shift` uses `crossAxis` so centred placements stay on screen. The top inset
  is read on resize only because Floating UI re-runs middleware every frame.
- **Card motion**: the card transitions to a new target then tracks it; the
  first card does not animate.
- **`CoachmarkLanding` Escape**: the global keybinding handler
  `preventDefault`s Escape before Reka sees it, so the landing emits skip itself.
- **`onboardingOverlayStore.registerSource`**: each registration is wrapped so
  identical getters stay distinct, and it is dropped with the caller's scope.

## Consequences

Tours survive late, moving and canvas targets without stale replies or lost
tours. Changes to the keybinding handler or layer rules must revisit the
Escape and registration decisions.
