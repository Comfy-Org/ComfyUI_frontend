# ADR-AGENT-PANEL-0079: Agent Panel Surfaces: Composer Intake, Paywall, Telemetry, and Interaction

Date: 2026-12-05

## Status

Accepted

## Context

The Agent panel composition root (`AgentPanelRoot.vue`), its components, the composer, the onboarding coach and small utilities depend on browser behaviour, library quirks, billing and analytics contracts, and product choices that the code does not state. This record covers composer attachment intake, the credits-exhausted paywall surfaces, agent failure telemetry and analytics joins, panel teardown, focus and keyboard handling, chat-history rename, onboarding, and smaller panel rules.

These decisions were recovered from code comments in the comment purge. Turn, transcript and approval behaviour is in ADR-AGENT-SESSION-0080; startup offers and consent are in ADR-AGENT-CONSENT-0045.

## Decision

### Composer attachment intake

Files reach the composer by drag-and-drop, paste, the + menu and asset-card drags, and browsers deliver them inconsistently. Intake must not rely on `DataTransfer` MIME types or on `File` objects being present.

- **Claim files by name, not MIME type.** Browsers often send glb, md, wav and m4a drops with an empty or generic type, so `attachableFiles` accepts a file whose type is empty.
- **Cancel `dragover` for file drags**, or the browser fires no `drop`.
- **Asset-card drags carry a URI, not a File.** `MediaAssetCard` sets asset-info and `text/uri-list`. Only drags carrying `MIME_ASSET_INFO` are claimed, because plain `text/uri-list` matches any dragged hyperlink. The panel fetches the URI. For a non-first batch output the attachment `ref` is the bare output filename (the content hash is left out on purpose), and the `previewUrl` captured at drop time is preferred over a built `/view?…&type=input` URL, which would not resolve to that output.
- **Mixed clipboards keep both parts.** A spreadsheet or document copy puts a bitmap next to the text; the composer keeps the attachment and the text.
- **Inline prompt paste** uses `preserveWhitespace: 'full'`, because ProseMirror's default clipboard parser collapses whitespace in inline slices.
- **Rejected files are the user's to fix.** A size or type rejection shows a toast with the configured server limit and never raises the agent-failure overlay, which tells the user the agent broke.
- **One input-asset refresh per dropped batch.** Overlapping refreshes coalesce into the in-flight query without a trailing run, so an asset committed mid-refresh would be dropped.
- **Upload deadline (`uploadDeadlineMs`).** `fetch` uploads report no progress, so the deadline is a handshake allowance plus size over a floor throughput, not a stall timer.
- **Rehydrated attachments are labelled by their persisted kind.** A library asset can be attached under a bare content hash with no extension, so labels, previews and `kind` come from the media kind the server resolved (`attachment_refs`), not the file name. Preview and media URLs are not rehydrated; `ref` resolves the file.
- **Chip selector escaping.** The composer's chip selector escapes quotes and backslashes in filenames. The control-character branch stays for CSS-string conformance, although Chromium accepts raw control characters.

### Credits-exhausted paywall surfaces

The panel has two paywall surfaces with the same card and copy: an inline card attached to the turn whose POST came back 402 `no_funds`, and a standing card beside the composer (`creditsExhausted`).

- **The standing surface exists** because the inline card was once the only route to `app:agent_paywall_shown`. A user who reached the ceiling another way (a turn that died at the runtime's own LLM hop, or a user who did not type again) got no upgrade path. The standing card reads `agentHasFunds` directly and mirrors the `hasFunds` watch that clears paywalls. It never blocks the composer.
- **Consolidated billing only.** The standing card is limited to consolidated (workspace) billing, because legacy balance loading turns unknown into false. It stays off legacy billing until legacy loading distinguishes unknown from zero.
- **`null` funds is "not loaded", not "no funds".** Treating `null` as exhaustion would show an out-of-credits card to every funded user on every cold start.
- **Wait for the capability read to settle.** An unsettled read cannot say which remediation is right, and a card that names the wrong one is worse than no card. The inline card's impression uses the same gate.
- **An unavailable read still counts as settled for impressions.** It is settled but not authoritative, and can leave `canTopUp` guessing true for an owner. Gating on `snapshotAuthoritative` let the card render and report its Add credits click with no impression behind it. When the read is not authoritative the impression reason is reported as `unknown`.
- **No remediation, no standing card.** It shows only for presentations with a next step (`subscribed`, `subscriptionRequired`, `local`); `unavailable` has no action.
- **The inline card wins.** Two cards with identical copy is a bug. The standing card is hidden only while the latest transcript entry is an unresolved inline card; an older card scrolled away must not hide it.
- **One impression per exhaustion episode**, not per render, so impressions are not a function of session length. `refused_send` and `credits_exhausted` stay separate surfaces in telemetry.

### Request failure telemetry

- **Route templates (`AGENT_REQUEST_PATHS`).** Failures are attributed to an allowlist of templates with placeholders for ids, matched by segment, with `/other` as the closed fallback. No raw path or thread id reaches a sink.
- **Attribute at the REST boundary.** The route is recorded in a `WeakMap` keyed by the error at the REST boundary, so a failure records the route that actually failed, not the one the enclosing `catch` sits under (call sites wrap several requests in one `try`). It is a side channel: errors keep their identity because `isRetryableRequestFailure` and `handleHistoryLoadError` branch on `instanceof` and `status` (#19740). `request_path` is absent when no request is known; it is never guessed.
- **Error names** come from an allowlist read off `error.name`; anything else is `other`.
- **Operation names (`AgentApiOperation`)** are a closed union chosen at the call site, not derived from the path, for privacy and bounded cardinality.
- **Diagnostics carry only closed-set values and HTTP status**: no message, body or ids. An absent status stays absent; a `0` would appear as a real status in a PostHog breakdown.
- **One issue per failure mode.** Reports get their own Sentry fingerprint by error type, path and error name, excluding status; status is a tag inside the issue. Splitting by status scatters one problem across many issues and makes it un-alertable. Grouping does not follow the backend's wording, but the caller-facing error keeps that wording for the UI.
- **Auth rejections.** The Sentry message is a constant; backend text goes to the caller only, and details ride as tags. The error is marked reported so caller catch blocks do not report it again. A REST 403 report is deduplicated per session.
- **Bounded tags.** Report tags are asserted exactly in tests; the set stays bounded and carries no user-scoped identifier.

### Analytics joins

- **`client_message_id` is the join key.** The value reported on `app:agent_message_sent` must be the value posted with the turn, which the server echoes onto `agent_turn_started`. If they differ the funnel join returns zero rows and nothing else fails, so a test asserts the wire key.
- **Starter prompts report both `prompt_count` and `visible_prompt_count`**, so a narrow panel can be told apart from a smaller prompt set.
- **Starter-prompt attribution (`useComposer.insert`).** Only empty-state chips pass `starterPrompt`. New suggestion affordances need their own origin contract rather than joining the starter-prompt population.
- **Panel-open intervals across bfcache.** A bfcache restore resumes the same frozen heap, so the next `pagehide` must not re-report an interval already reported.
- **Free-use notice dismissal is per account.** A browser-wide key would hide the notice from the next account while still reporting it as exposed, diluting the experiment arm.

### Teardown

- **Teardown steps are contained (`runPanelTeardown`).** An error escaping an unmount hook goes to Vue's `logError`, which re-throws outside production (the app has no `app.config.errorHandler`) and skips the remaining hooks and the rest of `unmountComponent`. Each step runs in its own try/catch and reports its own failure, nothing is re-thrown, and the reporter call has its own nested try/catch so a telemetry sink torn down first does not stop the remaining releases.
- Steps are a keyed record: the key names the failure in telemetry, and insertion order is run order because no key is integer-like. Steps return `undefined`, not `void`, so an async step fails to compile.
- The panel claims the minimap's agent decoration layer while mounted and releases it on unmount.
- The workflow tab activity tracker is registered once from extension setup, so it keeps tab state correct while the panel is unmounted.

### Focus and keyboard

- **Escape stops a run after a mouse Send.** After a pointer click on Send, Chrome leaves focus on the button and Safari and Firefox leave it on `<body>`, so Escape never reaches the editor-scoped handler. The composer registers a global Escape override through `keybindingService`, consulted by `keybindHandler`. Shortcuts that must work after a pointer click cannot rely on editor focus.
- **Text selection after a graph click (`collapseTextSelectionOutside`).** The canvas calls `preventDefault()` on mousedown, which stops the browser collapsing a text selection. The helper collapses it, unless every range is inside the container, so a copy or paste after a graph click reaches the graph.
- **`commitPendingCanvasPlacement`.** A node placed from canvas search stays outside recorded state until a canvas click; moving focus into the panel skips that click, so the placement is committed first.

### Chat history rename

- Rename commits on blur. Discarding on blur lost typed input on any tab or window switch; this matches the inline rename in `LayerPanel.vue`.
- Focus runs on every editor mount, so a row that regroups mid-rename gets focus back; select-all runs only on the first open, so a remount does not wipe typed text.
- Reka UI's close focus-restore is blocked only when a rename just started (`@select` fires first); otherwise Escape or outside-click returns focus to the trigger.

### Onboarding coach

- The device-wide "seen" flag predates per-scope consent. `adoptSharedOnboardingFlag` moves it onto the current scope once and deletes it, only for a scope that had already accepted consent when it loaded.
- The take-the-tour button stays clickable while App Mode defers the coach. Replay then clears the persisted flag (`resetCoach`) so the request persists and the tour waits for the coach to mount.
- The shown event is reported off `visible`, the condition the card renders on, so a tour waiting for its target is not counted as seen.

### Other panel rules

- **Agent tab view.** The agent tab opens at the template's viewport (`offset [0,0]`, `scale 1`) so the follower's first nodes are on screen.
- **Turn spinner.** Adoption and tab activation set the spinner; the status watch only re-arms it after the stash/resume of a panel remount, where those setters do not run.
- **Skill catalog refresh (`ConversationView`).** Opening a conversation refreshes the skill catalog; a live turn does not, because the session refreshes when the turn ends.
- **Offscreen 3D thumbnails (`canRenderOffscreen`).** Load3D resolves model data through the `filename` query, so a URL without it is permanently unrenderable and is not retried.
- **Reply asset downloads (`resolveReplyAssetDownload`)** attach credentials only to the exact same-origin API view route.
- **Region default model.** Users in mainland China start on the Fast option as a visible saved preference (product call, 2026-12-04), never a silent swap. A pick made during the region probe, or a send already in flight, wins.
- **CRDT dev-panel chip state outlives the mount.** The dev panel sits under `v-if="!showHistory"`, so opening history re-creates it; per-mount state would bring back a chip the user hid.

## Consequences

- Changes to teardown, focus handling or onboarding flags must keep these guarantees. Tests that cover these behaviours are the remaining guard. New teardown steps must report failures and never throw.
- Paywall funnel numbers count episodes, not renders. Changes to billing-capability loading must keep `null` and "unsettled" distinct from exhaustion, and keep impressions and CTAs consistent in the funnel.
- New agent endpoints need a route template and an operation name, or they report as `/other`. No user-scoped value may be added to failure records. Tests assert exact telemetry payloads on purpose; loosening them to partial matches removes the guarantee.
