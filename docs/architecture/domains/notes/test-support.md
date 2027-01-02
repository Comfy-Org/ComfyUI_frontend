# Shared test infrastructure notes

Constraints that code in the `test-support` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Vitest configuration

- `CRITICAL_COVERAGE_GLOB` in `vite.config.mts` is one brace glob so Vitest aggregates all critical directories into one thresholds bucket instead of one per glob.
- `AGENT_PANEL_COVERAGE_THRESHOLDS` sit about three points under the measured coverage of `src/workbench/extensions/agent` (measured 2026-10-22: 95.88 % statements, 91.70 % branches, 96.69 % functions, 97.51 % lines), roughly one large untested file of headroom; re-measure when the panel changes substantially.
- The Vitest config throws if the agent panel root directory moves, so the agent coverage bucket cannot silently match zero files.
- `TZ` is pinned to UTC, as in CI, so date assertions do not depend on the contributor's timezone.
- `vitest.setup.ts` sets `__USE_PROD_CONFIG__` to false, so build-time fallbacks that switch on it resolve to their staging values in unit tests (for example the staging Turnstile sitekey).
- `vitest.setup.ts` stubs `Path2D`, which happy-dom does not implement, with the spied `StubPath2D`, and stubs `globalThis.Worker` for `extendable-media-recorder`, which the audio upload extension imports.
- The root Vitest config sets `mockReset: true`, which also clears mock implementations between tests, so a suite that needs a mock's return value re-attaches it in `beforeEach`.
- A test that sets an environment variable restores an originally unset one with `delete`, because assigning `undefined` to `process.env` stores the string `'undefined'`.
- Vitest fixtures must destructure their first argument, so a fixture with no dependencies (the shared `pinia` fixture in `src/testing/pinia.ts`) takes `{}` under an `eslint/no-empty-pattern` suppression.

## Unit network guard

- The fetch guard rejects only absolute http(s) URLs; other schemes such as `data:` reach the real fetch.
- With happy-dom subresource loading disabled, an element such as `<script src>` errors synchronously; any asynchronous behaviour there means scripts are reaching the network again. Code that depends on fetching subresources cannot be unit-tested as is.
- The guard tests in `src/vitestSetup.test.ts` stay, and any new happy-dom loading path is checked against the guard.
- `respondToFetch` (`@comfyorg/test-utils/fetch`) layers routes on the shared `fetch` mock from `vitest.network.setup.ts`: the newest route is checked first, unmatched requests fall through to earlier routes and finally the guard, and the handler runs per call so each call can build a fresh `Response`.

## Unit test doubles and happy-dom limits

- Mocks capture and never re-implement: a stub such as the `attachDocOpMinter` mock records its `deps` only, because copying the real body (for example the doc-bound probe registration) lets tests pass against the copy while the real code breaks; that behaviour is tested against the real function in `docOpMinter.test.ts`.
- A mocked `uuid.v4` returns increasing values, so a cached id shows up as a repeat.
- Drag events are hand-built: happy-dom aliases `DragEvent` to `Event`, drops the `dataTransfer` init, and its `DataTransfer.types` lists item MIME types instead of the browser's `Files` marker. A drag handler that reads only `clientX` and `clientY` is driven with a `MouseEvent` of type `dragover`.
- Tests cancel `target="_blank"` anchor navigation in the capture phase and let the click propagate, because happy-dom loads the page in a detached frame with its own fetcher that bypasses the network guard and any `window.open` spy.
- happy-dom reports `animationName: 'none'` for the shimmer shorthand, so the animation contract is asserted in Playwright with an explicit reduced-motion preference.
- `import.meta.url` is not a file URL under Vitest, so tests that read fixtures from disk (such as the agent recording loader test) resolve from `process.cwd()`.
- billing-web view tests use the scripted `BillingClient` in `apps/billing-web/src/test/fakeBillingClient.ts`, because the hosted surfaces only project what the composables expose and `@comfyorg/account-ui` covers the composables against a real core; the fake publishes the operations a command or recovery produces to lifecycle subscribers as the real lifecycle does.
- `useSubscriptionOperationView`'s workspace-scoping case runs on the SDK rail only, because `billingOperationStore`'s legacy predicates (`isSettingUp`, `subscriptionActionOperation`) filter by workspace inside computeds over its `operations` map, so a legacy row would assert the value it assigned; the store's own suite covers them.
- The workflow templates catalogue is GCS-hosted and not vendored, so `insert_workflow` tests build literal graphs representative of it.
- happy-dom ships `BroadcastChannel` with a null `navigator.locks`, so cross-tab feature detection (`crossTabRefresh`) treats either gap as absent.
- THREE's `Material.needsUpdate` is a write-only setter that reads back undefined, so tests assert the observable change, such as the swapped `map`, not the flag.
- Fake timers are installed before mounting a component that schedules a timer during mount; a timer scheduled before `vi.useFakeTimers()` runs on the real clock and escapes a later `advanceTimersByTimeAsync` drain.
- A stub canvas handed to the canvas store, or a workflow a store looks up by identity, is wrapped in `markRaw`, because the canvas store holds the canvas in a `shallowRef` and the execution store keys workflow status by workflow object; a reactive proxy breaks identity lookups and `instanceof` filtering.
- A custom axios adapter in a test rejects non-2xx responses itself with a real `AxiosError`, because axios applies `validateStatus` only inside its built-in adapters.
- A test mock of `@sentry/vue` provides `isEnabled`: `reportError` probes it to find a live sink, and when the probe throws it logs the failure and reports nothing.
- To assert listener teardown, `addEventListener` is spied without a mock implementation, because a mocked implementation registers nothing and the teardown assertion passes vacuously.
- happy-dom reports a constant `performance.measure()` duration, so tests read phase containment from `performance.mark` order, not from durations.
- Floating UI computes no placement under happy-dom, so coachmark card placement is checked by the Playwright tour spec; `useCoachmarkTarget` unit tests assert only which candidate is anchored and its lifecycle.
- happy-dom Storage does not route instance calls through `Storage.prototype` spies, so a test that makes `localStorage.getItem` throw spies on the `window.localStorage` instance; where instance spies also miss calls, as for every `sessionStorage.setItem`, the test replaces the storage object with `vi.stubGlobal`.
- `LazyImage` waits on an IntersectionObserver that never fires in happy-dom, so component tests stub it with the `img` it eventually renders.
- `setCanvasVisible` fakes the `offsetParent` and offset sizes a rendered or hidden canvas reports, because happy-dom has no layout.
- `createMockLGraphNodeWithArrayBoundingRect` returns a real `LGraphNode`, for tests that call position methods such as `updateArea` or depend on the real `boundingRect`; `createMockLGraphNode` is the lightweight partial.
- `createUnnormalisableModelErrorFixture` runs the real missing-model scan and lift pipeline, so a spec that module-mocks `graphTraversalUtil` stubs `getExecutionIdByNode` itself.
- The `useUrlActionLoaders` tests use a real memory-history router, because several assertions are the URL the reader is left on and only the real router resolves and merges a query as the app does.
- The node-text locale test uses `KSampler`, because the shipped zh bundle translates both its `display_name` and `description` without vue-i18n syntax, so a message compile failure cannot pass for a translated value.
- `mergeCustomNodesI18n` also merges into the vue-i18n messages of loaded locales, which a later call does not undo, so a test relying on a custom-node translation uses a node name no other test resolves.
- Object URL retain counts live in a module-level map in `objectUrlUtil`, so each test that creates blob URLs mints unique URLs or counts leak between tests.

## Account and billing unit fixtures

- The shared account-core fixtures (`sessionFakes.ts`, `billingTestFixtures.ts`) hold only the contract every suite uses; a suite keeps its own payloads and the session transitions it drives.
- The billing `SessionFake` implements only `getSnapshot` and `subscribe`, the two members a reader may reach for; every other member is undefined at runtime so a reader reaching past them fails its test.
- The scope fence, shared request and publish rules every billing reader inherits from `createScopedReader` are proved once in `scopedReader.test.ts`, and each reader's suite proves only what it adds; skeleton-only behaviour (dispose guard, request sharing and release) is proved with one reader standing in for all.
- `ENUMERATION_ORACLE` in `@comfyorg/account-core/testing` is the account-enumeration wording (CWE-204) host auth copy is asserted never to match; it lives in one place so host suites cannot drift.
- `createFakeWebSessionEndpoint` serves ingest's session routes as the real endpoint does: POST with a bearer proof signs the user in, DELETE and revoke-all leave the cookie revoked, and revoke-all serves only the cookie path, which needs the CSRF token and `X-Comfy-Client`.
- The Turnstile script tests route `createElement`, `querySelector` and `appendChild` through a fake script, because a real external script fails asynchronously in the DOM environment and `load` could not be driven deterministically.
- `stubAccountIdentityPort` spies `firebaseIdentity.onUserChanged` so the session client's construction-time subscription does not make the identity's lazy auth resolver reach `firebase/app`; it runs after the suite's `firebase/auth` stubs and before the first `useWorkspaceAuthStore()`.
- `replayIdentityPort` replays the current user on a microtask by default because Firebase resolves persistence before its first auth-state emission; its `'sync'` mode only proves behaviour that does not depend on that timing.
- The account-ui billing harness runs the real billing core (readers, lifecycle, commands) over a scripted transport, so composable tests exercise the shipped API; its `SAVED_CARDS` puts the default card second, so picking the default cannot pass by picking the first.

## Litegraph test harness (`src/lib/litegraph/test/`)

- Fixture node types are registered: without them `createNode` returns null, every node takes the error branch and `serialize()` echoes the input, so no node assertion can fail. Round-trip helpers assert no node has `has_errors`, and an unregistered interior node reloads as a placeholder with no widgets, so reload tests that assert widget state register their interior type.
- Entities are compared whole, not by id or count, because ids survive regressions that drop inputs, outputs, widget values, titles, `parentId`, `linkIds` or `pos`.
- Tests guard against vacuous comparisons: assert the "before" collection is non-empty, add groups to fixtures that ship `groups: []`, and assert nesting preconditions before asserting absence.
- Property tests of an id allocator also assert the partition invariant and cross-call uniqueness directly; comparing against random samples alone passes a constant or repeating allocator.
- A fixture graph gets a real id, because `configure` promotes the zero UUID of a bare `new LGraph()` to a fresh one and changes graph identity on the first restore.
- Helpers that create a `SubgraphNode` without `add()` reserve its id in `parentGraph.state.lastNodeId`, so a later `add()` does not mint a duplicate.
- Bulk-added nodes use `skipComputeOrder: true` followed by one `updateExecutionOrder()`, as `LGraph.configure` does; per-node recomputation is O(n²) and skipping the final call leaves the new nodes out of the execution order.
- A failed-configure fixture uses a reroute whose link does not exist; a completed load discards it, so its presence marks how far the load got.
- Vitest `toBe` uses `Object.is`, so `-0` and `0` differ; take `Math.abs` before a modulo check on negative values.
- `legacyMenuCompat` diffs menu items by reference using a set, so base menu items are cached objects and unchanged items compare equal.
- `createTestSubgraph` never registers the subgraph on the root graph, and `serialize()` emits only definitions in `graph.subgraphs`, so fixtures add it there. A node built with `new` has no `type` (only `createNode` stamps it), and `@comfyorg/comfy-multi-player` drops nodes whose serialized `type` is empty.
- Compound-undo tests call `serialize()` and `configure()` on one `LGraph` instead of driving `ChangeTracker`, because that is the pair `ChangeTracker` uses and reaching it would mock away graph behaviour. They record current behaviour, not a spec.
- Widget-label reload tests use `reloadSerializedGraph`: `new LGraph().configure(graph.serialize())` takes the source graph's id, and `widgetValueStore` (keyed `graphId:nodeId:name`) hands back live state, so the test passes without reading the JSON.
- `LGraphCanvas.clipboard.test.ts` covers paste-time behaviour; `LGraphCanvas.subgraphPasteDelete.test.ts` covers later deletions and asserts both deletion orders separately, because an order-dependent bug is invisible to a one-order test.
- In `__fixtures__/testExtensions.ts` the `LGraph` fixtures are built per test from a fresh clone, while the serialised-graph fixtures are cloned once at module load and shared by every test, so a test that mutates one clones it first. Litegraph singletons can still carry global state between tests.

## Clean-room extension fixtures

- Extension compatibility fixtures such as `rgthreeLifecycleCompatFixture` are clean-room models built from the extension's observable public behaviour and contain no copied extension code, so they carry no third-party licence obligations; reviewers reject fixtures that copy extension source.
- The devtools `ComparerWidget` (`tools/devtools/web/comparerWidget.js`) models rgthree-comfy's image comparer widget.

## Storybook snapshots

- Only story exports are snapshotted, so a component that must stay legible in the light theme has a light story export (`globals: { theme: 'light' }`); the toolbar theme global alone gets no visual coverage.
- A story that needs a seeded Pinia store seeds it from a decorator component's `setup()`, where the app's Pinia is injected; a story `beforeEach` runs before any component and has no active Pinia.

## Playwright routing and init scripts

- Page routes beat context routes; within one scope Playwright runs the newest matching route first, so shared boot mocks and catch-all routes register first and helpers that must win (`AgentExecutionHelper`, flow-specific cloud routes) register after them; a same-scope route registered before the boot mocks answers only requests no boot route matches or that a matching boot route passes on with `route.fallback()`. `bootAgentApp` navigates before it returns, so overriding a `mockAgentBoot` route means registering it in `beforeNavigate`, which runs after those mocks and before navigation, or disabling that boot route (`objectInfo: 'server'`).
- Route patterns stay narrow: a broad `**/assets**` also matches the built bundle's `/assets/*.js` and leaves the app on the splash screen, so `AssetHelper` routes `**/api/assets**` and specs route only the API paths they need.
- `mockSecretsBackend` anchors the pathname to `/api/secrets`, because the dev server serves `src/platform/secrets/api/secretsApi.ts` under a path with the same substring and answering it with JSON breaks the dynamic import. It uses one handler branching on path and method so registration order cannot make `/secrets/providers` or `/secrets/:id` lose to the collection route.
- Playwright does not route requests that follow a redirect, so the SSO IdP round trip is observed as a fresh navigation to `return_to`.
- `addInitScript` reaches only future navigations and cannot be removed, so bridges the app reads at boot (desktop template inputs, seeded flags) are installed by the fixture before navigation, while per-test seeding the app reads lazily stays separate.
- Route mocks registered as auto fixtures run before `comfyPage.setup()`; cloud-only UI also needs the `@cloud` tag.
- `workflow.reloadAndWaitForApp()` keeps localStorage drafts and the subgraph URL hash across a reload; `ComfyPage.setup()` loses both.
- `ws.ts` tracks every socket opened on a routed URL and a reconnect routes a second time, so a test that drops the socket arms `nextWebSocket` before closing the current one. When `dropSocket` has no live socket yet it resolves the live route first, because both waiters would otherwise resolve to the same route.
- `LogsTerminalHelper.triggerReconnect` uses the resync's `subscribeLogs(true)` request as its sync point: once that count rises, the new socket is open.

## Playwright reads and assertions

- Geometry compared across two elements, or against the canvas transform, is read in one `evaluate` call, because two CDP round trips can straddle a frame (`domWidgetAlignment`, `readNodeBoxes`).
- `readNodeBoxes` reads every node in one round trip because the layout helpers run inside `expect.poll` and pairwise `boundingBox()` calls are slow enough to time out the poll, which reports the same failure as a real overlap.
- `overlappingNodePairs` ignores intersections of one pixel or less (compositor rounding on abutting boxes); `nodesOutsideViewport` requires full containment and reports nodes without a box.
- `domWidgetAlignment` reimplements the canvas projection instead of importing `useCanvasPositionConversion`, so the test cannot agree with production by construction.
- `NodeReference` slot positions go through `app.canvasPosToClientPos`, which applies the canvas element's client offset; packs such as rgthree add chrome above the canvas and move it off (0,0).
- `isPlaced` checks opacity and layout because Playwright treats `opacity: 0` as visible.
- `LegacyNodeBadgeHelper` returns a value matching neither `true` nor `false` until the probe has drawn, so a probe that never draws times out instead of satisfying `visible: false`.
- Auto-retrying negative assertions such as `toHaveCount(0)` pass on the first sample, so specs wait for a positive settle signal first, or wait for the positive outcome and require that wait to time out; a request recorder expecting zero requests likewise means something only after the tab has settled.
- `toBeHidden()` sees only the final state, so a dialog that flashes is caught by `trackElementFlash` or `trackDialogFlash` installed before navigation.
- A slot that lost its link renders like one never linked, and a wrong re-target still paints a wire, so rewiring is asserted from the link graph; autogrow expectations come from the live graph (`readAutogrowInputGroup`), not fixture contents, because shared fixtures grow.
- `BaseDialog` without a testid falls back to `[role="dialog"]`, which matches every stacked dialog, so callers pass a testid when another dialog can be open.
- `test.fail()` only reclassifies errors thrown after it is called, so setup `expect`s run before callers mark the expected failure (`driveCollision`).

## Playwright input workarounds

- Canvas clicks go through `page.mouse` at page-absolute coordinates (`canvasOps.toAbsolute`, `mouseClickAt`), because Vue DOM overlays above `<canvas>` fail Playwright's actionability check on the canvas locator.
- `fitToViewInstant` lives outside the shared `ComfyPage` fixture so default interactions stay user-oriented.
- App-mode number widgets put the editable field in the last `<input>` (`ScrubableNumberInput` and slider plus number input alike), so helpers target `input.last()`.
- `ClipboardHelper` dispatches the app-level paste event with file `clipboardData`, because file clipboard contents cannot be seeded reliably; paste tests use the direct document paste mode to exercise `usePaste`.
- `DragDropHelper` also dispatches `dragover` on the graph canvas when the drop target is a Vue node overlay outside it, so LiteGraph's drag-over tracking stays in sync.
- `dragByIndex` overshoots past the target's far edge because DraggableList swaps items only when the dragged centre crosses an item's centre.
- `waitForPopup` waits for the popup's first navigation to commit; reading `popup.url()` earlier returns `about:blank`.
- `AgentPanel.attachmentChip` escapes quotes and backslashes itself because `CSS.escape` does not exist in the Node test process, and walks code points with `/./gsu` so the pattern holds no control-character literal.
- The search box V2 type-filter popover and the assets view-settings popover do not close on selection or Escape, so their helpers toggle the trigger.
- `ContextMenu.clickLitegraphMenuItem` picks the most recently opened matching entry so a submenu item is not shadowed by its parent menu.
- `ConfirmDialog` waits only for its own root to hide, because a save-as dialog may open immediately after it.
- The node templates import `<input type="file">` is attached to `document.body` by the legacy extension, so it is not scoped to the dialog.
- `renameFirstTextWidget` writes the widget label and `input.label` directly because the regression it covers (#13861) is in serialize/configure, not in the rename UI.
- `fill` clears the whole ProseMirror document and deletes inline attachment atoms, so specs type text first or use `pressSequentially`.
- Dropping a dragged link on empty canvas disconnects only once the `Comfy.LinkRelease.Action` menu is dismissed, so severance specs use the `no action` setting.
- reka-ui restores focus to the trigger while closing a menu, so focus is sampled only after the menu detaches.
- Chromium treats `role="button"` content as presentational, so an image inside one is located by test id and its `alt` checked rather than queried as an `img`.
- `MutationObserver` reports no `childList` record when `data-node-id` is written onto an existing element, and delivers records asynchronously.
- A frozen object passed to `addWidget` does not stop renames because the widget class's own accessor wins, so tests patch the widget type.
- The change tracker records a restored state only after its async graph load resolves, so undo specs settle on that state before the next keypress.

## Playwright error collection and coverage scope

- `consoleErrorCollector` listens to both `console` and `pageerror`, because uncaught exceptions and unhandled rejections never reach `console.error` while Vue's default `errorHandler` sends render throws only to `console.error`.
- `reportError` writes the `errorType` to the console in every environment, so specs match it as the product's refusal signal.
- `toastErrors` is not filtered on `:visible`, so toast assertions filter by text and require visibility.
- `BAD_DO_NOT_DO_THIS_LegacyApiHelper` deliberately reproduces extension patterns (direct link mutation, spreading an `LLink`) to test compatibility with them; its lint suppressions are intended.
- `coverageSourceFilter` patterns are first-match-wins with a trailing `**/*` include; it excludes `src/scripts/ui.ts` and `src/scripts/ui/**`, the legacy DOM component library kept only for extension compatibility.

## Cloud boot mocks

- Cloud always enables assets and unmocked asset reads answer 403, which makes workflow restore throw, so one glob covers `/api/assets`, `?query`, `/seed` and `/<id>`.
- `window.app` and its `extensionManager` exist before the URL-action loaders run, so specs wait on a loader-specific signal (the stripped query parameter, or `GraphView`'s tab-count heartbeat after `ready`) rather than on `window.app`.
- When two deep links arrive together, each loader waits for its own parameter to be stripped; otherwise a later loader reads a query an earlier one has not cleaned and writes that parameter back into the URL.
- `refreshRemoteConfig` replaces `window.__CONFIG__` from `/api/features`, so remote-config flags such as `subscription_required` are set in the features mock, not in an init script; the `ff:` localStorage override is dev-only.
- `api.serverFeatureFlags` is filled only from the websocket `feature_flags` handshake, which full-replaces it on every socket open. `setServerFlags` merges once, `setServerFlagsPersistent`/`clearServerFlagsPersistent` reapply on every handshake, `seedServerFlags` hooks the `window.app` assignment, and `serveServerFlagsOnHandshake` answers the handshake itself for earlier reads such as the billing gate's.
- Absent-flag tests strip the key because the backend may send it.
- Cloud boots that open dialogs seed `Comfy.TutorialCompleted: true`, or the new-user template browser overlay intercepts clicks.
- The hosted billing-web origin is baked in at build time through `VITE_BILLING_WEB_URL`; a local build without it falls back to the provider page for `billing_web`.
- `partnerRunGate.spec.ts` deliberately carries no `@cloud` tag, because cloud run gating is subscription-driven and covered by `@cloud` specs.

## Cloud auth and workspace mocks

- `CloudAuthHelper` seeds Firebase's IndexedDB persistence (`firebaseLocalStorageDb`, keyed by `firebase:authUser:<apiKey>:<appName>`) from a same-origin page and stubs the securetoken and identitytoolkit APIs, because CI has no Firebase project and the router guard waits for `onAuthStateChanged`. Seeding (`cloudAuth.mockAuth()`) happens before the first navigation, so before `comfyPage.setup()`; seeding a booted page races the listener and can hang.
- Auth network failures are mocked by aborting the request, which the SDK maps to `auth/network-request-failed`; password reset answers success whether or not the email exists, so only a transport failure reaches the reset error path.
- Local sign-in specs boot through `localSignedOutFixture`, because the `@auth` fixture fires `/api/workspaces` before `beforeEach` can mock it.
- The signed-in identity (`CLOUD_SELF_EMAIL`, the `VIEWER` member) matches member rows, or owner and "(You)" gates do not resolve.
- On persistent backends (Desktop server user storage) a "Duplicate username" 400 means the user already exists and is reused.
- API-key workspace mocks answer 401 unless the request carries the stored key as `X-API-KEY`, so the suite fails if the client stops sending it.
- `defaultWorkspaceTokenResponse` absorbs the token call `teamWorkspaceStore.initialize()` makes when it auto-selects the personal workspace, so per-test mocks see only explicit switches; switch helpers target another workspace because `useWorkspaceSwitch` skips the current one.
- A `?workspace=` switch reloads from `onMounted` before `ready` and before the loading overlay hides, so switching scenarios finish a normal boot, then `page.goto` the link and wait for the reload's own `load` event; using `comfyPage`'s `initialUrl` races its post-boot `setServerFlagsPersistent`.
- Live cloud billing runs report only API, navigation, mutation and websocket violations; an aborted off-origin read is not a failure.
- The ComfyUI test backend has no SPA fallback and serves file responses for arbitrary paths, so specs load `/` and navigate client-side; sign-out's `/cloud/login` is answered with an empty page or the app shell, and the consent SPA is served only at `/cloud/oauth/consent`.

## E2E host bridges and fixture data

- Host error reports are read from the desktop bridge because Sentry is not initialized in E2E and Datadog RUM is gated on a comfy.org hostname.
- The template-input host reports an admitted download immediately; the renderer relies on that to know a file is taken before anything judges it missing.
- Node definitions for autogrow and Seedance reference nodes are injected into `object_info` so specs do not depend on the pinned backend shipping them.
- Billing capability fixtures carry `resolved_for.workspace_id` matching the active workspace, or the client discards them and treats every capability as false; plan grants are rounded up as the backend seeds them.
- Asset fixtures model real server states: agent videos with no preview or thumbnail URL, and `model_type` migration states (pre-cutover without `loader_path`, legacy bare tags, mid-retag with both). Media kind `images` is plural to match the API.
- Multi-output asset fixtures rely on the last previewable output being the card's representative and on names short enough to survive `truncateFilename`.
- Cloud ingest pages `/api/workflows` by `limit`/`offset` and never sends a cursor; the template module, not the fixture, decides whether a template is first-party.
- Missing-model fixture URLs are metadata for the missing-model UI and are never downloaded; the fake file is removed through `cleanup_fake_model` so the backend reports it missing.
- Multi-subgraph scenarios load premade fixtures rather than running "Convert to Subgraph" at runtime.
- History mocks go through `jobsRoutes.mockJobsScenario`, which matches `maxHistoryItems` (64); the bare 200 default never does.
- `addNodeWithDisplayName` deep-clones the donor definition so a mutator on the clone cannot rewrite the original.
- `pm1150AgentJob` is a synthetic comfy-cli job (prompt present, no `extra_pnginfo.workflow`); no captured payload exists.
- Fixed timestamps use 10:00Z so the en-US calendar date is stable across CI time zones; fixtures compared against a wall-clock window (the enterprise ending notice) use dates relative to now.
- Subgraph resize specs pan nodes into view instead of zoom-to-fit, because their pixel deltas assume canvas scale 1.

## Browser stand-ins

- `window.open` returns a recording stand-in, because the live `window` would let the disowned-tab sequence (blank tab, null opener, assign `location`) navigate the test page. It follows the spec: `noopener` yields null and a plain open yields a handle, so the portal-return refresh stays armed.
- Hosted billing and provider pages are recorded, not loaded, because network isolation blocks the provider origin; production-only behaviour of replaced `window.open`, visibility and clipboard APIs is not covered.
- Headless Chromium never hides a tab, so specs override visibility state and dispatch the events of a backgrounded tab.
- Chromium's fake camera cycles frame content, so two captures differ.
- `imageCompare.spec.ts` reads the raw inline style because `getComputedStyle` normalises `clip-path` differently across browsers.
- `maskEditorLoadSave.spec.ts` compares the saved file fetched with `channel=rgb`, which strips alpha on the server and is immune to canvas premultiplication.
- A device descriptor carries `defaultBrowserType`, which Playwright rejects inside a describe group, so the mobile spec applies it at top level.

## E2E coverage boundaries

- `crossOriginSession/failureSequences.spec.ts` follows the TDD's failure sequence ids; FS-03, FS-04, FS-05, FS-16 and FS-17 are backend races and load cases a browser cannot observe and have no browser case.
- Per-rule password marking is unit-tested in account-ui `PasswordRules.test.ts`; E2E asserts only that submit stays blocked.
- OAuth popup failures stay unit-level in `useAuthActions.test.ts`, because Firebase's popup resolver loads a real Google script that `networkIsolationFixture` blocks.
- `assetDeleteClearsLoadImage.spec.ts` runs in the cloud project, because input-asset deletion is gated on `isCloud`.
- `promptSaveNeverSavedWorkflow.spec.ts` is a tripwire on the reachable never-saved Save path, not a `test.fail()` repro: under real bundling the dynamic `import('@/services/dialogService')` shares a module instance with its static importers, so no Playwright lever can break only that call site.

## Playwright configs

- `playwright.chrome.config.ts` uses the system Chrome with `trace: 'retain-on-failure'` and `video: 'off'`, because a viewable trace of a failed local run is its purpose and the trace already holds screenshots and DOM snapshots.
- `playwright.config.ts` ignores `_recording-session.spec.ts` unless `COMFY_TEST_RECORDING` is set, because the recorder's scratch spec calls `page.pause()` and would hang the suite.
- `userSelectView.spec.ts` needs the backend launched with `--multi-user`.
- `tests/seed.spec.ts` is the bootstrap the Planner, Generator and Healer agents copy, so it stays minimal.
- The `agent-harness` project runs only against `scripts/dev-agent-integration.ts`, because the panel's local-agent path depends on `VITE_AGENT_STANDALONE`, which is baked at build time and unset in the CI dist.

## Perf spec measurement windows

- The maximum zoom-out idle metric pins scale to 0.1 although the production floor is 0.01, so it stays comparable with its baseline history and captures idle frames only; it does not measure behaviour below 0.1.
- The 80-node subgraph transition test exits the subgraph before measuring and records only `subgraph-transition-enter`; its cost is dominated by mount time and each repeat costs about 30 seconds, so it takes one sample per CI invocation and returns early on repeats. This is an advisory-lane exception to the repetition requirement of ADR-PERF-BENCHMARKS-performance-evidence-and-regression-framework.
- `cpuThrottledPanZoom.spec.ts` measures pan and progress, not zoom, and loads the graph unthrottled, applying the throttle only to the measured interaction to approximate a low-end laptop.
- Changing any of these windows breaks comparison with stored baselines and starts a new baseline series.

## Billing-web mocked E2E (`apps/billing-web/e2e`)

- The suite runs a static production build, as a preview deployment does, with its own deployment variables instead of a local `.env`, and never touches Cloud, Firebase or Stripe; live coverage is ADR-TESTING-BILLING-real-cloud-checkout-tests.
- Every spec targets the `test` Cloud family, with the Firebase config served from the mocked `/api/features` and a fake publishable key so the embedded checkout mounts. Default scenarios set no `payment_method_configuration_id`, so no request passes the "payment form isn't available" gate unless a spec fakes `js.stripe.com`.
- The mocked Cloud refuses unlisted requests, sends real CORS headers and answers preflights first; it answers only operation ids a spec scripted or a command issued, so an id the app invented cannot poll its way to a settled payment; `billing_web_checkout_ui` is answered only on an authenticated `/features` read, as Cloud does.
- Playwright's Chromium auto-fulfils CORS preflights for routed requests, so the suite cannot catch a Cloud allow-list gap such as a missing `Idempotency-Key` in `Access-Control-Allow-Headers`; that and bfcache regressions need live or manual coverage.
- Playwright's Chromium disables the back-forward cache, so restores are simulated by dispatching `pageshow` with `persisted: true`.
- The fast-backoff deadline sits above the 8 s poll backoff cap and well below the 30 s parked cadence, and changes with the poll timing constants.

## Agent conversation recorder (`scripts/agentConversation*.ts`)

- `scripts/agentConversationAssemble.ts` is the pure half: the boundary schemas and every gate a recording must clear, with no network, socket or disk access; the capture scripts do the I/O.
- psql returns a JSON column as an object, a string or NULL, so `zJsonColumn` accepts all three.
- `appliedOps` reads the CRDT-on op echo or the CRDT-off ack summary and ignores bare count keys, because read tools also return them; the wire envelope is stripped and the replay mints its own.
- `checkTurnAgreement` requires exactly one terminal frame and one parent audit row per tool call, matching on tool and outcome as well as id, because set equality would hide a duplicated frame or row; `buildResponse` relies on these checks and does not repeat them.
- `checkDraft` compares the cached draft, the only witness that applied ops reached the document, with the replay's projection on every node's class, widget values and link, structurally because a JSON column may reorder keys; subgraph interiors and layout are outside this guarantee.
- In the Langfuse source only the turn span carries thread and turn ids; children find their turn through `parentObservationId`, and `gen_ai.operation.name = invoke_agent` marks the turn span rather than the engine's launch span (cloud `loop/host.go`).
- Langfuse never sees the socket's tab frame, so one is synthesised because the assembler binds through it; Langfuse credentials are never logged or written to an artifact.
- The live recorder accepts socket frames without a `data` object, unlike the replay union; `readRows` raises the buffer to 64 MiB because a draft plus tool results exceeds Node's 1 MiB default; redis-cli off a TTY prints envelopes one line at a time.
- The first recorded turn only seeds the workflow and is not recorded.

## Local agent stack (`scripts/dev-agent-*`)

- The Temporal UI port is the gRPC port plus 1000, as in the cloud's dev server; the doc host defaults to 8096 beside the cloud stack's 8095 and Temporal's 7233.
- Record mode uses fixed user and workspace ids so reruns seed nothing new and the printed recorder command is stable; the seed statement contains only module constants.
- Postgres and Redis are checked with a TCP connect, and Temporal is polled because it binds a moment after starting.
- A catalog is always written because `AGENT_CRDT_MODE=on` fails closed without one, and `AGENT_TASK_QUEUE` stays at its default so the agent's own worker serves it.
- The supervisor treats any watched child exiting, even with code 0, as a failure.

## Agent E2E contract mocks and recordings

- `AdmissionTypeFor` transcribes the 402 to `PAYMENT_REQUIRED` and 503 to `SERVICE_UNAVAILABLE` mapping because the generated `AgentPostMessageErrors` maps both to one type; a new admission status maps to `never`, so a mock using it fails.
- `AgentAdmissionDenialMock` intersects the generated type instead of using `Omit`, so `message` and `reason` keep their generated types.
- `zWorkflowJson` validates the guaranteed fields and passes the rest through, because `WorkflowJSON` and `WorkflowNode` declare index signatures.
- `missingValue` checks the projection as JSON, because the persisted draft is that JSON and a value JSON cannot carry never reached the document.
- `conversations/repro/` fixtures are synthesized, and `listRecordedConversations()` excludes them.
- Links in expected panel output that are rebased onto the page's API base are written as `{apiBase}`.

## Agent E2E routes and boot

- Agent fixtures that override a boot route register after boot (`agentExecutionFixture`, `AgentExecutionStoryHelper`, `agentNewChatTest` depending on `agentConversation`, and spec-body routes in `agentDraftMatchesCanvas`, `agentFirstTurnOnUnsavedTab`, `agentSelectionWorkflowOwnership`, `agentNestedOutputSentPreview`).
- `objectInfo: 'server'` in `bootAgentApp` skips the boot `/api/object_info` mock (which otherwise serves an empty catalog), so a fixture that serves its own definitions (`agentAutogrowSpareInputFixture`, `IdCollisionHarness.boot`) is the only handler; extra node definitions for a replay go through the conversation fixture's own `/object_info` payload, because a separate route is shadowed and the node silently stays unregistered.
- `agentPanelFixture` takes `assets` as a boot option so specs do not re-route `/api/assets` after boot; its list routes match only `**/api/assets?**` and the bare `**/api/assets`, leaving `/api/assets/<id>/content` free for specs.
- The PostHog ingest host is routed because the bootstrapped project token makes `PostHogTelemetryProvider` call a real `posthog.init()`.
- `agentConsentTelemetryTest` captures telemetry at the desktop host bridge, because `main.ts` registers the host sink last when `window.__comfyDesktop2.Telemetry` exists and every `useTelemetry()` call lands there synchronously; cloud plus a host bridge is a real production configuration, and the registry-to-PostHog mapping is covered by `PostHogTelemetryProvider.test.ts`.
- `agentHarnessSmoke.spec.ts` never composes `agentTest`, `agentPanelMocks` or `webSocketFixture`, because their imports register agent-route interceptors.

## Agent E2E canvas seeding and fixtures

- `loadIntoBootWorkflow` awaits the active workflow first because `bootAgentApp` does not await the default-workflow load; a subscribe catch-up merges into whatever the canvas shows, so a fake host doc starts from the same graph the canvas holds.
- `seedAsComfyWorkflow` loads the host doc's seed into the target tab because the backend mints the host doc from the workflow the frontend posts.
- Reloading a tab restores its saved viewport and the CI boot graph parks it at the origin, so `loadIntoBootWorkflow` and `fitCanvasToGraph` run FitView afterwards.
- Specs wait for the app bridge and startup tab restoration before importing a graph, because restoration can overwrite it (`agentAskTurnFixture`, `cmpDocumentAcceptance`).
- Binding needs the turn ack's `workflow_id` because selecting a target does not bind the follower; repros needing a doc-bound session also send `agent_active_tab` and complete the turn so nothing unwinds the binding.
- Multi-autogrow targets and spare slots are identified by input name, because autogrow growth during `configure()` does not preserve the seed's input order.
- `absentWidget` is declared `forceInput` so it stays a declared but unbuilt widget, which the follower must still report (#24052).
- The follower renders widget values only for classes the pinned catalog names, so fixture catalogs list each class's real widget order (`LoadImage`, `Load3D` in `widgets_values` order).
- `agentTurnLockFixture` keeps the ask's workflow name unexported because it appears three times as text; specs assert on `approvalWorkflowLink`.
- `AgentPanel.composer` matches either of two locale placeholders (`AGENT_COMPOSER_LABEL`), because the composer's accessible name switches between them.
- `AGENT_NODE_IDS` are fixed and outside the range the canvas allocates, as the applier's own mint is.
- The Load3D harness enables Vue nodes because only the Vue renderer projects follower edits onto the canvas, and maps `extra: null` to undefined because the multiplayer seed schema rejects null.
- `AgentRemoteApplyHarness` keeps chat frames and `doc_update` frames on separate controls (`applyOnHost`, `broadcast`) so a spec can show what the user sees when only one half arrives; a tool row's terminal state is the absence of the streaming spinner glyph.

## Agent E2E ordering

- A spec proves a catch-up or echo was applied by pushing a marker host edit after it and waiting for the marker to render (`pushHostOps`, `waitForPendingFrames`), because the follower applies one channel's frames in order.
- `subscribeCount()` rises when the fake host sends a frame, not when the browser applies it; specs needing "applied" read `status.outcomes.applied` on the CRDT debug panel, which rises only after `projection.applyFrame`. Counter polls use `>=` because an extra frame can overshoot an exact `+1`.
- A frame is routed only after the conversation store holds the ack's `message_id`, or it is dropped without retry, so `sendPrompt` and `sendTurn` wait for the user bubble or assistant placeholder and replay frames wait until the panel has applied the turn ack's thread id.
- `replayTiming: 'recorded'` is used when a positive control needs a node to mount between two recorded ops.
- Replay sleeps loop until the recorded offset has really passed, because timers can fire early.
- `stopTurn` holds the recorded tail until the panel's cancel reaches the fake server, because the completed conversation is reachable only through that request.
- The agent panel root loads through `defineAsyncComponent`, so specs assert the dock first, then the root, with a wider budget.
- The job menu's `command` is fire-and-forget, so specs wait for `GET /api/jobs/{id}` before asserting.
- `restorePanel` waits for an abandoned turn's `Worked...` summary to disappear, because REST hydration replaces it with a contentless row.
- The renderer's link map is the only surface naming link endpoints, so replay reads it and painting is covered by screenshots.

## Agent E2E host and fake servers

- A `hold` host records a client `doc_ops` batch and answers only when asked, producing a real late echo with the same op ids and the client's actor; a host write cannot stand in because `useAgentCrdtFollower` branches on that difference.
- `WireOpEnvelope` checks only `op` and a non-empty `op_id`; `applyOps`'s own `validateEnvelope` stays the judge of everything else, including deferred kinds.
- `HostDoc` lives in the Playwright worker and survives `page.reload()`, so a spec that must see what a reload sends asserts the posted turn body, not a host read.
- `HostDoc.subscribeRefused` models the server refusing a subscribe (no doc service, overload, per-session doc cap); the turn can still report success then.
- The turn-lock fake server keeps its assistant row `streaming` exactly as long as the simulated turn; crash-orphaned rows are out of scope and the row id deliberately equals the turn id.
- Mocked history rows use the relaxed `PersistedToolCallSummary` shape the server persists, not the wire `ToolCallSummary`.
- The conversation harness's message mock serves one `message_id`, so story specs about a turn drive that turn themselves.
- `agentTemplatePlacement` uses a hand-built conversation because recording needs a live cloud stack and placement is a frontend invariant.
- Recorded video follows the viewport, so the conversation fixture uses a 2560x1440 viewport instead of Playwright's 800px cap.
- The multi-autogrow harness saves under an explicit name because a reload always offers a fresh "Unsaved Workflow" tab. On reload it answers the workflow's `sidebar-file` with 409 so persisted history does not overwrite the deliberately corrupted file, waits for the agent gate to settle, reopens the workflow's tab because the follower subscribes only while its bound workflow is active, and does not wait for resubscription because a reload drops the page-session binding by design (PR #16849).

## comfy-test recorder (`tools/test-recorder`)

- `checks/backend.ts` (`isMultiUser`) reads `/api/users`, which returns `{ users }` with `--multi-user` and `{ migrated }` without; `/system_stats` cannot tell them apart.
- `checks/devServer.ts` (`fsProbeUrl`) requests our own `index.html` through `/@fs`, because Vite answers 403 for paths outside its root, so success proves the port serves this checkout.
- The check and the recorder share `devServerUrl()` so a passing check cannot point somewhere the recording does not.
- `checks/engines.ts` (`satisfies`) treats unparseable engine ranges as satisfied; guessing wrong is worse than deferring.
- `checks/models.ts` warns when there are no checkpoints, because the Missing Models dialog then covers the canvas and every recorded click fails; it passes as optional when its request fails, because the backend check already reports an unreachable server.
- `AGENT_CLI_ADAPTERS` is listed in preference order, and `detectAgentClis` keeps that order when more than one CLI is installed.
- `hasAccessServiceToken` reads the same `DEV_SERVER_CF_ACCESS_CLIENT_ID` and `DEV_SERVER_CF_ACCESS_CLIENT_SECRET` pair as the dev-server proxy in `build/cloudflareAccess.ts`, so the two change together.
- `checks/playwright.ts` resolves the browser executable path directly because `playwright install --dry-run` always exits 0.
- `cli/run.ts` spawns through a shell on Windows, because `pnpm` is `pnpm.cmd` and Node ≥ 18.20 refuses to spawn a `.cmd` without one; POSIX keeps direct exec. With a shell Node does not quote arguments, so `quoteForCmd` quotes spaces and cmd.exe metacharacters.
- `devserver/manager.ts` starts Vite with `--port` and `--strictPort` and no bare `--` (Vite ignores everything after it), because unpinned Vite walks upward from 5173 and the recorder would never probe the server it started.
- A running Vite the recorder did not start is refused for `--backend` runs, because backend and Cloudflare Access settings live only in that process's environment and cannot be verified over the wire. The suggested alternate port is not probed and is never described as free.
- In recorder tests `node:child_process` is CJS-backed with a non-configurable namespace, so `spawn` is mocked at the module.
- `storageStateKey` keys a custom backend's saved session by a hash of the normalised origin and path, because a shared `custom` key replayed one host's cookies against another and caused auth redirect loops. Scheme-less input such as `localhost:8100` is treated as unparseable, and the storage directory is created `0700` because it holds live session cookies.
- `recordingTarget` gives non-local targets a bare-page template, because the `comfyPage` fixture boots through OSS-only devtools APIs.
- The signed-in session is saved on a timer because the browser window can close at any time and there is no reliable close hook.
- `readMultiline` reports whether stdin survived, because Ctrl+D closes it for every later prompt.
- Transform rules apply top to bottom with specific `page.*` rules before `replace-bare-page`; the chosen workflow load is re-inserted because codegen starts at the Record button, and codegen's `test('test', …)` title is replaced because `playwright/valid-title` rejects it.
- `runPlan` skips `runChecks` since it touches no services, and `escapeForHandoff` escapes `<`/`>` and flattens newlines so caller text cannot forge handoff tags.
- `agent-replay` checks a path-like `--spec` on disk because a typo would otherwise become a Playwright filter matching nothing, and does not set `PLAYWRIGHT_LOCAL`, which would turn video on for every run.
- `runAgentRefactor` never runs without the user's consent and allows 10 minutes; a 3-minute budget timed out on real recordings.
- `pr/gh.ts` passes the test file to pathspec negation as a repo-relative path, because absolute paths slip past `:!<path>`.
- The PR stacks on the branch the user started from, falling back to `main` with a warning if that branch is not on the remote.
- Every other change is stashed before committing, because the pre-commit vue-tsc check covers the whole `browser_tests/` project and a stray broken file would fail the commit.
- `gh pr create` is called without `--fill`, which newer gh rejects alongside `--title`/`--body`.
- A non-TTY caller is never prompted to switch back; the recorder stays on the new branch.

## Custom-node suite harness (`browser_tests/fixtures/customNode/`, `tests/customNodes`)

- `pack` in the manifest is a plain path segment because CI installs into `custom_nodes/<pack>` and attribution keys on that directory via `python_module`; `repo` is non-empty and `pin` a full 40-character SHA so failures happen at load, not mid-clone.
- `expectedNodes` use runtime `class_type`/`object_info` keys, not Python class names.
- Stale `AUTOGROW_CASES` entries fail on every shard; whether a shard runs the pack is a separate question.
- `typePairing` records slots it cannot address (`unknownSlots`, `unknownShapes`) and fails on them, so a schema change cannot shrink the corpus.
- Type-pairing `orphans` are a corpus health signal, not a failure.
- `connectivityExpectations` lists packs too small to pair with themselves by exact node count; a pack that grows past it must leave the list.
- `loadPackProfiles` returning null fails in compare mode, and `comparePackProfiles` reports missing files, new nodes, removed nodes and drifted deltas.
- The pack list (`core` or `cloud`) and the backend under test (`local` or `cloud`) are separate settings; `localExpectations` records nodes a local backend serves that Cloud disables, never applies against Cloud, and nodes are not disabled locally to imitate Cloud.
- `packIdentity` reports what a pack is pinned to in any form: a git commit for core rows, `owner/repo@sha` or registry `id@version` for cloud rows.
- Pack-specific expectations apply only where the pack is installed; elsewhere the core sweep still runs and the absence is reported, never faked as pass or fail. A shard judges only expectation keys whose node types it has, so full coverage requires every shard to run.
- Expectation keys split the slot name from the right because node types contain dots.
- The `custom-nodes` project runs in its own job (`ci-tests-custom-nodes.yaml`) with `--workers=1`, because the auto-run tier waits for the whole backend queue to go quiet, and keeps traces on failure because a red run needs six installed packs and a live backend to reproduce.
- Curated run workflows need the backend started with `--cache-none`, or repeat runs classify as PARTIAL.
- `trackSubmittedPrompts` records this page's prompt ids and `drainBackendToIdle` cancels and waits only for those, in `afterEach` while the page is open, because backends are shared by workers and CI runs. It refuses to run without the ledger, waits for in-flight response parsing first, and repeats cancellation because a pending entry can be promoted to running between read and delete.
- `waitForQueueQuiet` waits for other clients' work without cancelling it.
- The suite restores a pre-seeded blank draft instead of the default graph, whose model references error on a model-less backend, and keeps every error surface enabled.
- A run is green only when every user-visible error surface (`errorSurfaces`) is empty at the readiness boundary; the harness self-check and positive controls force an execution error to prove the error-overlay selectors and the `pageerror` listener still detect failures.
- `LocalDesktopTarget` captures the `/prompt` response itself because `app.queuePrompt` swallows a rejection and returns false; the status decides attribution. The `executing` event carries a bare node-id string while other events carry objects.
- `executedNodesFrom` counts `executing` and `execution_cached`, because counting only the first makes the verdict depend on cache temperature; `executed` is excluded because it replays for cached nodes without naming them. `outputsByNode` proves data reached each output node.
- In auto-run classification `forceInput` makes an input a socket in every form, combos included; transformed (V2) defs carry combos as `'COMBO'` with options in the opts object, and no static option list (empty or `remote`) is classified with empty model scans.
- A union socket is wireable when one member is synthesizable, and the member, not the union string, is recorded for the chain builder; `SYNTH_PRODUCERS` entries count only when the live backend registers the producer. Each prompt holds independent chains so one bad node fails a batch, not the tier.
- Pairing mirrors `LiteGraph.isValidConnection` (wildcards match, case insensitive, comma unions) while the live sweep still connects through the real validator. Wildcard slots are excluded because a wildcard link proves reachability, not type interop.
- Combo slots pair only on an identical option set compared as exact strings, because the validator compares only the string `COMBO`; combos with unknown options never pair. Output names mirror production (`output_name[i] || output_<i>`, uncoerced).
- `planPairs` picks one deterministic partner per slot; the full cross product is opt-in.
- `WIDGET_ONLY_ON_INSTANCE` covers inputs a pack's JS rebuilt as widget-only controls (rgthree `Seed.seed`), and the sweep fails unless the call site declares it applicable; an input missing as both slot and widget still fails.
- The connectivity breadth sweep runs under one renderer because graph-API link creation, `isValidConnection` and serialize/configure are renderer-independent; the curated drag test covers pointer wiring under both renderers.
- The drag pass uses the first planned pair whose slots materialise, addresses slot dots by key to avoid shared-label ambiguity, and anchors on `ImageBatch`'s second IMAGE input so a fallback to the first compatible slot is detected.
- Round-trip comparisons index positional `widgets_values` by serialized widgets only (`serialize !== false`). When a pack swaps between array and name-keyed record forms both sides are keyed by widget name, only an array/record pair is reshaped (never array versus absent), and the reshaped record drops frontend-only widgets.
- Allowed value drift is listed by exact serialized index per mechanism; unlisted indices stay strict.
- Interaction profiles store sorted shape deltas, not absolute shapes, so def changes from a pin bump do not churn baselines and reordering alone is not drift; `INTERACTION_UNSTABLE_NODES` gets entries only from observed instability, keyed by mechanism.
- Interaction-profile results include `NO_PRODUCER` (no model-free source for the input type), `NO_INPUTS` and `SAME_AS_FIRST`; the `disconnect` delta is measured against the connected shape.
- Output hashes cover PNG IDAT chunks only, because ComfyUI embeds the prompt as text metadata. File refs collapse to their extension (plus the pixel hash for PNG), because filenames carry run counters and video containers embed timestamps; sibling keys are kept, and a value is a file ref only with `type` or `subfolder`.
- A hash baseline file records the core and run that created it; adding or replacing a workflow keeps that `recordedAt`, so it does not identify the run behind each workflow's hashes.
- `recordObservedHashes` reads, merges and writes the baseline on disk because Playwright restarts the worker after each failing record test.
- `unallowlistedErrors` is the only enforcement point of the curated console gates, so its unit tests pin it directly.
- Allowlisted console errors are scoped to the owning pack, case-folded by pack key (some backends lower-case the install dirname), and matched by mechanism rather than class name. Connectivity-tier entries apply only in that tier, deterministic ones require observation, and in the cross-pack sweep an error is ledgered only by a pack whose nodes are in the sweep.
- Prompt-execution errors and `/api/prompt` resource failures seen by the mount, persistence and wiring tiers are filtered as strays from a previous tier; the executing tiers still assert on them, and visible error surfaces are asserted separately.
- Third-party pack bugs recorded in the ledger are candidates for upstream reports, not frontend fixes.
- Core smoke uses a core-only, model-free workflow, because the bundled default template references models a scoped backend lacks.
- Backend registration does not prove a pack's frontend JS loaded, so the regression tier asserts the pack's boot-registered extensions arrived in the browser.
- Curated workflows must contain every expected node type before running; display sinks whose `executed` event carries a ui payload prove data arrived (console-only sinks get execution-completed proof only), and failure messages surface either the `ExecutionError` or the `VALIDATION_FAIL` node errors.
- The dynamic-input tier asserts connect grows and disconnect shrinks because autogrow lives in pack JS (`onConnectionsChange`), not `object_info`. Both drag and programmatic connect run because they use different pipelines and Impact's handler inspects the call stack; disconnect runs programmatically only.
- The dynamic-input tier runs both renderers and asserts on rendered rows, because a Vue reactivity gap can grow the graph-side array without rendering the row; one curated node per mechanism, and the link lands on the last input so hit-test fallback is surfaced.

## Custom-node coverage declarations

- The custom-node manifest (`browser_tests/fixtures/customNode/manifest.ts`) requires every coverage field explicitly: `expectedExtensions` (an empty array is a deliberate declaration), `expectedNodeCount` exact in both directions, `cannotRunAlone` asserted both ways, validated `tiers`, and a reviewed `unjoinedYamlPacks` record, because the all-nodes tiers derive their corpus from the live backend and a pack that registers fewer nodes, or whose JS silently fails to load, would shrink coverage while CI stays green. Inferring expectations from the live backend makes a broken pack look like a smaller healthy one.
- Every custom-node ledger and expectation is a two-way guard: a recorded failing pair, a required console-error entry (`requiredStartupId`, `requiredConnectivityId`) or a quarantine entry that no longer reproduces fails the run as stale, because one-way lower bounds let quietly gained nodes and stale entries hide fixed bugs and drift. Conditional console-error entries (neither id) are not checked and are pruned by review. Slots the classifier cannot address fail rather than being skipped.
- Cloud custom-node manifest rows come from `pnpm gen:cloud-manifest <object-info-snapshot.json>`.
- Adding a pack or bumping a pin means filling and recalibrating every manifest field by hand; ledgers and baselines shrink only with evidence, and growth is reviewed.

## Agent spec replay

- Agent browser specs run the real panel, CRDT follower and canvas against a fake cloud: mocked REST routes, a routed `/ws` socket, and `HostDoc`, the real `@comfyorg/comfy-multi-player` applier running in the Playwright worker, because a live cloud agent stack is non-deterministic and unavailable in CI and a stub host drifts from the applier's validation without failing.
- Agent turn content comes from conversations recorded against the live cloud agent (`scripts/agentConversation*.ts`), not hand-written frames, so replays carry production wire shapes.
- A recording that fails the assembler's gates (one terminal frame and one audit row per tool call, a cached draft that matches the replay's own projection) is refused, and a bad recording is re-recorded, never repaired.
- Expected panel output is written explicitly per recording, so the replay never predicts production rendering.
- Agent specs prove ordering with barriers (a marker host edit, the follower's applied counter), not timeouts or host-side send counters; changes to frame ordering, Playwright route precedence or the library's envelope validation invalidate the barriers.
- Recordings and the local agent stack (`scripts/dev-agent-*`) break when the cloud's wire format, span layout or ports change; the fix is a new recording.

## Cloud and agent spec boot

- Cloud-app specs (billing, credits, member roles, secrets, survey gate, deep links, checkout recovery) and agent specs (`agentTest`) drive a raw Playwright `page` booted by shared mocks (`mockCloudBoot`/`bootCloud`, `bootAgentApp`, `CloudAuthHelper`, `CloudWorkspaceMockHelper`), not `comfyPage`, because `comfyPage` setup reaches the OSS devtools backend and its request-context settings seed bypasses page routes, so a cloud spec on it would talk to a backend Cloud does not have and could not mock its own settings. A cloud mode for `comfyPage` would sit on the same devtools backend and settings-file seeding.
- The shared boot mocks own every request the cloud boot makes before the URL-action loaders at the tail of `GraphCanvas` `onMounted` (settings subpaths, prompt `exec_info`, queue status, assets, `/api/features`, Firebase persistence), because per-spec boot mocks miss endpoints and a missed boot endpoint aborts the loader chain silently.
- The shared boot mocks do not all fall back on writes: `mockCloudBootRoutes` fulfils `**/api/settings` and `**/api/userdata**` for every method, so a write to those paths is absorbed, and a spec that must observe a write routes it itself after boot.
- Adding a boot request to the cloud app requires updating the shared mocks, or cloud specs hang on the splash screen or fail with a 403; mock drift from server or SDK behaviour shows up as a boot hang or a gate that never resolves.
