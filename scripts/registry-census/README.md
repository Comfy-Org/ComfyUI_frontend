# Registry corpus & ecosystem matrix

A release-candidate gate that mirrors every registry pack (~5,100) and executes
the frontend JS of the ~1,900 that ship any, then reports a population verdict.
The expensive matrix runs only on same-repository `version-bump-*` and
`chore/corpus-pins` pull requests with relevant changes or 3,000 or more
changed files, on relevant pushes to `main`, and on manual dispatches. Its
aggregate check still appears on ordinary
pull requests and merge-queue candidates, but passes as not applicable after
verifying that every expensive matrix dependency was skipped.

**The corpus size and the executed count are different numbers, and the verdict
is against the executed count.** Roughly 3,100 packs ship no extension-shaped JS
and are skipped by `build_matrix.py`, so quoting the corpus size as the number of
packs tested overstates the evidence by about 2.6x. `matrix-verdict` prints both:
`packs with extension JS executed: 1945 (no-JS packs ignored: 3098)`.

Vendored from `Comfy-Org/ComfyUI_ECS_Compat_Check` (`compat/paths.py`,
`fetch_corpus.py`, `refresh_registry.py`), a private migration-phase
instrument slated for archival. Adapted here: all state lives under one
cacheable root (`CENSUS_ROOT`, default `.census/`, gitignored), and
`fetch_corpus.py` gains `--revalidate`. The upstream static idiom scan (L1)
is deliberately not vendored: its false-positive/negative rate was judged
too high to act on. Packs are measured by executing their code — the
ecosystem matrix — instead.

## The corpus

Only the executable surface is kept: `.js` / `.mjs`, plus the text assets a
module can import by relative path (`.css`, `.json`, `.svg`, capped at 256KB
each). Binary assets are staged as **empty placeholders at the same path** —
an image import resolves to a URL that is never read, so the path is all the
matrix needs. `.ts` / `.jsx` / `.tsx` / `.vue` are build inputs ComfyUI never
serves and the matrix never globs, so they are not fetched at all.

That is what makes the corpus cacheable: **~0.9GB on disk, ~0.16GB
compressed**. Keeping every asset byte put it at 6.0GB against the repo's
shared 10GB Actions budget, which evicted itself mid-run — run 31753242605
saved the entry, shard 2 restored it, and shards 1/3/4 found no corpus at
all.

## Pins — read this before wondering why a pack looks stale

`corpus.pins.json` is **checked in** and names the exact commit of each pinned
pack the matrix measures. The fetch uses those commits, not `HEAD`.

This is the difference between a useful PR signal and a liability. Tracking
pack HEADs makes every pack author a committer to this repo's CI: one of them
pushes a bug at 3am and the next unrelated PR goes red for it, and the person
who has to work that out is whoever opened it. Once pinned, a pack can only
change through a reviewed bump.

**Bumping is manual, and currently the only thing keeping the pins honest.**

- Workflow: [`update-corpus-pins.yaml`](https://github.com/Comfy-Org/ComfyUI_frontend/actions/workflows/update-corpus-pins.yaml) (`workflow_dispatch`) — resolves every
  pack, opens a PR, and summarizes what moved.
- Locally: `python3 scripts/registry-census/fetch_corpus.py --write-pins`

**A red `Custom Nodes Ecosystem Matrix test` on a pin-bump PR means the
ecosystem moved, not that the diff broke something.** That is what the bump PR
is for. Outside a pin bump or a cold rebuild of the unpinned tail, a red means
the diff. Keeping those causes apart is the whole point.

Every matrix run opens with a `pin-status` job printing the pin date, the age,
and the bump URL, and raises a `::warning::` annotation once the pins are more
than **35 days** old: the monthly bump (31 days at most) plus four days to
review its PR, so the warning means a bump was missed. It does not fail the
build — a stale-pin failure would block everyone for something nobody's PR
caused — but it is the loudest thing in the run, because a stale corpus is the one defect this instrument cannot
detect from the inside. Everything stays green while the ecosystem it claims
to measure moves on without it.

Packs registered since the last bump have no pin and track their registry ref
when a cache is built, rather than dropping out of the population. They then
stay fixed with that cache until the next cache build.

Each pack's tarball ETag and the ref actually fetched are recorded in
`corpus.lock.json`, which ships as a run artifact — that is the identity a
published figure has to be cited with, and diffing two runs' lockfiles gives
you the packs that moved between them. The artifact also carries the registry
snapshot that defines the attempted population.

## Running locally

```bash
python3 scripts/registry-census/pins.py                 # how old is the corpus
python3 scripts/registry-census/refresh_registry.py     # re-pin the registry snapshot
python3 scripts/registry-census/fetch_corpus.py         # fetch at the pinned commits
python3 scripts/registry-census/fetch_corpus.py --limit 50      # smoke test
python3 scripts/registry-census/fetch_corpus.py --write-pins    # bump the pins
python3 -m unittest discover -s scripts/registry-census         # verdict unit tests
```

**`deps:audit` cruises `src`, and `build_matrix.py` writes ~1.1GB of
third-party pack JS into the gitignored src/\_\_ecs\_matrix\_\_/ directory.** `tsconfig.json`,
`.oxfmtrc.json`, `.oxlintrc.json` and `knip.config.ts` already exclude that
path; `.dependency-cruiser.ts` does too, as of the widget-form census.
Without it, following the instructions above makes the repo unpushable with an
OOM that `--max-old-space-size` does not save.

Pure stdlib; needs `curl` and `tar` on PATH, plus `git` for `--write-pins`.

## In CI

`.github/workflows/ci-ecosystem-matrix.yaml`. An exact cache hit restores the
snapshot and corpus as-is, with no registry crawl or pack refetch. On a miss,
the workflow rebuilds the corpus and refuses to cache or measure it unless at
least 95% of pin-resolved, structurally eligible registry targets are
available. Targets the pin bump could not resolve, unsupported hosts, invalid
URLs or subdirectories, and packs outside the archive/staging budget are
recorded but do not consume that outage floor. The minimum count of five
failed targets keeps a small local `--limit` smoke run from acting like a
census.

Ordinary pull requests and merge-queue candidates do not execute the matrix,
even when they change source the matrix measures. They receive only the
successful aggregate not-applicable check. The first automatic execution after
such a change is the relevant push to `main`; release-candidate pull requests
execute it earlier.

The cache key covers the pin set plus the fetch and validation code, and
Actions caches are immutable. Main normally provides the shared entry that
PRs restore; a PR with no visible main cache can build a branch-scoped entry
for its own shards. Baseline metrics are still written only by a passing main
run and read by PRs.

Before any shard runs, `validate_corpus.py` requires the restored snapshot,
ready marker, lockfile, staged pack identities, and available-pack count to
agree. A cache without its provenance cannot produce a verdict.

## The ecosystem matrix (execution rung)

`build_matrix.py` + `matrix_runner.ts` generate one vitest spec per
JS-shipping pack and execute its real extension code against the real
frontend runtime (registration lifecycle, a user-operation battery,
serialize/reload), one JSON row per pack. The workflow runs four shards under
the legacy renderer and four under Nodes 2.0, with independent artifacts,
baselines, and verdicts. Packs with no extension JS are skipped and reported
only as a count.

### What the harness drives, and what it does not

This is the scope of every number below. `ComfyApp.setup()` non-null-asserts
five DOM elements and needs a 2D canvas context, so the real boot cannot run
under happy-dom and the lifecycle is simulated.

| extension hook                                                                                                                                         | driven                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------- |
| `init`, `addCustomNodeDefs`, `setup`                                                                                                                   | yes, in the app's order     |
| `beforeRegisterNodeDef`                                                                                                                                | yes, via `registerNodeDef`  |
| `registerCustomNodes`                                                                                                                                  | yes                         |
| `beforeLoadGraph`, `beforeConfigureGraph`, `loadedGraphNode`, `afterConfigureGraph`, `afterLoadGraph`                                                  | yes, for two workflow loads |
| `onNodeCreated`, `onSerialize`, `onConfigure`, `onConnectionsChange`                                                                                   | indirectly, via the battery |
| `beforeRegisterVueAppNodeDefs`, `refreshComboInNodes`, `onNodeOutputsUpdated`, `getCanvasMenuItems`, `getNodeMenuItems`, `getSelectionToolboxCommands` | **no**                      |

Boot runs `init` → `addCustomNodeDefs(defs)` → `registerNodeDef` →
`registerCustomNodes` → `setup` against a root graph seeded before `init`, as
`ComfyApp.setup()` does. Defs a pack adds in `addCustomNodeDefs` are not
registered; changes it makes to the battery defs are.

The battery workflow is loaded with the load and configure hooks around
`configure`. After the battery, a second load of the same workflow goes to a
new root graph where the app gives each workflow its own (`createRootGraph`),
and to the reconfigured shared root otherwise. `secondRoot` records whether
that load serialises and prompts the same as the first, so a setup-time patch
that reaches only the first workflow shows up as a mismatch on the
per-workflow arm. Canvas work (`activateRootGraph`, camera restore) is not
driven.

Errors from the hooks this boot and load sequence added (`init`,
`addCustomNodeDefs`, `setup` and the five load and configure hooks) are
recorded per hook and printed under "hook errors reported, not gated". About
one pack in nine throws in one of them, almost all in `setup` or `init`,
because the hook reaches for a real canvas, settings or the network that
happy-dom does not provide; the count was identical on both arms. Each of
these hooks also gets 10 seconds to settle: a `setup` that awaits a `<script>`
load never settles under happy-dom, which blocked the whole pack until the
300 s test timeout.

Those errors are too common for a floor, but the share of packs free of them
(counting a hook that did not settle as a failure, in any phase it is driven
in) is stable: the same packs failed on both arms and both renderers. The verdict gates
it as a delta instead: it may not drop more than 0.5 points, about 13 packs,
below the previous main baseline, so a frontend change that breaks `setup` or
`init` for a group of packs fails the verdict. Baselines saved before this
metric existed skip that delta.

## The widget-form census (telemetry rung)

`proveWidgetForm` (`src/lib/litegraph/src/widgets/widgetFormProof.ts`) gates
emitting `widgets_values_form` — a per-node declaration of which widgets
serialize and in what order. A node carrying one is addressed through that form
and consults no widget catalog on any leg, so a **wrong form is authoritative**
and silently misplaces values. It therefore proves rather than derives: emit
only where core can prove the final `widgets_values` is the array it itself
produced from `node.widgets`.

This instrument is the only thing that can give that rule a population number,
because deriving an order breaks on precisely the mutations the battery already
performs (`wSplice`, `wReorder`, `wConvert`, `wPushPojo`,
`wPushForeignClass`) — which is why the predicate checks array **identity**, not
deep equality.

**None of it gates.** A refusal is the predicate working as designed on a shape
it was built to decline, so a floor would fail the run for correct behaviour.

### Three populations. Do not quote one as another.

| channel                                 | population                                                                            | where                                |
| --------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------ |
| `registryForms` on `_registry-baseline` | every class in `object_info.shape.json`, no pack code                                 | `vitest.census.config.mts`, run once |
| `registryForms` on a pack row           | the same sweep inside that pack's process; read as a **delta** against the baseline   | opt-in pack row                      |
| `formProof` on a pack row               | the battery's standard-workflow nodes, and the pack's own `registerCustomNodes` types | every pack row                       |

```bash
# 1. the baseline: every registry class, no pack code (~8s)
CENSUS_FORMS_OUT=.census/results/rows/_registry-baseline.json \
  pnpm exec vitest run --config vitest.census.config.mts
# 2. the pack rows (opt in because the 3,857-class sweep is expensive)
MATRIX_REGISTRY_FORMS=1 MATRIX_OUT=.census/results/rows \
  pnpm exec vitest run --config vitest.matrix.config.mts
# 3. the report
python3 scripts/registry-census/census_forms.py .census/results/rows
```

### Where the node definitions come from

`object_info.shape.json` is a **node-shape projection** of a real `/object_info`
dump — 3,857 classes, 998 from core and 2,859 from 97 packs. It exists because
`matrix_runner.ts` carries six hardcoded defs for its battery, and six classes
is not a registry: without an `object_info`, every Python-defined pack node
class is invisible to the census, which is where widget-shape diversity
actually lives.

The source dump lives in `Comfy-Org/cloud`
(`services/ingest/data/object_info.json`) — the same dump the agent image bakes.
That repo is **private** and this one is **public**, and a pack-executing job
may hold no credential, so the projection is committed rather than fetched.
`object_info.pin.json` records the source commit's sha256 and the population;
`project_object_info.py` regenerates both and documents what the projection
drops (prose and presentation) and what it keeps (everything that changes a
widget). Verify a bump two ways: `--verify` for byte-reproducibility from the
pinned dump, and a digest comparison between a census run against the full dump
and one against the projection for verdict fidelity.

`object_info.fixture.json` is a seven-class slice of the projection, used so the
runner's own tests stay fast while still registering real definitions. Both test
suites assert it is byte-identical to its entries in the projection; a drifted
fixture would make every verdict measured through it a claim about a node shape
that does not exist.

### Why the census runs last, after every gated channel

When `MATRIX_REGISTRY_FORMS=1`, registering 3,857 defs runs each pack's
`beforeRegisterNodeDef` 3,857 times
instead of six. **`packs free of contained hook errors` is a gated criterion
with a measured baseline**, so folding those firings into it would move a
required gate for a reason no pull request caused. So:

- the battery still registers its own six defs, in the same place, and every
  gated channel's denominator and baseline are unchanged;
- the census registers the real projection afterwards, on a fresh graph, and
  keeps its own `hookErrors` — a finding, not a floor;
- `row.hookErrors` is read off **before** the census phase, so nothing it does
  can reach a gated channel;
- both census functions are total. An escaping throw would leave the
  write-ahead stub in place, and **stub rate is itself gated** — a telemetry
  channel must not be able to cost a row.

The cost of that placement, stated because it is a real fidelity loss: the app's
order is `addCustomNodeDefs` → `registerNodeDef` → `registerCustomNodes`, and
the census registers _after_ `registerCustomNodes`. The harness already deviates
from that order (see the hook table above); the census deviates by one step
further.

### What it costs, because it is not free

Registering 3,857 classes and instantiating each one costs **~5.3s of CPU per
pack** on top of the battery's ~1.5s — measured over the detection-proof corpus
at four workers: 16.03s user CPU for 11 packs with the 7-class fixture, 74.44s
with the full projection. At ~485 packs that is ~43 CPU-minutes added per shard.

The ordinary required matrix does not pay that cost. Per-pack registry forms run
only when a manual workflow dispatch sets `registry_forms`, or when a local run
sets `MATRIX_REGISTRY_FORMS=1`. The manual run asserts that every pack row wrote
the channel and receives a 120-minute shard budget; ordinary required runs keep
their prior 20-minute budget. A manual timeout cannot block a push or merge.
40 minutes was too short: on 2026-11-18 every shard of
[run 44250065389](https://github.com/Comfy-Org/ComfyUI_frontend/actions/runs/44250065389)
was cancelled at its 40-minute limit before writing a row.

Note also where the matrix actually executes packs: `should-run` restricts that
on pull requests to branches named `version-bump-*`, so an ordinary PR does not
execute packs and the aggregate check passes without them. The per-pack census
therefore produces its numbers only on an opted-in `workflow_dispatch` or
local run.

### The seam, and why it is faithful in both directions

`proveWidgetForm` needs the array `serialiseWidgetValues` produced **before**
the extension serialize hook, because identity is the whole proof — and core
hands that array to exactly one thing outside `LGraphNode`: the node's own
`onSerialize`, which `runExtensionSerializeHook` calls with the payload itself
(`const view = canonical`). So the runner chains one on.

- **It cannot manufacture a pass.** Post-hook identity is read from the
  _returned_ payload, so a pack hook running after ours, or a `serialize`
  override writing after `super`, still refuses.
- **It cannot manufacture a refusal.** Installing a hook does force the hook
  path for a node that would otherwise have returned early, but that path
  leaves a JSON-cloneable `widgets_values` alone: the writeback skips cloneable
  values, and the one `Object.assign` that could overwrite the field draws from
  `readExtensionFields`, which excludes every canonical field by construction.

It is a seam, not the production call site. A producer landing inside
`serializeFromStoreState` should be measured again from there.

### `coreIsLastWriter`, and the blind spot the census measures instead of hiding

`coreIsLastWriter` is a **required** option with no default, because assuming it
is how the predicate once accepted a subgraph host. The runner answers it by
comparing both serialization entry points against references taken **before**
any pack entry runs, not against the live `LGraphNode.prototype`. A pack that
reassigns `LGraphNode.prototype.serialize` therefore makes every class refuse
with `class_may_rewrite_payload` instead of reading as provable, and
`registryForms.prototypePatched` still records which entry point moved.

The predicate's identity check cannot see a hook that rewrites the core array
in place (reverses it, say). The runner snapshots the array before the hook and
treats a changed snapshot as a replaced array, so that hook refuses with
`values_replaced`.

### `SubgraphNode`

Probed through `LGraph.convertToSubgraph` with the production
`subgraph-created` → `registerNewSubgraph` listener, not the litegraph test
fixture's `TestSubgraphNode` subclass — measuring that would be measuring a
class the product never makes. Two topologies, and each records what the
verdict would have been had `coreIsLastWriter` been answered wrongly, at this
seam and at the call site the predicate's own docstring prescribed.

### PASS criteria

Applied independently by the legacy and Vue `matrix-verdict` jobs over each
renderer arm's four shards (`summarize_matrix.py`; exit 0 PASS, 1 FAIL, 2
harness/withheld):

| criterion                                 | floor     | measured baseline |
| ----------------------------------------- | --------- | ----------------- |
| entry JS loads (any entry per pack)       | >= 95%    | 97.4%             |
| entry files load clean                    | >= 91%    | 94.1%             |
| `registerNodeDef` OK                      | >= 99%    | 100%              |
| `registerCustomNodes` OK                  | >= 99%    | 100%              |
| packs free of gated hook errors           | >= 98%    | 98.9%             |
| rows complete (no hang or crash)          | >= 98%    | ~100%             |
| every operation clean (`err` OR `desync`) | >= 99%    | 99.8%             |
| entry-clean delta vs baseline             | >= -1.5pp | carried by cache  |
| new-hook-free delta vs baseline           | >= -0.5pp | carried by cache  |

All must hold. Each floor sits under the baseline so a handful of broken pack
refs cannot flip the verdict, while a frontend regression that breaks pack
integration craters them all at once; the delta gate catches gradual erosion
the absolute floors ignore.

**Withheld (exit 2), evaluated before any criterion:**

- fewer than `MATRIX_EXPECT_SHARDS` shard manifests, or a manifest/row
  identity mismatch. Every criterion is a ratio, so three of four shards
  produce a perfectly plausible number — and on PASS that partial population
  would be saved as the baseline the next run is measured against.
- fewer than 50% of packs pass the runner's self-check (the default workflow
  actually materialized: floors of 6 nodes / 6 KSampler widgets, one below
  today's 7/7 so a legitimate upstream workflow edit does not read as harness
  degradation).
- a strict majority of rows are incomplete stubs.

Incomplete stub rows (packs that hung past the test timeout or crashed the
worker) are excluded from the other criteria's denominators, but the stub
rate is itself a **gating** criterion — `rows complete >= 98%` FAILs the run.
Only a strict majority withholds it as a harness failure. Shard jobs check
harness integrity only (every built spec wrote its row; vitest's own exit
code is ignored because pack code leaks unhandled rejections).

**Telemetry, recorded but never gating:** `newTypes`, `driveTypes`,
`driveTypesOmitted`, per-op `sig` / `depr`, extension counts, no-JS skip
counts. The runner exercises up to 64 frontend-registered types per pack and
the form report states how many discovered types were driven or omitted, so
the safety cap cannot silently shrink the measured population. The report
labels these explicitly. A number that is printed is not thereby a number
that gates.

A pack can register an unbounded number of types, so `MAX_DRIVEN_TYPES_PER_PACK`
exists to cover real multi-node packs without letting one pathological pack
monopolise its shard. The cap is a measurement bound, not a correctness one:
the type-coverage line is summed over **every complete row**, including rows
whose serialization failed before the form channel fired, so an omission
recorded by a row that carries no `formNodes` still reaches the report rather
than reading as zero omissions.

Packs execute under real timers: the matrix config assigns `setupFiles`
explicitly, keeping `vitest.setup.ts` (environment globals) and dropping
the unit suite's `vitest.timer.setup.ts` fake timers that `mergeConfig`
array-concatenation would otherwise smuggle in. `vitest.census.config.mts`
assigns `include`, `exclude` and `setupFiles` after the merge for the same
reason. It collects only `scripts/registry-census/*.census.test.ts`, the glob
`vite.config.mts` excludes from the `tooling` project, so a census spec runs
under exactly one of the two configs.

### Environment

| var                            | used by            | meaning                                                        |
| ------------------------------ | ------------------ | -------------------------------------------------------------- |
| `CENSUS_ROOT`                  | all                | state root, default `.census/`                                 |
| `MATRIX_OUT`                   | runner, summarizer | directory of per-pack row JSON                                 |
| `MATRIX_PREV`                  | summarizer         | baseline metrics to compare against                            |
| `MATRIX_METRICS_OUT`           | summarizer         | where to write metrics on PASS                                 |
| `MATRIX_RUN_ID`                | summarizer         | skips the delta when the baseline is this same run             |
| `MATRIX_EXPECT_SHARDS`         | summarizer         | required manifest count; unset disables the check              |
| `MATRIX_STALE_MARKER`          | summarizer         | path to `registry-stale.json`, if present                      |
| `MATRIX_RENDERER`              | summarizer         | expected `legacy` or `vue` renderer arm                        |
| `MATRIX_VUE`                   | runner             | enables Nodes 2.0 when set to `1`                              |
| `MATRIX_REGISTRY_FORMS`        | runner             | enables the expensive per-pack registry-form sweep             |
| `MATRIX_EXPECT_REGISTRY_FORMS` | summarizer         | requires the opt-in sweep on every completed pack row          |
| `MATRIX_OBJECT_INFO`           | runner             | node defs for the census; defaults to the committed projection |
| `CENSUS_FORMS_OUT`             | baseline census    | where the `_registry-baseline` row is written                  |

## Widget form/values agreement — a measurement, not a gate

The runner records one extra thing at the `serialize` op: for every node, which
outcome the widget-form producer reaches. It rides on the serialisation
`graph.serialize()` already produced, so it adds no second `onSerialize`
dispatch — a second dispatch would change what every other channel in the row
observes.

The producer is `classifyWidgetValuesForm` in
`src/workbench/extensions/agent/crdt/widgetValuesForm.ts`, and the runner calls
it directly rather than keeping its own copy, so the census always measures the
code that ships. It declares `widgets_values_form.order` only when it can prove
the order against the post-hook serialisation (see
`docs/adr/WIDGET-SERIALIZATION-0047-agent-wire-widget-form-is-proven-not-derived.md`),
and otherwise returns a suppression reason. A node that carries a form consults
no catalogue on any leg, so a wrong form is authoritative and strictly worse
than no form. **That asymmetry is why this is a breakdown and not a pass rate**:
declining is a correct outcome, and the only defect is a form that is emitted
and disagrees.

| verdict family                            | meaning                                                                                                   |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `emitAgree*`                              | a form is emitted and agrees — the wanted outcome                                                         |
| `decline:<reason>`                        | the producer declined, with its own `WidgetFormSuppression` reason (or `virtual_node`) — safe, the gap    |
| `emitDisagree:*`                          | a form would be emitted and would be **wrong**                                                            |
| `absent` / `noNamed` / `noSerialisedNode` | the node declares no widget values, or an older shape the producer cannot consume — unmeasured, not clean |
| `decline:no_value_widgets`                | the node has no value widget for a form to order — counted with the unmeasured rows, not as a gap         |

The reporter test reads the `WidgetFormSuppression` union out of the producer,
so a reason added there without a row in `summarize_form_agreement.py` fails.

`emitAgree:positionalSkew` is telemetry rather than a defect: the positional
array disagreeing with the live value-widget count is exactly the post-hook
drift the named projection exists to survive, and an agent op sends the named
object.

Reported by `summarize_form_agreement.py`, which prints a count, the grouped
shares, a per-verdict table with pack and node-class attribution, and every
disagreeing node by name. `summarize_matrix.py` does **not** read these fields
and there is no floor on them, so nothing here can turn the release gate red.
A run whose rows carry no form telemetry reports `UNMEASURED` rather than zero
violations: a channel that stopped firing must not read as agreement.

```bash
MATRIX_OUT=matrix-rows python3 scripts/registry-census/summarize_form_agreement.py
```

In CI it is [`ci-widget-form-census.yaml`](../../.github/workflows/ci-widget-form-census.yaml),
`workflow_dispatch` only and deliberately not wired to `push`: it reuses this
corpus, cache key, pins and runner so the population matches the matrix's, and
anyone can re-run it to reproduce a published figure. Cite it with the pin age
the run's `pin-status` job printed.

## Security posture

**This is the repo's first CI job that executes third-party code by design.**
The rules are load-bearing, not incidental:

- **No secret may ever be added to a pack-executing job.** `ecosystem-matrix`
  and `matrix-detection-proof` run unreviewed code from ~1,900 repositories,
  selected from a corpus of ~5,100 by a rule any pack author can satisfy at
  will — shipping one JS file moves a pack into the executing set, so treat the
  blast radius as the whole registry.
  Adding a Slack webhook, a token, or `id-token: write` to either job hands
  that credential to every pack author in the registry. If you need to
  notify on failure, do it from a separate `workflow_run` job.
- **`persist-credentials: false`** on those jobs' checkouts, so no usable git
  credential is left on disk for pack code to find.
- **`node_cache: 'false'`** on those jobs' `setup-frontend`. `actions/setup-node`
  registers a post step that writes the pnpm store _after_ the job body has
  executed pack code, and the same lockfile-derived key is restored by
  `release-npm-types.yaml`, `publish-design-system.yaml` and
  `release-pypi-dev.yaml`, which hold `NPM_TOKEN`, `PYPI_TOKEN` and
  `id-token: write`. Opting out removes the only write path out of the job.
- **The corpus fetch holds a token; pack execution does not.** They are
  separate jobs for that reason, and `corpus` stays at `contents: read` so it
  cannot also prune caches.

**Accepted, and worth stating plainly:** pack code runs as `runner` with full
Node `fs` / `child_process` / network access. The global `fetch` guard is not
a sandbox — pack code can import `node:http` or replace globals. All packs in
a shard share one output directory. Rows carry a `pack` field and are written
under a pack-derived filename, and the verdict job checks manifest-vs-row
identity, but the instrument is **not integrity-protected against the
population it measures**. A green run is evidence about the population; it is
not evidence about any specific pack. The containment that matters is that
the runner is ephemeral and tokenless.

## Runbook

The release gate is red. In order:

1. **Exit 2 — verdict withheld.** This is a harness failure, not an ecosystem
   result. Read the banner: short population (a shard died — check the
   `_vitest-shard.log` in that shard's artifact), self-check floor (the default
   workflow stopped materializing — usually `browser_tests/assets/default.json`
   changed), or stub majority. Nothing about the ecosystem has been measured.
   Re-run; if it reproduces, it is a harness bug and blocks nothing else.
2. **Exit 1 — verdict FAIL.** Read which criterion breached, in the step
   summary. Then distinguish the two causes:
   - **The diff.** Compare against the baseline run on main. Same corpus by
     construction, so a criterion that moved is attributable to the diff.
     Fix or justify.
   - **Pack churn.** Expected on a pin-bump PR. On any other run it requires a
     cache rebuild and is limited to the not-yet-pinned tail; it is not caused
     merely by running on main. `corpus.lock.json` in the run artifact records
     each pack's ETag and ref; diff it against the last green run's to find what
     moved.
3. **`matrix-detection-proof` is red.** Treat this as more serious than a
   FAIL. It means a measurement channel stopped firing, so every _green_
   matrix run since the change is worth less than it appeared. Do not
   silence it.

**Blast radius:** the workflow reports one aggregate check named
`Custom Nodes Ecosystem Matrix test` on every pull request and merge-queue
candidate. Branch protection should require that aggregate, not the internal
legacy and Vue `matrix-verdict` jobs. On a qualifying release-candidate pull
request, a red, skipped, or cancelled dependency makes the aggregate red. On
ordinary pull requests and every merge-queue candidate, the aggregate passes
only after all expensive dependencies report skipped.

## Detection proof (counter-evidence)

`detection-proof/corpus/` is a synthetic corpus of nine poison packs, each
broken in exactly one measured way, plus three clean controls. The
`matrix-detection-proof` job runs the real matrix over it and passes only if
`verify_detection.py` sees every channel fire with its exact poison message
**and** breach the criterion it targets, AND `summarize_matrix.py` exits
FAIL. Asserting only that the combined verdict went red would certify a
channel as "fired" while it contributed nothing to the gate.

The verifier also checks the reverse mapping: every verdict criterion must
have poison counter-evidence or an explicit exemption explaining why it
cannot be driven safely end to end. The service-status, timeout, and baseline
delta criteria are exempted there and covered by verdict unit tests.

| pack                     | breaks                          | detected as                      |
| ------------------------ | ------------------------------- | -------------------------------- |
| poison-load-throw        | throws at import                | pack + entry load gates breach   |
| poison-regdef-throw      | `beforeRegisterNodeDef` throws  | `hookErrors` (app containment)   |
| poison-customnodes-throw | `registerCustomNodes` throws    | `hookErrors` (app containment)   |
| poison-op-break          | `onNodeCreated` throws          | `load`/`addNode` op errs (gated) |
| poison-serialize-throw   | `onSerialize` throws            | `serialize` op err (gated)       |
| poison-reload-loss       | restored graph drops values     | `reload` op err (gated)          |
| poison-reload-positional | drops values, no named map      | `reload` op err (gated)          |
| poison-desync            | drops a live widget's store row | signature drift (`wn`, counts)   |
| poison-foreign-widget    | erases prototype methods        | operation error (gated)          |
| poison-store-read-throw  | widget-store read throws        | operation desync (gated)         |
| clean-control            | nothing                         | fully clean row (specificity)    |
| clean-mjs-control        | nothing                         | `.mjs` entry loads (glob cover)  |
| clean-asset-control      | nothing                         | css/json import resolves         |

Insensitivity kept honest here: throwing extension hooks are CONTAINED by the
app (`extensionService` catches and logs), so they can never fail
registration — the runner records the containment signature as `hookErrors`
row data instead, and that is now gated.

## Read before citing any number

- **Pinned packs stay at their recorded commits.** The not-yet-pinned tail
  tracks registry refs when a cache is built, so two reconstructions of the
  same pin set can still differ there. `corpus.lock.json` records the exact
  ETags and refs a run measured; snapshot it with any published figure.
- **The scope is the hook table above**, not "extension compatibility".
- **A green run is evidence about the population, not about a pack.**
- The deep-execution complements are the custom-node core gate (6 packs,
  hermetic) and cloud gate (~90 packs, real backend) on the E2E suite branch.
