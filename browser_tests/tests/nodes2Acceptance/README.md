# Nodes 2.0 acceptance tests

These tests check Nodes 2.0 against the [Acceptance Tests for Nodes 2.0](https://app.notion.com/p/41d6d73d365081dd807ff7e3623109a8) criteria. Input and pack checks compare Litegraph (classic), as the control, with Nodes 2.0. Renderer-specific interactions exercise the same required outcome. The required value is Litegraph's. A missing or failed control yields TEST FAILED, not a Nodes 2.0 pass or fail. Classic layout checks without an independent canvas-rendering oracle are omitted; their subject-only DOM measurements cannot establish parity.

| Project                    | What it tests                                                                                                                                          | Backend                  | Time    |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------ | ------- |
| `nodes2-acceptance`        | Core node inputs: layout, values, events, states, menus                                                                                                | Core nodes, test build   | ~3 min  |
| `nodes2-acceptance-packs`  | Features of popular custom node packs that are known to break                                                                                          | Pinned packs, prod build | ~15 min |
| `nodes2-acceptance-layout` | The node types most likely to break in the popular packs: size, hidden or covered controls, clipped or missing drawing, clicks that behave differently | Pinned packs, prod build | ~20 min |
| `nodes2-acceptance-perf`   | Load, heap, typing and idle as ratios to Litegraph, and frame times while panning, dragging and zooming                                                | Core nodes, prod build   | ~9 min  |

All four run on the Classic theme, the closest match to Litegraph's metrics. None of them runs in the gating `chromium` project or in CI.

## Which packs and nodes are tested

The pinned packs (`browser_tests/fixtures/data/nodes2AcceptancePacks.json`) are the popular packs that ship frontend code, chosen by registry downloads (the top 100) and by use on Comfy Cloud (from Datadog execution logs, `browser_tests/fixtures/data/nodes2CloudNodeUsage.json`). Python-only packs are left out: their nodes use the standard widgets the `nodes2-acceptance` project already covers. A few popular Python-only packs are pinned so their most-used nodes are surveyed too.

In each pack, the layout survey picks:

1. the pack's frontend-only node types;
2. node types the pack's own scripts name, because that is how a pack's frontend code targets a node;
3. the pack's 10 most-used node types on Cloud;
4. 5 node types as a sample, when a pack's scripts name none of its nodes.

At most 60 node types per pack. Set `NODES2_LAYOUT_ALL_TYPES=1` to survey every node type instead.

## Requirements

- A local [ComfyUI](https://github.com/comfyanonymous/ComfyUI) checkout with its Python environment. Last run with ComfyUI `v0.28.0-12-gb08e6cf35`.
- `pnpm install` in this checkout.
- `git`, `curl` and `lsof`, and network access to clone the pinned packs from GitHub.
- Ports 18461, 18462, 18463, 18472 and 18482 free. Change them with the variables below; a backend will not start on a port another server already uses.

The scripts never write into the ComfyUI checkout or its Python environment. Each backend gets its own folder under `temp/nodes2-acceptance/`. The packs' extra Python modules are installed into `temp/nodes2-acceptance/packs/python-overlay` with `pip install --target`. Packs whose `__init__.py` installs software or imports hundreds of heavy nodes are replaced or patched as listed in `browser_tests/fixtures/data/nodes2AcceptancePacks.json`.

## Run everything

```bash
COMFYUI_DIR=~/ComfyUI scripts/nodes2-acceptance/run.sh
```

This takes about 45 minutes. The script:

1. Builds the test bundle (`pnpm build:test`) and a production bundle. Pack frontends import the legacy `/scripts/app.js` shims, which only the production bundle has.
2. Clones the pinned packs at their pinned commits into `temp/nodes2-acceptance/packs/custom_nodes`. A re-run reuses them.
3. Starts one ComfyUI backend for the inputs tests and one with the packs.
4. Runs the inputs project alongside the packs project, then the layout survey.
5. Stops those backends and runs the performance project on its own, so other work doesn't skew the timings.
6. Prints where the reports are and exits nonzero if any project failed.

Run only some projects, or only some tests:

```bash
NODES2_ACCEPTANCE_PROJECTS="inputs packs" COMFYUI_DIR=~/ComfyUI scripts/nodes2-acceptance/run.sh
NODES2_ACCEPTANCE_PROJECTS=layout NODES2_ACCEPTANCE_GREP=rgthree COMFYUI_DIR=~/ComfyUI scripts/nodes2-acceptance/run.sh
```

| Variable                                                                                       | Default                         | Meaning                                                                                                                                                                   |
| ---------------------------------------------------------------------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `COMFYUI_DIR`                                                                                  | required                        | The ComfyUI checkout to run                                                                                                                                               |
| `COMFYUI_PYTHON`                                                                               | `$COMFYUI_DIR/.venv/bin/python` | Its Python                                                                                                                                                                |
| `NODES2_ACCEPTANCE_PROJECTS`                                                                   | `inputs packs layout perf`      | Which projects to run                                                                                                                                                     |
| `NODES2_ACCEPTANCE_GREP`                                                                       | none                            | Passed to Playwright's `--grep`                                                                                                                                           |
| `NODES2_ACCEPTANCE_RUN`                                                                        | start time plus a unique suffix | Report folder name; give two runs the same name to put them in one folder                                                                                                 |
| `NODES2_ACCEPTANCE_VARIANT`                                                                    | none                            | Subfolder of the run, such as `main` or `inflight`                                                                                                                        |
| `NODES2_ACCEPTANCE_BUILD`                                                                      | this checkout's commit          | Label for the frontend under test, shown in the report                                                                                                                    |
| `NODES2_ACCEPTANCE_TEST_BUILD`, `NODES2_ACCEPTANCE_PROD_BUILD`                                 | build from this checkout        | Use existing builds instead, such as another checkout's                                                                                                                   |
| `NODES2_ACCEPTANCE_INPUTS_PORT`, `NODES2_ACCEPTANCE_PACKS_PORT`, `NODES2_ACCEPTANCE_PERF_PORT` | 18461, 18462, 18463             | Backend ports                                                                                                                                                             |
| `NODES2_ACCEPTANCE_LAYOUT_SHARDS`                                                              | 3                               | Layout survey backends run side by side, on the packs port plus 10, 20…                                                                                                   |
| `NODES2_ACCEPTANCE_WORK_DIR`                                                                   | `temp/nodes2-acceptance`        | Builds, backends and packs                                                                                                                                                |
| `NODES2_ACCEPTANCE_STARTUP_ATTEMPTS`                                                           | 90                              | Readiness checks, 2 s apart, before a backend counts as failed to start                                                                                                   |
| `NODES2_ACCEPTANCE_COMPAT_PACK`                                                                | none                            | Run A: a ComfyCompatibilityNodes checkout to install beside the packs                                                                                                     |
| `NODES2_ACCEPTANCE_UPSTREAM_PATCHES`                                                           | none                            | Run B: a ComfyCompatibilityNodes checkout whose `upstream.patch` files are applied to copies of the packs. Not with `NODES2_ACCEPTANCE_COMPAT_PACK`                       |
| `NODES2_ACCEPTANCE_STAGED_PATCHES`                                                             | none                            | Run B only: space-separated `<pack directory>=<patch>` pairs, applied after the upstream patch. A directory that is no pinned pack stops the run before anything is built |

## Compare two frontends

To test another frontend, such as main with some open PRs merged, build it in its own checkout:

```bash
pnpm build:test
NODE_ENV=production pnpm exec vite build --config vite.config.mts --outDir dist-prod
```

Then run the tests from this checkout against both, with one run name and a variant each:

```bash
export COMFYUI_DIR=~/ComfyUI NODES2_ACCEPTANCE_RUN=compare-inflight
NODES2_ACCEPTANCE_VARIANT=main scripts/nodes2-acceptance/run.sh
NODES2_ACCEPTANCE_VARIANT=inflight NODES2_ACCEPTANCE_BUILD="inflight $(git -C ../other rev-parse --short=10 HEAD)" \
  NODES2_ACCEPTANCE_TEST_BUILD=../other/dist/test NODES2_ACCEPTANCE_PROD_BUILD=../other/dist-prod \
  scripts/nodes2-acceptance/run.sh
```

The tests and the pinned packs come from this checkout; only the frontend under test changes.

## Run one project by hand

Start a backend, then run Playwright against it:

```bash
export COMFYUI_DIR=~/ComfyUI
pnpm exec tsx scripts/nodes2-acceptance/setupPacks.ts --backend temp/nodes2-acceptance/packs --python $COMFYUI_DIR/.venv/bin/python
NODE_ENV=production pnpm exec vite build --config vite.config.mts --outDir temp/nodes2-acceptance/dist-prod
scripts/nodes2-acceptance/serve.sh 18462 temp/nodes2-acceptance/packs temp/nodes2-acceptance/dist-prod $(cat temp/nodes2-acceptance/packs/packs.txt)
PLAYWRIGHT_TEST_URL=http://127.0.0.1:18462 PLAYWRIGHT_SETUP_API_URL=http://127.0.0.1:18462 TEST_COMFYUI_DIR=temp/nodes2-acceptance/packs \
  pnpm exec playwright test --project=nodes2-acceptance-packs --workers=1 --retries=0 \
  --reporter=line,./browser_tests/reporters/nodes2AcceptanceReporter.ts
```

`serve.sh <port> <backend folder> <frontend build> [packs...]` copies `tools/devtools` into the backend, replaces its `input` folder with the files in `browser_tests/assets/nodes2Acceptance/input`, and waits for a successful HTTP response from its child process. It rejects occupied ports and live pidfiles without stopping their processes. Failed or interrupted startup stops the child it launched. After successful startup, `kill $(cat <backend folder>/server.pid)` stops that backend. Run one worker per backend. `run.sh` starts every backend this way, so each starts from the same input files whatever earlier runs uploaded; the first layout shard restarts the packs backend once the packs project is done, so it does not see that project's uploads either.

## Reports

Every run writes to its own folder and never overwrites an earlier one. `nodes2-acceptance-report/index.html` links every run, newest first. The run index, `acceptance.html` and each `report.html` section name the frontend build and the run mode: a plain run, Run A or Run B.

```
nodes2-acceptance-report/
  index.html
  2026-11-23_132840/
    about.txt      optional description shown in the index
    acceptance.html  PASS or FAIL for Nodes 2.0: every required criterion, one row each; fix the red rows to ship
    report.html    one row per requirement in the criteria document
    layout.html    the layout survey's flagged nodes, with Litegraph and Nodes 2.0 screenshots
    data/          results per project, as JSON; the report is rebuilt from these
    layout/        survey data and screenshots
    logs/          build and Playwright output
```

`acceptance.html` opens with PASS or FAIL and a summary of every test, then one row per test, grouped by category in the acceptance criteria page's order:

- **Popular node packs:** every pack feature test, shown PASS once fixed.
- **Broken custom nodes (layout survey):** every node the baseline records as broken, always surveyed and always listed. A broken entry for a stand-in (a `type` ending in ` (Compat)`) is listed only when its pack's mode is Run A: the mode its layout data records, or the current run's when the pack has no data or no recorded mode. The node it stands in for is surveyed in every mode. FAIL while broken, PASS once fixed, SKIP once the team accepts the difference, NO RESULT if this run could not measure it. New differences appear as NO RESULT, needing triage, until they are added to the baseline.
- **Node inputs, Performance:** every required (MUST or SHOULD) criterion, passing or not, and any other test that fails.

A row blocks shipping, and is red, when a required criterion fails or has no result, or a popular custom node has a bug. Failing custom node rows show the node's Litegraph and Nodes 2.0 screenshots. Criteria the review removed, and items the GTM gate exempts, are not listed. A skip is a decision not to fix, or a fix kijai ships in KJNodes himself: to skip a custom node difference (SKIP), add `"punted": "WON'T FIX: <reason> (<who decided>, <date>)"` or `"punted": "KIJAI WILL FIX: <reason> (<who decided>, <date>)"` to its `broken` baseline entry, or the same text as `punted` on its criterion in `requirements.ts`. The page counts the two labels apart under the summary, for example "Skipped: 6 WON'T FIX, 1 KIJAI WILL FIX". Any other skip is work still to do. A punted row also shows SKIP when its test failed only through timeouts, cut-off runs or setup failures, including retries that differ only by those and a Litegraph control whose only failures are of those kinds, so none of these can make a punted row block. A missing result, a Litegraph control that failed in the test itself, or retries that disagree in the test itself still block it, even alongside a timeout.

In `report.html`:

- **PASS**: Nodes 2.0 meets the requirement.
- **FAIL**: Nodes 2.0 does not; the result column shows the measured value.
- **TEST FAILED**: required results are missing, the Litegraph control failed, a test timed out or was cut off, every failed Nodes 2.0 attempt failed in a fixture or hook rather than in the test itself, or attempts disagreed across retries or repeated runs. The row says nothing about Nodes 2.0. When each test's attempts agree, every Litegraph control passed, no result is missing, and one test in the row failed in the test itself, the row reads FAIL and lists every failing test, even if another of its tests timed out or failed in setup.

  A failed `expect` inside a fixture or hook, such as the wait for Nodes 2.0 to render the graph, counts as a failed check. The exception is the pack-load check (`expectPackLoaded`, called from `beforeEach`, step "Check the pack under test loaded"), whose failures are setup.

- **NOT TESTED**: there is no reliable test for the requirement yet; the row says why.

Criteria the acceptance review marked SKIP (not important), DON’T CARE (the difference does not matter), CHANGE (an intended Nodes 2.0 change) or DONE (behavior accepted) are left out of the results and totals and listed under **Left out by team decision** at the end. Record a decision with `decision` on the requirement in `browser_tests/reporters/nodes2Acceptance/requirements.ts`; its tests still run.

`layout.html` opens with the share of Comfy Cloud use of the surveyed nodes Litegraph could render, weighted by distinct users, that behaves the same on Nodes 2.0 as on Litegraph. Each problem is then compared with the triaged baseline in `browser_tests/fixtures/data/nodes2LayoutBaseline.json`:

- **New, needs triage**: not in the baseline. Confirm it from the screenshots, then add it as `broken` (with its ticket) or `by-design`. Use `by-design` only when users see no difference and a check proves it (the finding is a probe artifact); a difference users can see is `broken`, punted if it won't be fixed. An entry whose `type` is a stand-in, such as `mxSeed (Compat)`, applies only in Run A, where Nodes 2.0 measures that stand-in. Each pack follows the mode its layout data records; a pack with no data or no recorded mode follows the current run.
- **Still broken**: a known breakage; the ticket is shown.
- **Fixed since the baseline**: a known breakage that no longer shows. Check it, then remove the entry. In Run A a stand-in, and in Run B a patch, can hide a breakage the frontend never fixed, so confirm the fix in a plain run first.
- **Could not measure this run**: a known breakage this run had no Litegraph evidence to check, such as a draw hook whose colors other packs also paint. It still counts as a problem.
- **Could not compare**: Litegraph could not render the node, or a probe could not be made. Not a Nodes 2.0 problem; the node is left out of the usage share.
- **settle capped** (listed with Could not compare): the survey waits up to 5 s for the requests a node starts when it is placed, and a request was still open, so the measurement may have raced it. The row names the open URLs, and a known breakage on that node counts as not measured rather than fixed. The node stays in the usage share.
- **By design**: a difference accepted as intended; not counted as a problem.

Each node in `layout/data/<pack>.json` records `elapsedMs` for each renderer: the milliseconds spent creating, settling, measuring and probing it. Create and settle add up every placement, the probes' included, so they overlap probes. The same timings are appended to `layout/timing/<pack>.jsonl` as each node is surveyed, one line per node and renderer, so a pack that hits the test timeout still leaves them. Lines are only appended, so the file holds every attempt's lines, retries included, and a folder shared by two runs holds both runs' lines.

Each flag is a measurement against Litegraph:

- **Too big, Too small**: the node's size on screen differs from Litegraph's by more than half, or shrinks by more than a fifth.
- **Control hidden, Control covered**: a control Litegraph shows is missing, or another node element covers it.
- **Drawing clipped**: a canvas widget draws outside the strip Nodes 2.0 gives it.
- **Content cut off**: a widget row extends past the node's edge.
- **Node drawing missing**: the pack's node draw hook paints on Litegraph, and Nodes 2.0 never calls it and shows nothing similar there. A hook shared by most node types (the app's preview background, or a pack wrapper such as WD14-Tagger's status tag on every type) counts as the node's own only if calling it draws something, as it does when it wraps the node's own hook.
- **Error**: a page error Nodes 2.0 raises that Litegraph does not, while the node is placed, measured, probed or removed. Each node is removed, and the survey waits until it is gone from the graph and the page, before the next node's errors are collected.
- **Control does nothing, Control behaves differently**: the same click changes something on Litegraph and nothing, or something else, on Nodes 2.0. A click counts as changing something when it changes the node's widget values, properties, mode, title or slots, opens a popup, menu, dialog or page, or repaints at least 20 pixels of the node itself. A DOM widget with buttons, fields or other controls inside it is clicked at the center of each control, which the survey finds by name on both renderers, so the inset Litegraph gives DOM widgets does not move the click off the control. Pixels outside the node are not compared, so a live display just outside the node, such as the Crystools CPU and RAM bars, cannot count as a response; the saved screenshots keep a 16 px margin.

## Changing the tests

- Requirements and their tests are matched in `browser_tests/reporters/nodes2Acceptance/requirements.ts`; a requirement with no test is listed as NOT TESTED.
- To pin a pack at a new commit, change it in `nodes2AcceptancePacks.json` and run `setupPacks.ts` again.
- When a pack's upstream patch deletes one of its frontend extensions, list the extension's name in the pack's `removedByUpstreamPatch`. Run B then expects it to be absent; Run A still expects it.
- To add a pack, add its entry, then run `setupPacks.ts` with `--resolve-deps --comfyui <ComfyUI dir>`. It loads the packs with ComfyUI's start-up check, installs each missing Python module into the overlay folder, and records it in the pack's `extraPythonModules`. Read a new pack's `__init__.py` first: anything that pip-installs or writes outside the pack folder at import needs an `initStub`. Every backend also runs pip as a dry run, so a pack cannot install into ComfyUI's Python environment.
- Performance numbers depend on the machine. The ratio checks compare Nodes 2.0 with Litegraph in the same session, so they hold up across machines better than the frame-time limits do.
- The manual perf project fails on either ratio or absolute-frame assertions. A future ratio-only CI gate must invoke `playwright test performance.ratios.spec.ts --project=nodes2-acceptance-perf`; collect `performance.frames.spec.ts` separately as report-only evidence rather than using the whole project's exit status.
- An external `NODES2_ACCEPTANCE_REPORT_DIR` gets its own `index.html` beside its reports; the default run index only lists reports inside its own root. Grouped sections retain their build and completion time. Results from another build remain visible as historical evidence but are excluded from current totals.
