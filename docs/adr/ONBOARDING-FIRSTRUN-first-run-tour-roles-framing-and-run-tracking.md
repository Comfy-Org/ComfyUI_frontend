# ADR-ONBOARDING-FIRSTRUN-first-run-tour-roles-framing-and-run-tracking: First-run tour roles, framing, and run tracking

Date: 2026-12-05

## Status

Accepted

## Context

The first-run tour guides a new user through a template: upload a source, edit the prompt, run, and see the result. Its code and tests explained many choices about live backend behavior, template drift, and product intent in comments. These records were moved out of code comments when the repository adopted a no-comments policy. ADR-MESSAGING-ARBITER-onboarding-tours-hold-the-pushed-slot covers how the tour shares the pushed-message slot.

## Decision

### Template catalog (`tutorialCards`, `GettingStartedScreen`)

- The Getting Started grid shows `CURATED_TEMPLATE_IDS` and fills gaps from `FALLBACK_TEMPLATE_IDS`, so a template package that lacks a curated id never empties the grid.
- Nothing else loads the template catalog on this path, so the screen loads it, and takes focus, when it mounts.
- Tutorial card thumbnails are offset from the Templates tab's order so the two grids do not show the same four images in the same places.

### Role pins (`tourRolePins`)

- Pins are kept by hand against templates that change upstream. Each pin stores the node type with the id, so a renumber that puts a different node at the id fails the drift guard.
- `SupportedTemplateId` covers every id the grid can offer, so no card ships without a pin.
- `MEDIA_KIND_BY_SINK_TYPE` lists video sinks explicitly, because they are fed IMAGE frames and the slot type alone would call their output an image.
- `source` is absent for text-to-image templates; `prompt` is absent when the template exposes no editable prompt.
- A prompt pinned inside a subgraph is spotlit through the root-graph node that hosts it. A pin the graph no longer contains resolves to null and its step is omitted.
- The pin tests check invariants a hand edit can break, not the ids themselves.

### Heuristic roles (`heuristicRoles`)

Unpinned graphs (shared workflows, uncurated template links) get roles from heuristics:

- A prompt box is a multiline text widget. Real templates have untitled nodes and unnamed widgets, so labels are optional. Inside a subgraph, the exposed port name is used because the interior node's title is not useful.
- Negative prompts disqualify a node. `neg` alone counts; longer words must start with `negative`, otherwise `negate`, `negligible`, and Spanish `negro` would disqualify real prompts. `anti` counts only next to `prompt` (`Anti-prompt`, `AntiPrompt`), matched on the normalised label so separators and camelCase both work.
- Each node scores on its best widget, so one node with both positive and negative boxes is not disqualified by widget order. A tie at the top resolves to no prompt. Virtual nodes are skipped: notes never run, and a subgraph host's promoted widgets mirror an interior node and would tie with it.
- The source is a node that produces an image and consumes nothing; two candidates mean no source.
- Sinks must agree on the data they are fed. A video combine and a still preview of the same frames rank instead of conflicting: the video is the result.
- A graph with no sink has no tour. A tour that would only say "click Run" yields no steps, and the engine reports that it did not start.

### Camera and targets (`cameraFraming`, `canvasCoachTarget`)

- Focus never magnifies past `MAX_FOCUS_SCALE`; the node should be readable, not dominant.
- `focusFill` leaves room for a card column on each side and the top bar at each end, because the canvas runs under the workflow tabs. It inverts litegraph's fit, which solves each axis as `(fill * side) / max(bound, 300)` and takes the smaller, so the binding axis gets the larger fill. The fill is recomputed each time because the viewport can resize.
- Returning to a step that is already framed skips the animation.
- `frameNode` resolves once the camera lands. With `glide`, it first waits for the card to finish moving, so only one thing moves at a time.
- Node ids are graph-local, so a target returns no rect when another graph is shown. A collapsed node has no widget to point at. Layout bounds are the body box; the title height is added above it.

### Steps and copy (`firstRunTourDefinition`)

- The tour shape (t2i, i2v, image-edit, other) selects the Upload and Prompt copy. A step's variant is part of its name, so the engine resolves copy from `onboardingCoachmarks.firstRun.<name>` without knowing about templates.
- A run outlives the step that starts it, so the Result step reports run state. A click on Run moves the tour on; a run the paywall refuses never queues, so the tour parks and lets the subscribe button open its own dialog.

### Opening the tour (`useFirstRunTourController`)

- The tour needs a canvas: linear mode hides it with `display:none`, and below the desktop layout spotlights have nothing to point at. Context holds only end a tour that is already running, and only when they change, so a context lost before the tour opens (for example `?template=X&mode=linear`) is refused before the renderer switch.
- The intro preview (`INTRO_PREVIEW_MS`) shows the chosen workflow undimmed before the tour dims it. The canvas can disappear during that delay, so the context is checked again after it.
- Swapping workflows ends the tour: its node ids describe only the workflow it resolved against.
- A `url-intent` boot only settles once `handleUrlWorkflow` has seen what the link loaded, so first-run entry is asserted over the pair of handlers `GraphCanvas` awaits.

### Run tracking

- `runState` is recorded, not derived, because the queue clears a status as soon as it turns terminal.
- Acceptance is a job in `queuedJobs` for the tour's workflow. Workflow status is not used: it is written only by `handleExecutionStart`, and a cloud job waits in `initializingJobIds` ("Waiting for a machine") with no status, often longer than any useful deadline. Keying on status would fail healthy runs and prompt a duplicate paid submission.
- A refused submission gets no prompt_id, and account preconditions (sign-in, subscription, credits) are kept out of the error stores by `ComfyApp.queuePrompt`. Only acceptance gets a deadline (`ACCEPT_DEADLINE_MS`), not the run.
- Acceptance arrives on the queuePrompt response, not the socket, so it disarms the deadline even while the socket is down, and the longer `OFFLINE_GRACE_MS` handles connection loss. Only the first reconnect attempt owns the offline deadline, so repeated `reconnecting` events do not leave timers that one `reconnected` cannot clear.
- Losing acceptance fails a generating run. Two paths drop a job without writing an outcome: a cloud job cancelled before a worker picks it up, and `handleServiceLevelError` ("Job has stagnated"), which records a prompt error but leaves `running` in `workflowStatus`. The mid-run credits path does not need this: `handleAccountPreconditionError` clears the status (#15161).
- In the status watcher, only a transition into `running` sets `generating`; a Run click also sets it directly. The status source re-evaluates whenever `mutateStatus` replaces the map for any workflow, so re-reading a stale `running` would put the card back to "your result lands right here" after the run has failed.
- A finished run leaves the queue in the same flush that reports its terminal status. The terminal branches overwrite unconditionally, so the outcome wins whichever watcher runs first.

### Nudge (`FirstRunTourNudge`)

- Every ending arms the nudge, because every ending should leave the user somewhere to go next. Only a tour walked to the end gets congratulation copy; other endings point at the templates.
- The nudge appears after `APPEAR_DELAY_MS` so the finished workflow is seen first, and waits for a clear screen because it sits below the modal stack.
- Both nudge telemetry events carry `tour_completed`, so a conversion from a finished tour can be told apart from one after any incomplete ending; the field does not say how an incomplete tour ended.

## Consequences

Template upgrades must keep the pin table and drift guard green. Run tracking must not move to workflow status. Changes to queue, execution, or account-error handling in the execution store must be checked against the tour's acceptance and stagnation handling.
