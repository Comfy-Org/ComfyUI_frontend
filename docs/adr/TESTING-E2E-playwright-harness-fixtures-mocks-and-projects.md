# ADR-TESTING-E2E-playwright-harness-fixtures-mocks-and-projects: Playwright Harness, Fixtures, Mocks, and Projects

Date: 2026-12-05

## Status

Accepted

## Context

The Playwright suite boots the app against mocked cloud, auth, billing and desktop-host APIs, replaces browser features that headless Chromium or network isolation cannot provide, and works around fixed behaviour of Playwright, Chromium, LiteGraph and a few UI components. The in-app agent's specs (`browser_tests/tests/agent/` and `browser_tests/fixtures/agent*`) run the real panel, CRDT follower and canvas against a fake cloud made of mocked REST routes, a routed `/ws` socket, and `HostDoc`, the real `@comfyorg/comfy-multi-player` applier running in process. The Playwright configs and the custom-node manifest tooling make scheduling and trust choices that are not visible from the config values. Each choice below looks arbitrary in the code but breaks a test or hides a bug if it is simplified. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### Fixture harness constraints

#### Routing and init scripts

- Playwright runs the most recently registered matching route handler first.
  Shared boot mocks are installed first, and helpers that must win
  (`AgentExecutionHelper`, flow-specific cloud routes) are installed after them.
- Route patterns that contain an API path must not also match source modules.
  `AssetHelper` routes `**/api/assets**`, not a broader glob, so the built
  frontend's `/assets/*.js` chunks still load. `mockSecretsBackend` anchors the
  pathname to `/api/secrets` because the dev server serves
  `src/platform/secrets/api/secretsApi.ts` under a path that contains the same
  substring, and answering it with JSON breaks the dynamic import. It uses one
  handler that branches on path and method so registration order cannot make
  `/secrets/providers` or `/secrets/:id` lose to the collection route.
- `addInitScript` only reaches navigations that have not happened yet and
  cannot be removed. Bridges the app reads at boot (desktop template inputs,
  seeded flags) are installed by the fixture before navigation; per-test seeding
  that the app reads lazily stays separate.
- `ws.ts` tracks every socket opened on a routed URL. A reconnect routes a
  second time, so a test that drops the socket must arm `nextWebSocket` before
  closing the current one and then use the new route.
- `LogsTerminalHelper.triggerReconnect` uses the resync's `subscribeLogs(true)`
  request as its sync point: once that count rises, the new socket is open.

#### Reading state without tearing

- Geometry that is compared across two elements, or against the canvas
  transform, is read in one `evaluate` call. Two CDP round trips can straddle a
  frame and compare stale values (`domWidgetAlignment`, `readNodeBoxes`).
- `readNodeBoxes` reads every node in one round trip because the layout
  helpers run inside `expect.poll`; pairwise `boundingBox()` calls are quadratic
  and slow enough to time out the poll, which reports the same failure as a real
  overlap. `overlappingNodePairs` ignores intersections of one pixel or less
  (compositor rounding on abutting boxes). `nodesOutsideViewport` requires full
  containment and reports nodes without a box.
- `domWidgetAlignment` reimplements the canvas projection instead of importing
  `useCanvasPositionConversion`, so the test cannot agree with production by
  construction.
- `NodeReference` slot positions go through `app.canvasPosToClientPos`, which
  applies the canvas element's client offset; packs such as rgthree add chrome
  above the canvas and move it off (0,0).
- `isPlaced` checks opacity and layout because Playwright treats `opacity: 0`
  as visible.
- `LegacyNodeBadgeHelper` returns a value matching neither `true` nor `false`
  until the probe has drawn, so a probe that never draws times out instead of
  satisfying `visible: false`.

#### Input that browsers or components do not support directly

- `ClipboardHelper` dispatches the app-level paste event with file
  `clipboardData`; browser clipboard APIs cannot seed arbitrary files.
- `DragDropHelper` also dispatches `dragover` on the graph canvas when the drop
  target is a Vue node overlay outside it, so LiteGraph's drag-over tracking
  stays in sync.
- `dragByIndex` overshoots past the target's far edge because DraggableList
  swaps items only when the dragged centre crosses an item's centre.
- `waitForPopup` waits for the popup's first navigation to commit; reading
  `popup.url()` earlier returns `about:blank`.
- `AgentPanel.attachmentChip` escapes quotes and backslashes itself because
  `CSS.escape` does not exist in the Node test process. It walks code points
  with `/./gsu` so the pattern holds no control-character literal.
- The search box V2 type-filter popover and the assets view-settings popover do
  not close on selection or Escape; the helpers toggle their trigger.
- `ContextMenu.clickLitegraphMenuItem` picks the most recently opened matching
  entry so a submenu item is not shadowed by its parent menu.
- `ConfirmDialog` waits only for its own root to hide; a save-as dialog may
  open immediately after it.
- The node templates import `<input type="file">` is attached to
  `document.body` by the legacy extension, so it is not scoped to the dialog.
- `renameFirstTextWidget` writes the widget label and `input.label` directly
  because the regression it covers (#13861) is in serialize/configure, not in
  the rename UI.

#### Error collection and coverage scope

- `consoleErrorCollector` also listens to `pageerror`: uncaught exceptions and
  unhandled rejections never reach `console.error`.
- `BAD_DO_NOT_DO_THIS_LegacyApiHelper` deliberately reproduces patterns
  extensions use (direct link mutation, spreading an `LLink`) to test
  compatibility with them; its lint suppressions are intended.
- `coverageSourceFilter` excludes `src/scripts/ui.ts` and `src/scripts/ui/**`,
  the legacy DOM component library kept only for extension compatibility.

### API mock data and cloud boot mocks

#### Auth and sessions

- `CloudAuthHelper` seeds Firebase's IndexedDB persistence (`firebaseLocalStorageDb`,
  keyed by `firebase:authUser:<apiKey>:<appName>`) from a same-origin page and
  stubs the securetoken and identitytoolkit APIs, because CI has no Firebase
  project and the router guard waits for `onAuthStateChanged`. Seeding must
  happen before the app's first navigation; seeding a booted page races the
  app's listener and can hang.
- Network failures are mocked by aborting the request, which the SDK maps to
  `auth/network-request-failed`, distinct from REST error bodies. Password reset
  answers success whether or not the email exists (enumeration safety), so only
  a transport failure reaches the reset error path.
- The signed-in identity (`CLOUD_SELF_EMAIL`, the `VIEWER` member) must match
  member rows, or owner and "(You)" gates do not resolve.
- `CloudWorkspaceMockHelper` drives a raw `page` because the `comfyPage`
  fixture would contact the OSS backend during setup.
- On persistent backends (Desktop server user storage) a "Duplicate username"
  400 means the user already exists and is reused.
- API-key workspace mocks answer 401 unless the request carries the stored key
  as `X-API-KEY`, so the suite fails if the client stops sending it.

#### Boot sequence

- The cloud boot chain must not throw before the URL action loaders at the end
  of `GraphCanvas` `onMounted`: settings subpaths, prompt `exec_info`, queue
  status and asset endpoints are mocked (Cloud always has assets enabled, so
  unmocked asset reads 403). The mocks answer reads only and fall back on
  writes so an unexpected write surfaces.
- The cloud build fetches `/api/features` at boot and replaces
  `window.__CONFIG__`, so flags such as `subscription_required` are served from
  that route.
- `defaultWorkspaceTokenResponse` absorbs the token call
  `teamWorkspaceStore.initialize()` makes when it auto-selects the personal
  workspace, so per-test mocks see only explicit switches. Switch helpers
  always target another workspace because `useWorkspaceSwitch` skips the
  current one.
- Live cloud billing runs report only API, navigation, mutation and websocket
  violations; an aborted off-origin read is not a failure.

#### Server feature flags

- `api.serverFeatureFlags` is filled from the websocket `feature_flags`
  handshake, which full-replaces it on every socket open; `/api/features` never
  populates it. `setServerFlags` merges once; `setServerFlagsPersistent` and
  `clearServerFlagsPersistent` reapply on every handshake;
  `seedServerFlags` hooks the `window.app` assignment for boot-time reads;
  `serveServerFlagsOnHandshake` answers the handshake itself for reads that
  happen earlier. Absent-flag tests strip the key because the backend may send
  it. The `ff:` localStorage override is dev-only.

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
  workspace; otherwise the client discards them and treats every capability as
  false. Plan grants are rounded up as the backend seeds them.
- Asset fixtures model real server states: agent videos with no preview or
  thumbnail URL; `model_type` migration states (pre-cutover without
  `loader_path`, legacy bare tags, mid-retag with both). Multi-output fixtures
  rely on the last previewable output being the card's representative and on
  names short enough to survive `truncateFilename`. Media kind `images` is
  plural to match the API.
- Cloud ingest pages `/api/workflows` by `limit`/`offset` and never sends a
  cursor. The template module decides whether a template is first-party.
  `addNodeWithDisplayName` deep-clones the donor definition so a mutator on the
  clone cannot rewrite the original.
- `pm1150AgentJob` is a synthetic representation of a comfy-cli job (prompt
  present, no `extra_pnginfo.workflow`); no captured payload exists.

### Cloud boots and browser stand-ins in specs

#### Cloud specs boot on a raw `page`

Specs that need the authenticated cloud app (billing, credits tile, member
roles, secrets, survey gate, deep links, checkout and operation recovery)
drive a raw `page` with `mockCloudBoot`/`bootCloud`-style mocks instead of the
`comfyPage` fixture, because `comfyPage` setup reaches the OSS devtools
backend. `partnerRunGate.spec.ts` deliberately carries no `@cloud` tag: cloud
run gating is subscription-driven and covered by `@cloud` specs.

#### Cloud boot must not throw before URL-action loaders run

Deep-link and recovery loaders (`?pricing=`, `?topup=`, `?assets=`,
`resumePendingPricingFlow()`) run at the tail of `GraphCanvas` `onMounted`.
A missing settings subpath, prompt `exec_info`, queue status, or asset
endpoint aborts that chain, so specs mock all of them. Cloud always enables
assets; unmocked asset endpoints answer 403 and workflow restore throws, so
one glob covers `/api/assets`, `?query`, `/seed` and `/<id>`. `window.app`
and its `extensionManager` exist before the loaders run, so specs wait on a
loader-specific signal (the stripped query parameter, or `GraphView`'s
tab-count heartbeat after `ready`) rather than on `window.app`. When two
deep links arrive together, each loader waits for its own parameter to be
stripped; otherwise a later loader reads a query an earlier one has not
cleaned and writes that parameter back into the URL.

#### Remote config comes from `/api/features`

`refreshRemoteConfig` overwrites `window.__CONFIG__` from `/api/features`, and
the `ff:` localStorage override is dev-only. Feature flags for a cloud spec
are set in the features mock, not in an init script. Flags the billing gate
reads before `window.app` exists are answered on WebSocket connect.

#### Route patterns stay narrow and ordered

A broad pattern such as `**/assets**` also matches the cloud bundle's
`/assets/*.js` and leaves the app on the splash screen; specs route only the
API paths they need. Playwright matches the most recently registered route
first, so a catch-all route is registered before specific ones. Playwright
does not route requests that follow a redirect, so the SSO IdP round trip is
observed as a fresh navigation to `return_to`. Route handlers registered as
auto fixtures run before `comfyPage`'s internal `setup()`, so the first page
load already sees them.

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

#### Browser stand-ins

- `window.open` returns a recording stand-in. Returning the live `window` would
  let the disowned-tab sequence (blank tab, null opener, assign `location`)
  navigate the test page. The stand-in follows the spec: `noopener` yields
  null, a plain open yields a handle, so the portal-return refresh stays
  armed. Hosted billing and provider pages are recorded, not loaded, because
  network isolation blocks the provider origin.
- Headless Chromium never hides a tab, so specs override visibility state and
  dispatch the events of a backgrounded tab.
- File clipboard contents cannot be seeded reliably in Playwright; paste
  tests use the direct document paste mode to exercise `usePaste`.
- Chromium's fake camera cycles frame content, so two captures differ.
- `imageCompare.spec.ts` reads the raw inline style because
  `getComputedStyle` normalises `clip-path` differently across browsers.
- `maskEditorLoadSave.spec.ts` compares the saved file fetched with
  `channel=rgb`, which strips alpha on the server and is immune to canvas
  premultiplication.

#### Deterministic fixtures

Fixed timestamps use 10:00Z so the en-US calendar date is stable across CI
time zones. Fixtures compared against a wall-clock window (the enterprise
ending notice) use dates relative to now. Subgraph resize specs pan nodes into
view instead of zoom-to-fit, because their pixel deltas assume canvas scale 1.

#### Coverage boundaries

`crossOriginSession/failureSequences.spec.ts` follows the TDD's failure
sequence ids. FS-03, FS-04, FS-05, FS-16 and FS-17 are backend races and load
cases a browser cannot observe, and have no browser case.
`promptSaveNeverSavedWorkflow.spec.ts` is a tripwire on the reachable
never-saved Save path, not a `test.fail()` repro: under real bundling the
dynamic `import('@/services/dialogService')` shares a module instance with its
static importers, so no Playwright lever can break only that call site.

### Agent browser-test harness

#### Route registration order

Playwright runs the most recently registered matching route first. A fixture that overrides a boot route therefore registers after boot (`agentExecutionFixture`, `AgentExecutionStoryHelper`, `agentNewChatTest` depending on `agentConversation`, spec-body routes in `agentDraftMatchesCanvas`, `agentFirstTurnOnUnsavedTab`, `agentSelectionWorkflowOwnership` and `agentNestedOutputSentPreview`). A route that boot must not shadow registers before boot. `objectInfo: 'server'` in `bootAgentApp` skips the boot `/api/object_info` mock, so a fixture that serves its own definitions (`agentAutogrowSpareInputFixture`, `IdCollisionHarness.boot`) becomes the only handler. Extra node definitions for a replay go through the conversation fixture's own `/object_info` payload, because a separate route is shadowed and the node silently stays unregistered. `agentPanelFixture` takes `assets` as a boot option so specs do not re-route `/api/assets` after boot. Its list routes match only `**/api/assets?**` and the bare `**/api/assets`, which leaves `/api/assets/<id>/content` free for specs.

#### Boot and isolation

`agentTest` drives a raw `page`, not `comfyPage`. `comfyPage` would reach the OSS devtools backend during setup, and its request-context settings seed bypasses page routes. The PostHog ingest host is routed because the bootstrapped project token makes `PostHogTelemetryProvider` call a real `posthog.init()`. `agentConsentTelemetryTest` captures telemetry at the desktop host bridge, not over the network. `main.ts` registers the host sink last when `window.__comfyDesktop2.Telemetry` exists, so every `useTelemetry()` call lands there synchronously. Cloud plus a host bridge is a real production configuration. The registry-to-PostHog mapping is covered by `PostHogTelemetryProvider.test.ts`. `agentHarnessSmoke.spec.ts` must never compose `agentTest`, `agentPanelMocks` or `webSocketFixture`, because their imports register agent-route interceptors. It is excluded from CI because `VITE_AGENT_STANDALONE` is fixed at build time.

#### Seeding the canvas

`loadIntoBootWorkflow` awaits the active workflow first, because `bootAgentApp` does not await the default-workflow load. A subscribe catch-up merges into whatever the canvas shows, so a fake host doc must start from the same graph the canvas holds. Reloading a tab restores its saved viewport, and the CI boot graph parks that viewport at the origin. Helpers therefore run FitView afterwards (`loadIntoBootWorkflow`, `fitCanvasToGraph`). Specs wait for the app bridge and for startup tab restoration before importing a graph, because restoration can overwrite it (`agentAskTurnFixture`, `cmpDocumentAcceptance`). Binding needs the turn ack's `workflow_id`, because selecting a target does not bind the follower. Repros that need a doc-bound session also send `agent_active_tab`, as real turns do, and then complete the turn so nothing unwinds the binding.

#### Ordering barriers instead of timeouts

The follower applies frames from one channel in order. A spec proves that a catch-up or echo has been applied by pushing a marker host edit after it and waiting for the marker to render (`pushHostOps`, `waitForPendingFrames`, and the marker steps in the cleared-workflow, new-chat, prompt-linking, multiline-echo and duplicate-widget specs). `subscribeCount()` rises when the fake host sends a frame, not when the browser applies it. `status.outcomes.applied` on the CRDT debug panel rises only after `projection.applyFrame`, so specs that need "applied" read that counter. Counter polls use `>=`, because an extra frame can overshoot an exact `+1` and `toBe` never recovers. Replay frames wait until the panel has applied the turn ack's thread id, and replay sleeps loop until the recorded offset has really passed, because timers can fire early. `stopTurn` holds the recorded tail until the panel's cancel reaches the fake server, because the completed conversation is only reachable through that request.

#### Hold-mode host and wire envelope

A `hold` host records a client `doc_ops` batch and answers only when asked. Releasing it produces a real echo, with the same op ids and the client's actor, arriving late. A host write cannot stand in for one, because `useAgentCrdtFollower` branches on that difference. `WireOpEnvelope` checks only `op` and a non-empty `op_id`. `applyOps`'s own `validateEnvelope` stays the judge of everything else, including deferred kinds. `HostDoc` lives in the Playwright worker and survives `page.reload()`. A spec that must see what a reload sends asserts the posted turn body, not a host read. `HostDoc.subscribeRefused` models the server refusing a subscribe (no doc service, overload, per-session doc cap). The turn can still report success in that case.

#### Fidelity of fake servers

The turn-lock fake server keeps its assistant row `streaming` exactly as long as the turn it simulates. Rows orphaned by a crashed process are out of scope, and the row id deliberately equals the turn id. Mocked history rows use the relaxed `PersistedToolCallSummary` shape the server persists, not the wire `ToolCallSummary`. The conversation harness's message mock serves one `message_id`, so story specs about a turn drive that turn themselves. `agentTemplatePlacement` uses a hand-built conversation because recording needs a live cloud stack and placement is a frontend invariant.

#### Playwright, browser and library behaviour

- Auto-retrying `toHaveCount(0)` and similar negative assertions pass on the first sample. Specs wait for a positive settle signal first, or wait for the positive outcome and require that wait to time out (`agentJobReopenedAsWorkflow`, `agentPanel` gate, approval recovery).
- `test.fail()` only reclassifies errors thrown after it is called, so `driveCollision` runs its setup `expect`s before callers mark the expected failure.
- A device descriptor carries `defaultBrowserType`, which Playwright rejects inside a describe group, so the mobile spec applies it at top level.
- Recorded video follows the viewport, so the conversation fixture uses a 2560x1440 viewport instead of Playwright's 800px cap.
- `fill` clears the whole ProseMirror document and deletes inline attachment atoms. Specs type text first or use `pressSequentially`.
- Chromium treats `role="button"` content as presentational, so an image inside one is not an accessible `img`. Such specs locate it by test id and check `alt`.
- `MutationObserver` reports no `childList` record when `data-node-id` is written onto an existing element, and delivers records asynchronously.
- happy-dom reports `animationName: 'none'` for the shimmer shorthand. The animation contract is asserted in a real browser with an explicit reduced-motion preference.
- reka-ui restores focus to the trigger as part of closing a menu, so focus is sampled only after the menu detaches.
- A frozen object passed to `addWidget` does not stop renames, because the widget class's own accessor wins. Tests patch the widget type.
- `reportError` writes the `errorType` to the console in every environment, so specs match it as the product's refusal signal.
- `toastErrors` is not filtered on `:visible`, so toast assertions filter by text and require visibility.
- The agent panel root loads through `defineAsyncComponent`, so opening it costs a chunk fetch. Specs assert the dock first, then the root, with a wider budget.
- The job menu's `command` is fire-and-forget, so specs wait for `GET /api/jobs/{id}` before asserting.
- Dropping a dragged link on empty canvas only disconnects once the `Comfy.LinkRelease.Action` menu is dismissed. Severance specs use the `no action` setting.
- The renderer's link map is the only surface that names link endpoints. Replay reads it, and painting is covered by screenshots.
- When `dropSocket` has no live socket yet, both waiters would resolve to the same route, so it resolves the live route first.
- `restorePanel` waits for an abandoned turn's `Worked...` summary to disappear, because REST hydration replaces it with a contentless row.
- The change tracker records a restored state only after its async graph load resolves. Undo specs settle on that state before the next keypress.

### Playwright projects and the custom-node suite

#### `playwright.chrome.config.ts`

Local runs use the system Chrome with `trace: 'retain-on-failure'` and `video: 'off'`. A viewable trace of a failed local run is the reason to use this config, and the trace already holds screenshots and DOM snapshots.

#### `playwright.config.ts`

- `_recording-session.spec.ts` is ignored unless `COMFY_TEST_RECORDING` is set: the recorder's scratch spec calls `page.pause()` and would hang the suite.
- The `agent-harness` project runs only against `scripts/dev-agent-integration.ts`. The panel's local-agent path depends on `VITE_AGENT_STANDALONE`, which is baked at build time and unset in the CI dist, so those specs are excluded from every CI project by tag.
- The `custom-nodes` project runs in its own job (`ci-tests-custom-nodes.yaml`) with `--workers=1`. The auto-run tier waits for the whole backend queue to go quiet before it measures, which a parallel shard cannot guarantee. It keeps traces on failure because a red run needs six installed packs and a live backend to reproduce.

#### Custom-node manifest (`scripts/cloud-manifest.ts`)

- Pack ids in the YAML and snapshot dirnames match only up to case and separators (`joinKeyOf`).
- `CloudExtensionSentinels` holds one boot-registered extension per pack, read from the JS Cloud serves at `/extensions/`. One sentinel proves the pack loaded; asserting the full set would fail on conditionally registered extras.
- `CloudCannotRunAlone` is calibrated from gate-run failures and kept as a sidecar so regeneration preserves it.
- The default two node sentinels are alphabetical; a curated overlay may name the workflow's own nodes instead, but they must still be registered in that environment.
- A YAML pack with no snapshot nodes is recorded in the manifest for review rather than thrown on, so it does not block every other pack's row.

#### Shard and quarantine (`tools/ci/src/customNodeShard.ts`, `customNodeQuarantine.ts`)

The workflow's install loop and the specs both read the shard's slice from `loadManifest()`; the workflow never re-derives the stripe. Quarantine removes a pack from coverage, so every source failure is rechecked against the live world and a fixed entry fails the run. Hardware exclusions cannot be rechecked on the CPU runner and are listed in the Actions summary with the GPU work needed to restore them.

## Consequences

- Fixture code that looks over-specified (anchored regexes, single-evaluate
  reads, extra dispatched events, trigger toggles) must keep that shape;
  simplifying it reintroduces flakes or false greens.
- When Playwright, Chromium or the named components change the behaviour
  described here, the matching helper can be simplified and this record
  updated.
- Mocks must follow server and SDK changes to these behaviours; a drift shows up
  as a boot hang, a 403, or a gate that never resolves.
- Prefer extending these helpers over writing per-spec auth or boot mocks.
- New cloud specs follow the raw-page boot and mock every boot endpoint;
  adding a boot request to the app requires updating the shared mocks.
- Broadening a route glob or reordering route registration can silently
  change which handler answers.
- Spec code that replaces `window.open`, visibility, or clipboard behaves
  differently from a real browser by design; production-only behaviour of
  those APIs is not covered here.
- Agent specs stay deterministic without fixed sleeps. New fixtures must respect route order and use ordering barriers or applied counters instead of host-side send counters. Changes to frame ordering, route precedence in Playwright, or the library's envelope validation invalidate these choices and need this record updated.
- The custom-node suite is slow and serial by design.
- Agent-harness specs never run in CI.
