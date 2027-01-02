# ADR-AGENT-PANEL-agent-panel-ui-interaction-and-teardown: Agent Panel UI, Interaction, and Teardown Rules

Date: 2026-12-05

## Status

Accepted

## Context

The Agent panel composition root, its components, onboarding coach and small utilities depend on browser behaviour, library quirks and product choices that the code does not state. The rules cover panel teardown, focus handling and the composer Escape override, chat-history rename, onboarding replay, and CRDT dev-panel state. They lived in code comments in the panel sources and tests. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### UI and onboarding constraints

- **`collapseTextSelectionOutside` (`eventHelpers.ts`)**: the canvas calls `preventDefault()` on mousedown, which stops the browser from collapsing a text selection. The helper does that collapse itself, unless every range is inside the container, so a copy or paste after a graph click reaches the graph.
- **Panel teardown (`runPanelTeardown`)**: an error escaping an unmount hook goes to Vue's `logError`, which re-throws outside production (the app has no `app.config.errorHandler`) and aborts the rest of `unmountComponent`. Each step runs in its own try/catch and nothing is re-thrown, and a reporter that throws is also caught. Steps are a keyed record: the key names the failure in telemetry, and insertion order is run order because no key is integer-like. Steps return `undefined`, not `void`, so an async step fails to compile.
- **Agent tab view**: the agent tab opens at the template's viewport (`offset [0,0]`, `scale 1`) so the follower's first nodes are on screen.
- **Turn spinner**: adoption and tab activation set the spinner. The status watch only re-arms it after the stash/resume of a panel remount, where those setters do not run.
- **Draft tracking**: the draft key is part of the watch source, so a new chat that replaces a pending one on the same tab (same thread id and path) still claims its saved draft.
- **Asset drag**: only drags carrying `MIME_ASSET_INFO` are claimed. Plain `text/uri-list` matches any dragged hyperlink.
- **Chat rename (`ChatHistoryScreen`)**: focus runs on every editor mount so a row that regroups mid-rename gets focus back, but select-all runs only on the first open so a remount does not wipe typed text. Focus is deferred one tick because the ref fires before the element is in the document and before `v-model` writes the draft. Reka UI's close focus-restore is blocked only when a rename just started (`@select` fires first); otherwise Escape or outside-click returns focus to the trigger.
- **Skill catalog refresh (`ConversationView`)**: opening a conversation refreshes the skill catalog; a live turn does not, because the session refreshes when the turn ends.
- **Inline prompt paste**: paste uses `preserveWhitespace: 'full'` because ProseMirror's default clipboard parser collapses whitespace in inline slices.
- **Markdown asset grids (`MarkdownStream`)**: a prose run of only blank-line tokens between two asset blocks is dropped, so adjacent assets merge into one grid.
- **Offscreen 3D thumbnails (`canRenderOffscreen`)**: Load3D resolves model data through the `filename` query, so a URL without it is permanently unrenderable and is not retried.
- **Upload deadline (`uploadDeadlineMs`)**: `fetch` uploads report no progress, so the deadline is a handshake allowance plus size over a floor throughput, not a stall timer.
- **Starter-prompt attribution (`useComposer.insert`)**: only empty-state chips pass `starterPrompt`. New suggestion affordances need their own origin contract rather than joining the starter-prompt population.
- **Onboarding coach**: the device-wide "seen" flag predates per-scope consent; `adoptSharedOnboardingFlag` moves it onto the current scope once and deletes it, and only for a scope that had already accepted consent when it loaded. Replay from the header while the coach is deferred by App Mode clears the persisted flag (`resetCoach`) so the tour waits for mount. The shown event is reported off `visible` (the same condition the card renders on), so a tour waiting for its target is not counted as seen.
- **Free-use notice dismissal**: the dismissal key is per account. A browser-wide key would hide the notice from the next account while still reporting it as exposed, diluting the experiment arm.
- **Automatic panel opens**: closing the panel or declining the Agent ends automatic opens permanently; the top bar entry remains.
- **Workflow tab activity tracker**: registered once from extension setup so it keeps tab state correct while the panel is unmounted.
- **Region default model**: users in mainland China start on the Fast option as a visible saved preference (product call, 2026-12-04), never a silent swap. A pick made during the region probe, or a send already in flight, wins.
- **Node definition refresh after agent restart**: the restart report and the ComfyUI `/ws` reconnect arrive on different sockets in either order, so every reconnect within a ten-minute window refreshes. An unrelated reconnect in the window also refreshes, which is harmless.
- **`commitPendingCanvasPlacement`**: a node placed from canvas search stays outside recorded state until a canvas click. Moving focus into the panel skips that click, so the placement is committed first.
- **`resolveReplyAssetDownload`**: credentials are attached only to the exact same-origin API view route.

### Interaction and teardown rules

**Teardown steps are contained.** Each unmount step catches and reports its own failure. If a step throws into Vue's error handling, Vue re-throws out of `invokeArrayFns` and skips the remaining hooks and the rest of `unmountComponent`. The reporter call has its own nested try/catch, so a telemetry sink torn down before the panel does not stop the remaining releases.

**Escape stops a run after a mouse Send.** In Chrome, clicking Send moves focus onto the button, so Escape never reaches the editor-scoped keydown handler. Safari and Firefox do not move focus. A registered Escape override, consulted by `keybindHandler`, covers both cases.

**History rename commits on blur.** Blur used to discard the draft, which lost typed input on any tab or window switch. This matches the inline rename in `LayerPanel.vue`. The close-auto-focus fence applies only when a rename starts, so a dismissed menu still returns focus to its trigger.

**Onboarding replay persists without a mounted coach.** The take-the-tour button stays clickable while App Mode defers the coach. The replay request must persist until the coach mounts.

**CRDT dev-panel chip state outlives the mount.** The dev panel sits under `v-if="!showHistory"`, so opening history re-creates it. Per-mount state would bring back a chip the user hid.

## Consequences

- Changes to teardown, focus handling, or onboarding flags must keep these guarantees; the reasons are no longer next to the code. Tests that cover these behaviours are the remaining guard.
- New teardown steps must report failures and never throw. Keyboard shortcuts that must work after a pointer click cannot rely on editor focus.
