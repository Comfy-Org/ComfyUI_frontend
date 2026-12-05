# ADR-TESTING-E2E-0106: Playwright Harness, Cloud Mocks, Agent Harness, and the comfy-test Recorder

Date: 2026-12-05

## Status

Accepted

## Context

The Playwright suite boots the app against mocked cloud, auth, billing and
desktop-host APIs, replaces browser features that headless Chromium or network
isolation cannot provide, and works around fixed behaviour of Playwright,
Chromium, LiteGraph and a few UI components. The in-app agent's specs
(`browser_tests/tests/agent/`, `browser_tests/fixtures/agent*`) run the real
panel, CRDT follower and canvas against a fake cloud made of mocked REST
routes, a routed `/ws` socket, recorded conversations, and `HostDoc`, the real
`@comfyorg/comfy-multi-player` applier running in process. The conversation
recorder (`scripts/agentConversation*.ts`) and the local agent stack
(`scripts/dev-agent-*`) produce those recordings. `tools/test-recorder`
(`pnpm comfy-test`) drives Vite, Playwright, git, gh and coding-agent CLIs on
contributors' machines. Each choice below looks arbitrary in the code but
breaks a test or hides a bug if it is simplified.

General conventions (network isolation, typed mocks, tags, flake prevention,
registering routes before `comfyPage` navigates) are in
`docs/guidance/playwright.md` and `browser_tests/README.md` and are not
repeated here. Custom-node suite decisions are in
ADR-TESTING-CUSTOMNODES-0105.

These decisions were recovered from code comments in the comment purge.

## Decision

### Route registration and init scripts

- Playwright runs the most recently registered matching route handler first.
  Shared boot mocks and catch-all routes are registered first; helpers and
  fixtures that must win (`AgentExecutionHelper`, flow-specific cloud routes)
  register after them. A route that boot must not shadow registers before
  boot.
- Route patterns stay narrow. A pattern that contains an API path must not
  also match source modules: a broad `**/assets**` also matches the built
  bundle's `/assets/*.js` and leaves the app on the splash screen, so
  `AssetHelper` routes `**/api/assets**` and specs route only the API paths
  they need. `mockSecretsBackend` anchors the pathname to `/api/secrets`
  because the dev server serves `src/platform/secrets/api/secretsApi.ts` under
  a path containing the same substring, and answering it with JSON breaks the
  dynamic import. It uses one handler that branches on path and method so
  registration order cannot make `/secrets/providers` or `/secrets/:id` lose
  to the collection route.
- Playwright does not route requests that follow a redirect, so the SSO IdP
  round trip is observed as a fresh navigation to `return_to`.
- `addInitScript` only reaches navigations that have not happened yet and
  cannot be removed. Bridges the app reads at boot (desktop template inputs,
  seeded flags) are installed by the fixture before navigation; per-test
  seeding that the app reads lazily stays separate.
- `ws.ts` tracks every socket opened on a routed URL. A reconnect routes a
  second time, so a test that drops the socket arms `nextWebSocket` before
  closing the current one and then uses the new route. When `dropSocket` has
  no live socket yet, both waiters would resolve to the same route, so it
  resolves the live route first.
- `LogsTerminalHelper.triggerReconnect` uses the resync's
  `subscribeLogs(true)` request as its sync point: once that count rises, the
  new socket is open.

### Reading state without tearing

- Geometry compared across two elements, or against the canvas transform, is
  read in one `evaluate` call. Two CDP round trips can straddle a frame and
  compare stale values (`domWidgetAlignment`, `readNodeBoxes`).
- `readNodeBoxes` reads every node in one round trip because the layout
  helpers run inside `expect.poll`; pairwise `boundingBox()` calls are
  quadratic and slow enough to time out the poll, which reports the same
  failure as a real overlap. `overlappingNodePairs` ignores intersections of
  one pixel or less (compositor rounding on abutting boxes).
  `nodesOutsideViewport` requires full containment and reports nodes without a
  box.
- `domWidgetAlignment` reimplements the canvas projection instead of
  importing `useCanvasPositionConversion`, so the test cannot agree with
  production by construction.
- `NodeReference` slot positions go through `app.canvasPosToClientPos`, which
  applies the canvas element's client offset; packs such as rgthree add chrome
  above the canvas and move it off (0,0).
- `isPlaced` checks opacity and layout because Playwright treats `opacity: 0`
  as visible.
- `LegacyNodeBadgeHelper` returns a value matching neither `true` nor `false`
  until the probe has drawn, so a probe that never draws times out instead of
  satisfying `visible: false`.
- Auto-retrying `toHaveCount(0)` and similar negative assertions pass on the
  first sample. Specs wait for a positive settle signal first, or wait for the
  positive outcome and require that wait to time out.
- `test.fail()` only reclassifies errors thrown after it is called, so setup
  `expect`s run before callers mark the expected failure (`driveCollision`).

### Input browsers or components do not support directly

- `ClipboardHelper` dispatches the app-level paste event with file
  `clipboardData`; file clipboard contents cannot be seeded reliably, so paste
  tests use the direct document paste mode to exercise `usePaste`.
- `DragDropHelper` also dispatches `dragover` on the graph canvas when the
  drop target is a Vue node overlay outside it, so LiteGraph's drag-over
  tracking stays in sync.
- `dragByIndex` overshoots past the target's far edge because DraggableList
  swaps items only when the dragged centre crosses an item's centre.
- `waitForPopup` waits for the popup's first navigation to commit; reading
  `popup.url()` earlier returns `about:blank`.
- `AgentPanel.attachmentChip` escapes quotes and backslashes itself because
  `CSS.escape` does not exist in the Node test process. It walks code points
  with `/./gsu` so the pattern holds no control-character literal.
- The search box V2 type-filter popover and the assets view-settings popover
  do not close on selection or Escape; the helpers toggle their trigger.
- `ContextMenu.clickLitegraphMenuItem` picks the most recently opened matching
  entry so a submenu item is not shadowed by its parent menu.
- `ConfirmDialog` waits only for its own root to hide; a save-as dialog may
  open immediately after it.
- The node templates import `<input type="file">` is attached to
  `document.body` by the legacy extension, so it is not scoped to the dialog.
- `renameFirstTextWidget` writes the widget label and `input.label` directly
  because the regression it covers (#13861) is in serialize/configure, not in
  the rename UI.
- `fill` clears the whole ProseMirror document and deletes inline attachment
  atoms; specs type text first or use `pressSequentially`.
- Dropping a dragged link on empty canvas only disconnects once the
  `Comfy.LinkRelease.Action` menu is dismissed; severance specs use the
  `no action` setting.
- reka-ui restores focus to the trigger as part of closing a menu, so focus is
  sampled only after the menu detaches.
- Chromium treats `role="button"` content as presentational, so an image
  inside one is not an accessible `img`; specs locate it by test id and check
  `alt`.
- `MutationObserver` reports no `childList` record when `data-node-id` is
  written onto an existing element, and delivers records asynchronously.
- A frozen object passed to `addWidget` does not stop renames, because the
  widget class's own accessor wins; tests patch the widget type.
- The change tracker records a restored state only after its async graph load
  resolves; undo specs settle on that state before the next keypress.

### Error collection and coverage scope

- `consoleErrorCollector` also listens to `pageerror`: uncaught exceptions and
  unhandled rejections never reach `console.error`.
- `reportError` writes the `errorType` to the console in every environment,
  so specs match it as the product's refusal signal.
- `toastErrors` is not filtered on `:visible`, so toast assertions filter by
  text and require visibility.
- `BAD_DO_NOT_DO_THIS_LegacyApiHelper` deliberately reproduces patterns
  extensions use (direct link mutation, spreading an `LLink`) to test
  compatibility with them; its lint suppressions are intended.
- `coverageSourceFilter` excludes `src/scripts/ui.ts` and `src/scripts/ui/**`,
  the legacy DOM component library kept only for extension compatibility.

### Cloud boot and API mocks

#### Cloud specs boot on a raw `page`

Specs that need the authenticated cloud app (billing, credits tile, member
roles, secrets, survey gate, deep links, checkout and operation recovery),
`CloudWorkspaceMockHelper` and the agent fixtures drive a raw `page` with
`mockCloudBoot`/`bootCloud`-style mocks instead of the `comfyPage` fixture,
because `comfyPage` setup reaches the OSS devtools backend.
`partnerRunGate.spec.ts` deliberately carries no `@cloud` tag: cloud run
gating is subscription-driven and covered by `@cloud` specs.

#### Boot must not throw before the URL-action loaders

Deep-link and recovery loaders (`?pricing=`, `?topup=`, `?assets=`,
`resumePendingPricingFlow()`) run at the tail of `GraphCanvas` `onMounted`. A
missing settings subpath, prompt `exec_info`, queue status or asset endpoint
aborts that chain, so the shared boot mocks answer all of them. Cloud always
enables assets and unmocked asset reads answer 403, which makes workflow
restore throw, so one glob covers `/api/assets`, `?query`, `/seed` and
`/<id>`. The boot mocks answer reads only and fall back on writes so an
unexpected write surfaces. Adding a boot request to the app requires updating
the shared mocks.

`window.app` and its `extensionManager` exist before the loaders run, so specs
wait on a loader-specific signal (the stripped query parameter, or
`GraphView`'s tab-count heartbeat after `ready`) rather than on `window.app`.
When two deep links arrive together, each loader waits for its own parameter
to be stripped; otherwise a later loader reads a query an earlier one has not
cleaned and writes that parameter back into the URL.

#### Remote config and server feature flags

- The cloud build fetches `/api/features` at boot and `refreshRemoteConfig`
  replaces `window.__CONFIG__`, so remote-config flags such as
  `subscription_required` are set in the features mock, not in an init script.
  The `ff:` localStorage override is dev-only.
- `api.serverFeatureFlags` is filled from the websocket `feature_flags`
  handshake, which full-replaces it on every socket open; `/api/features`
  never populates it. `setServerFlags` merges once;
  `setServerFlagsPersistent` and `clearServerFlagsPersistent` reapply on every
  handshake; `seedServerFlags` hooks the `window.app` assignment for boot-time
  reads; `serveServerFlagsOnHandshake` answers the handshake itself for reads
  that happen earlier, such as flags the billing gate reads before
  `window.app` exists. Absent-flag tests strip the key because the backend may
  send it.

#### Auth and sessions

- `CloudAuthHelper` seeds Firebase's IndexedDB persistence
  (`firebaseLocalStorageDb`, keyed by `firebase:authUser:<apiKey>:<appName>`)
  from a same-origin page and stubs the securetoken and identitytoolkit APIs,
  because CI has no Firebase project and the router guard waits for
  `onAuthStateChanged`. Seeding happens before the app's first navigation;
  seeding a booted page races the app's listener and can hang.
- Network failures are mocked by aborting the request, which the SDK maps to
  `auth/network-request-failed`, distinct from REST error bodies. Password
  reset answers success whether or not the email exists (enumeration safety),
  so only a transport failure reaches the reset error path.
- The signed-in identity (`CLOUD_SELF_EMAIL`, the `VIEWER` member) must match
  member rows, or owner and "(You)" gates do not resolve.
- On persistent backends (Desktop server user storage) a "Duplicate username"
  400 means the user already exists and is reused.
- API-key workspace mocks answer 401 unless the request carries the stored key
  as `X-API-KEY`, so the suite fails if the client stops sending it.
- `defaultWorkspaceTokenResponse` absorbs the token call
  `teamWorkspaceStore.initialize()` makes when it auto-selects the personal
  workspace, so per-test mocks see only explicit switches. Switch helpers
  always target another workspace because `useWorkspaceSwitch` skips the
  current one.
- Live cloud billing runs report only API, navigation, mutation and websocket
  violations; an aborted off-origin read is not a failure.

#### The test backend has no SPA fallback

The ComfyUI test backend serves file responses for arbitrary paths, so a
direct `page.goto('/cloud/...')` downloads a file instead of loading the SPA.
Specs load `/` and navigate client-side or through real links. Sign-out
navigates to `/cloud/login`; specs answer it with an empty page or the app
shell. The server serves the consent SPA only at `/cloud/oauth/consent`.

#### Workspace deep links reload the page

A `?workspace=` switch reloads from `onMounted`, before `ready` and before the
loading overlay hides. Waiting on the overlay can resolve on the pre-switch
boot, and passing the link as `comfyPage`'s `initialUrl` races the fixture's
post-boot `setServerFlagsPersistent`. Switching scenarios finish a normal
boot, then `page.goto` the link and wait for the reload's own `load` event.

#### Host bridges

- Host error reports are read from the desktop bridge because Sentry is not
  initialized in E2E and Datadog RUM is gated on a comfy.org hostname.
- The template-input host reports an admitted download immediately; the
  renderer relies on that to know a file is taken before anything judges it
  missing.

#### Fixture data shapes

- Node definitions for autogrow and Seedance reference nodes are injected into
  `object_info` so specs do not depend on the pinned backend shipping them.
- Billing capabilities carry `resolved_for.workspace_id` matching the active
  workspace; otherwise the client discards them and treats every capability
  as false. Plan grants are rounded up as the backend seeds them.
- Asset fixtures model real server states: agent videos with no preview or
  thumbnail URL; `model_type` migration states (pre-cutover without
  `loader_path`, legacy bare tags, mid-retag with both). Multi-output fixtures
  rely on the last previewable output being the card's representative and on
  names short enough to survive `truncateFilename`. Media kind `images` is
  plural to match the API.
- Cloud ingest pages `/api/workflows` by `limit`/`offset` and never sends a
  cursor. The template module decides whether a template is first-party.
  `addNodeWithDisplayName` deep-clones the donor definition so a mutator on
  the clone cannot rewrite the original.
- `pm1150AgentJob` is a synthetic representation of a comfy-cli job (prompt
  present, no `extra_pnginfo.workflow`); no captured payload exists.

### Browser stand-ins

- `window.open` returns a recording stand-in. Returning the live `window`
  would let the disowned-tab sequence (blank tab, null opener, assign
  `location`) navigate the test page. The stand-in follows the spec:
  `noopener` yields null, a plain open yields a handle, so the portal-return
  refresh stays armed. Hosted billing and provider pages are recorded, not
  loaded, because network isolation blocks the provider origin.
- Headless Chromium never hides a tab, so specs override visibility state and
  dispatch the events of a backgrounded tab.
- Chromium's fake camera cycles frame content, so two captures differ.
- `imageCompare.spec.ts` reads the raw inline style because
  `getComputedStyle` normalises `clip-path` differently across browsers.
- `maskEditorLoadSave.spec.ts` compares the saved file fetched with
  `channel=rgb`, which strips alpha on the server and is immune to canvas
  premultiplication.
- A device descriptor carries `defaultBrowserType`, which Playwright rejects
  inside a describe group, so the mobile spec applies it at top level.

### Deterministic fixtures

Fixed timestamps use 10:00Z so the en-US calendar date is stable across CI
time zones. Fixtures compared against a wall-clock window (the enterprise
ending notice) use dates relative to now. Subgraph resize specs pan nodes into
view instead of zoom-to-fit, because their pixel deltas assume canvas scale 1.

### Coverage boundaries

`crossOriginSession/failureSequences.spec.ts` follows the TDD's failure
sequence ids. FS-03, FS-04, FS-05, FS-16 and FS-17 are backend races and load
cases a browser cannot observe, and have no browser case.
`promptSaveNeverSavedWorkflow.spec.ts` is a tripwire on the reachable
never-saved Save path, not a `test.fail()` repro: under real bundling the
dynamic `import('@/services/dialogService')` shares a module instance with its
static importers, so no Playwright lever can break only that call site.

### Playwright configs

- `playwright.chrome.config.ts`: local runs use the system Chrome with
  `trace: 'retain-on-failure'` and `video: 'off'`. A viewable trace of a
  failed local run is the reason to use this config, and the trace already
  holds screenshots and DOM snapshots.
- `playwright.config.ts` ignores `_recording-session.spec.ts` unless
  `COMFY_TEST_RECORDING` is set: the recorder's scratch spec calls
  `page.pause()` and would hang the suite.
- The `agent-harness` project runs only against
  `scripts/dev-agent-integration.ts`. The panel's local-agent path depends on
  `VITE_AGENT_STANDALONE`, which is baked at build time and unset in the CI
  dist, so those specs (including `agentHarnessSmoke.spec.ts`) are excluded
  from every CI project by tag.

### Agent harness

#### Recording pipeline

- **Assembly gates (`agentConversationAssemble.ts`).** psql returns a JSON
  column as an object, a string or NULL; `zJsonColumn` accepts all three.
  `appliedOps` reads the CRDT-on op echo or the CRDT-off ack summary and
  ignores bare count keys, because read tools also return them; the wire
  envelope is stripped and the replay mints its own. `checkTurnAgreement`
  requires exactly one terminal frame and one parent audit row per tool call,
  matching on tool and outcome as well as id; set equality would hide a
  duplicated frame (ops replayed twice) or a duplicated row (dropped from the
  replay but counted in the draft). `buildResponse` relies on these checks and
  does not repeat them. `checkDraft`: the cached draft is the only witness
  that applied ops reached the document, so it must match the replay's own
  projection on every node's class, widget values and link, compared
  structurally because a JSON column may reorder keys. Subgraph interiors and
  layout are outside this guarantee. A recording that fails any gate is
  refused rather than repaired.
- **Langfuse source (`agentConversationFromLangfuse.ts`).** Only the turn span
  carries thread and turn ids; children inherit no attributes and find their
  turn through `parentObservationId`. The engine's launch span also carries
  the ids but no text; `gen_ai.operation.name = invoke_agent` marks the turn
  span (cloud `loop/host.go`). Langfuse never sees the socket's tab frame, so
  one is synthesised because the assembler binds through it. Langfuse
  credentials are never logged or written to an artifact.
- **Live recorder (`agentConversationRecord.ts`).** Socket frames may lack a
  `data` object, unlike the replay union. `readRows` raises the buffer to
  64 MiB because a draft plus tool results exceeds Node's 1 MiB default.
  redis-cli off a TTY prints envelopes one line at a time. The first turn only
  seeds the workflow and is not recorded.

#### Local agent stack (`dev-agent-options.ts`, `dev-agent-record-mode.ts`, `dev-agent-supervisor.ts`)

The Temporal UI port is the gRPC port plus 1000, as in the cloud's dev server;
the doc host defaults to 8096 beside the cloud stack's 8095 and Temporal's 7233. Record mode uses fixed user and workspace ids so reruns seed nothing new
and the printed recorder command is stable; the seed statement contains only
module constants. Postgres and Redis are checked with a TCP connect, and
Temporal is polled because it binds a moment after starting. A catalog is
written because `AGENT_CRDT_MODE=on` fails closed without one.
`AGENT_TASK_QUEUE` stays at its default so the agent's own worker serves it.
The supervisor treats any watched child exiting, even with code 0, as a
failure.

#### Generated contract mocks

- `AdmissionTypeFor` transcribes the 402 to `PAYMENT_REQUIRED` and 503 to
  `SERVICE_UNAVAILABLE` mapping because the generated
  `AgentPostMessageErrors` maps both to one type. A new admission status maps
  to `never`, so a mock using it fails instead of inheriting a default.
- `AgentAdmissionDenialMock` intersects the generated type instead of using
  `Omit`, so `message` and `reason` keep their generated types.

#### Recordings

- `zWorkflowJson` validates the guaranteed fields and passes the rest
  through, because `WorkflowJSON` and `WorkflowNode` declare index signatures.
- `missingValue` checks the projection as JSON: the persisted draft is that
  JSON, so a value JSON cannot carry never reached the document.
- Expected panel output is written explicitly per recording, so the replay
  never predicts production rendering. Links rebased onto the page's API base
  are written as `{apiBase}`.

#### Route order and boot isolation

- A fixture that overrides a boot route registers after boot
  (`agentExecutionFixture`, `AgentExecutionStoryHelper`, `agentNewChatTest`
  depending on `agentConversation`, spec-body routes in
  `agentDraftMatchesCanvas`, `agentFirstTurnOnUnsavedTab`,
  `agentSelectionWorkflowOwnership` and `agentNestedOutputSentPreview`).
- `objectInfo: 'server'` in `bootAgentApp` skips the boot `/api/object_info`
  mock, so a fixture that serves its own definitions
  (`agentAutogrowSpareInputFixture`, `IdCollisionHarness.boot`) becomes the
  only handler. Extra node definitions for a replay go through the
  conversation fixture's own `/object_info` payload, because a separate route
  is shadowed and the node silently stays unregistered.
- `agentPanelFixture` takes `assets` as a boot option so specs do not
  re-route `/api/assets` after boot. Its list routes match only
  `**/api/assets?**` and the bare `**/api/assets`, which leaves
  `/api/assets/<id>/content` free for specs.
- `agentTest` drives a raw `page`; besides reaching the OSS backend,
  `comfyPage`'s request-context settings seed bypasses page routes.
- The PostHog ingest host is routed because the bootstrapped project token
  makes `PostHogTelemetryProvider` call a real `posthog.init()`.
  `agentConsentTelemetryTest` captures telemetry at the desktop host bridge,
  not over the network: `main.ts` registers the host sink last when
  `window.__comfyDesktop2.Telemetry` exists, so every `useTelemetry()` call
  lands there synchronously. Cloud plus a host bridge is a real production
  configuration. The registry-to-PostHog mapping is covered by
  `PostHogTelemetryProvider.test.ts`.
- `agentHarnessSmoke.spec.ts` never composes `agentTest`, `agentPanelMocks`
  or `webSocketFixture`, because their imports register agent-route
  interceptors.

#### Seeding the canvas

- `loadIntoBootWorkflow` awaits the active workflow first, because
  `bootAgentApp` does not await the default-workflow load. A subscribe
  catch-up merges into whatever the canvas shows, so a fake host doc must
  start from the same graph the canvas holds. `seedAsComfyWorkflow` loads the
  host doc's seed into the target tab because the backend mints the host doc
  from the workflow the frontend posts; both must start with the same nodes.
- Reloading a tab restores its saved viewport, and the CI boot graph parks
  that viewport at the origin, so helpers run FitView afterwards
  (`loadIntoBootWorkflow`, `fitCanvasToGraph`).
- Specs wait for the app bridge and for startup tab restoration before
  importing a graph, because restoration can overwrite it
  (`agentAskTurnFixture`, `cmpDocumentAcceptance`).
- Binding needs the turn ack's `workflow_id`, because selecting a target does
  not bind the follower. Repros that need a doc-bound session also send
  `agent_active_tab`, as real turns do, and then complete the turn so nothing
  unwinds the binding.

#### Follower and host fixtures

- Multi-autogrow targets and spare slots are identified by input name:
  autogrow growth during `configure()` does not preserve the seed's input
  order.
- `absentWidget` is declared `forceInput` so it stays a declared but unbuilt
  widget, which the follower must still report (#24052).
- The follower renders widget values only for classes the pinned catalog
  names, so fixture catalogs list each class's real widget order
  (`LoadImage`, `Load3D` in `widgets_values` order).
- `AGENT_NODE_IDS` are fixed and outside the range the canvas allocates, as
  the applier's own mint is.
- The Load3D harness enables Vue nodes because only the Vue renderer projects
  follower edits onto the canvas, and maps `extra: null` to undefined because
  the multiplayer seed schema rejects null.
- `AgentRemoteApplyHarness` keeps chat frames and `doc_update` frames on
  separate controls (`applyOnHost`, `broadcast`) so a spec can show what the
  user sees when only one half arrives. A tool row's terminal state is the
  absence of the streaming spinner glyph.

#### Ordering barriers instead of timeouts

- The follower applies frames from one channel in order. A spec proves that a
  catch-up or echo has been applied by pushing a marker host edit after it and
  waiting for the marker to render (`pushHostOps`, `waitForPendingFrames`, and
  the marker steps in the cleared-workflow, new-chat, prompt-linking,
  multiline-echo and duplicate-widget specs).
- `subscribeCount()` rises when the fake host sends a frame, not when the
  browser applies it. `status.outcomes.applied` on the CRDT debug panel rises
  only after `projection.applyFrame`, so specs that need "applied" read that
  counter. Counter polls use `>=`, because an extra frame can overshoot an
  exact `+1` and `toBe` never recovers.
- A frame is routed only after the conversation store holds the ack's
  `message_id`; otherwise it is dropped without retry. `sendPrompt` and
  `sendTurn` wait for the user bubble or the assistant placeholder before the
  host answers, and replay frames wait until the panel has applied the turn
  ack's thread id.
- Replay sleeps loop until the recorded offset has really passed, because
  timers can fire early. `stopTurn` holds the recorded tail until the panel's
  cancel reaches the fake server, because the completed conversation is only
  reachable through that request.
- The agent panel root loads through `defineAsyncComponent`, so opening it
  costs a chunk fetch; specs assert the dock first, then the root, with a
  wider budget. The job menu's `command` is fire-and-forget, so specs wait for
  `GET /api/jobs/{id}` before asserting. `restorePanel` waits for an abandoned
  turn's `Worked...` summary to disappear, because REST hydration replaces it
  with a contentless row.
- The renderer's link map is the only surface that names link endpoints.
  Replay reads it, and painting is covered by screenshots.

#### Hold-mode host and wire envelope

A `hold` host records a client `doc_ops` batch and answers only when asked.
Releasing it produces a real echo, with the same op ids and the client's
actor, arriving late. A host write cannot stand in for one, because
`useAgentCrdtFollower` branches on that difference. `WireOpEnvelope` checks
only `op` and a non-empty `op_id`; `applyOps`'s own `validateEnvelope` stays
the judge of everything else, including deferred kinds. `HostDoc` lives in the
Playwright worker and survives `page.reload()`, so a spec that must see what a
reload sends asserts the posted turn body, not a host read.
`HostDoc.subscribeRefused` models the server refusing a subscribe (no doc
service, overload, per-session doc cap); the turn can still report success in
that case.

#### Fidelity of fake servers

The turn-lock fake server keeps its assistant row `streaming` exactly as long
as the turn it simulates. Rows orphaned by a crashed process are out of scope,
and the row id deliberately equals the turn id. Mocked history rows use the
relaxed `PersistedToolCallSummary` shape the server persists, not the wire
`ToolCallSummary`. The conversation harness's message mock serves one
`message_id`, so story specs about a turn drive that turn themselves.
`agentTemplatePlacement` uses a hand-built conversation because recording
needs a live cloud stack and placement is a frontend invariant. Recorded video
follows the viewport, so the conversation fixture uses a 2560x1440 viewport
instead of Playwright's 800px cap.

#### Reload

The multi-autogrow harness saves under an explicit name because a reload
always offers a fresh tab named "Unsaved Workflow". On reload it answers the
workflow's `sidebar-file` with 409 so persisted history does not rebind and
overwrite the deliberately corrupted file, waits for the agent gate to settle
because the panel restores its open state itself, reopens the workflow's tab
because the follower only subscribes while its bound workflow is active, and
does not wait for resubscription because a reload drops the page-session
binding by design (PR #16849).

### comfy-test recorder (`tools/test-recorder`)

#### Environment checks

- `checks/backend.ts` (`isMultiUser`): `/api/users` returns `{ users }` with
  `--multi-user` and `{ migrated }` without; `/system_stats` cannot tell them
  apart.
- `checks/devServer.ts` (`fsProbeUrl`): Vite answers 403 for `/@fs` paths
  outside its root, so requesting our own `index.html` proves the port serves
  this checkout.
- `checks/devServerUrl.ts`: the check and the recorder share `devServerUrl()`
  so a passing check cannot point somewhere the recording does not.
- `checks/engines.ts` (`satisfies`): unparseable engine ranges count as
  satisfied; guessing wrong is worse than deferring.
- `checks/models.ts`: with no checkpoints the Missing Models dialog covers the
  canvas and every recorded click fails, so the check warns.
- `checks/playwright.ts`: `playwright install --dry-run` always exits 0, so
  the browser executable path is resolved directly.

#### Process spawning (`cli/run.ts`)

`pnpm` is `pnpm.cmd` on Windows and Node ≥ 18.20 refuses to spawn a `.cmd`
without a shell, so Windows uses a shell and POSIX keeps direct exec. With a
shell Node does not quote arguments, so `quoteForCmd` quotes spaces and
cmd.exe metacharacters.

#### Dev server (`devserver/manager.ts`)

The recorder starts Vite with `--port` and `--strictPort` and no bare `--`
(Vite ignores everything after it). Unpinned Vite walks upward from 5173 and
the recorder would never probe the server it started. A running Vite that the
recorder did not start is refused for `--backend` runs, because backend and
Cloudflare Access settings live only in that process's environment and cannot
be verified over the wire. The suggested alternate port is not probed and
must not be described as free. In tests, `node:child_process` is CJS-backed
with a non-configurable namespace, so `spawn` is mocked at the module.

#### Recording (`recorder/template.ts`, `commands/record.ts`, `transform/rules.ts`)

- `storageStateKey`: custom backends key their saved session by a hash of the
  normalised origin and path, because a shared `custom` key replayed one
  host's cookies against another and caused auth redirect loops. Scheme-less
  input such as `localhost:8100` parses with an empty hostname and is treated
  as unparseable. The storage directory is created `0700` because it holds
  live session cookies.
- `recordingTarget`: the `comfyPage` fixture boots through OSS-only devtools
  APIs, so non-local targets get a bare-page template.
- The signed-in session is saved on a timer because the browser window can
  close at any time and there is no reliable close hook.
- `readMultiline` reports whether stdin survived, because Ctrl+D closes it for
  every later prompt.
- Transform rules apply top to bottom; specific `page.*` rules precede
  `replace-bare-page`. Codegen starts at the Record button, so the chosen
  workflow load is re-inserted. Codegen's `test('test', …)` title is replaced
  because `playwright/valid-title` rejects it.

#### Plan, replay and agent pass

- `runPlan` skips `runChecks` since it touches no services.
  `escapeForHandoff` escapes `<`/`>` and flattens newlines so caller text
  cannot forge handoff tags.
- `agent-replay` checks a path-like `--spec` on disk because a typo otherwise
  becomes a Playwright filter matching nothing. It does not set
  `PLAYWRIGHT_LOCAL`, which would turn video on for every run.
- `runAgentRefactor` never runs without the user's consent and allows 10
  minutes; the earlier 3-minute budget timed out on real recordings.

#### Opening the PR (`pr/gh.ts`, `pr/openPr.ts`)

- The test file is passed to pathspec negation as a repo-relative path;
  absolute paths slip past `:!<path>`.
- The PR stacks on the branch the user started from, falling back to `main`
  with a warning if that branch is not on the remote.
- Every other change is stashed before committing because the pre-commit
  vue-tsc check covers the whole `browser_tests/` project, and a stray broken
  file would fail the commit.
- `gh pr create` is called without `--fill`, which newer gh rejects alongside
  `--title`/`--body`.
- A non-TTY caller is never prompted to switch back; the recorder stays on the
  new branch.

## Consequences

- Fixture code that looks over-specified (anchored regexes, single-evaluate
  reads, extra dispatched events, trigger toggles) keeps that shape;
  simplifying it reintroduces flakes or false greens. When Playwright,
  Chromium or the named components change the behaviour described here, the
  matching helper can be simplified and this record updated.
- Broadening a route glob or reordering route registration can silently
  change which handler answers.
- Mocks follow server and SDK changes; a drift shows up as a boot hang, a 403,
  or a gate that never resolves. Agent fixture data changes with the generated
  agent contract and the follower's catalog rules; a mismatch shows up as a
  refused mock or an unrendered widget.
- Spec code that replaces `window.open`, visibility or clipboard behaves
  differently from a real browser by design; production-only behaviour of
  those APIs is not covered here.
- Agent specs use ordering barriers or applied counters, never host-side send
  counters. Changes to frame ordering, Playwright route precedence, or the
  library's envelope validation invalidate these choices. If routing stops
  requiring the ack id or reload starts rebinding, the matching waits can be
  removed.
- Agent-harness specs never run in CI. The recorder and local stack break
  when the cloud's wire format, span layout or ports change.
- comfy-test's Windows support depends on the shell path and `quoteForCmd`
  staying correct; reusing an already-running dev server for `--backend` runs
  is impossible by design.
