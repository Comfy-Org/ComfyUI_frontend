# ADR-BOOTSTRAP-DOMAIN-startup-sequence-domain: Startup sequence domain

Date: 2026-12-09

## Status

Proposed

## Context

Startup code had no owner. The phase tracer lived in
the telemetry perf folder under the `startup-tracing` record, the bootstrap
store in the generic `src/stores` folder under `app-host`, and the task yield
used by node registration in `src/utils`. The phase list in
`BOOTSTRAP_PHASES` was the only place that named the startup sequence end to
end, and nothing recorded that its names are a contract: RUM timings and
dashboards are keyed on them.

The Firefox startup work (FRONT-3314) changed registration pacing and graph
load dispatch. Each change touched code in a different folder and record, and
the question of where the new yield helper belonged had no answer.

## Decision

`src/platform/bootstrap` is the home of the `bootstrap` domain. It owns:

- the phase vocabulary (`BOOTSTRAP_PHASES`) and `bootstrapTracer`, with the
  `perfMark` primitives it uses;
- the bootstrap store, which loads i18n, settings, and workflows and runs the
  cloud auth gate;
- `yieldToBrowser`, the task yield that keeps long startup loops responsive.

The domain sits in the platform layer because platform modules such as the
extension loader and custom-node script loader record phases, and the base
layer must not depend on telemetry.

The domain record enforces deep imports. Its public entry points are
`bootstrapTracer.ts`, `bootstrapStore.ts`, and `yieldToBrowser.ts`; `perfMark`
is internal.

A startup step that needs a production timing adds a phase to
`BOOTSTRAP_PHASES`. Adding a phase is compatible; renaming or removing one
breaks RUM queries and needs the same migration as a telemetry event rename.

The composition roots stay where they are and call into the domain:

- `bootstrap.ts` and `main.ts` remain `app-host` entry modules, because
  `index.html` and the build load them by path.
- `GraphCanvas.vue` keeps the mount-time sequence, because it needs the canvas
  element and renderer imports the platform layer cannot make.
- `ComfyApp.setup` and node registration stay in `extension-runtime`, because
  they are the extension-facing lifecycle.

Workflow loads through `loadGraphData` that start after startup completes,
such as opening another workflow, are timed by
`bootstrapTracer.traceWorkflowVital` and reported as the `workflow_load` RUM
duration vital. Switching to a tab whose graph is still in memory and is
reused without reconfiguration is reported as the `workflow_switch` vital
instead, because it runs no configure and its cost has a different shape.
Both vitals time only the work inside the graph load queue, not the wait for
it. Their context always has `outcome` (`loaded`, `skipped`, or `failed`);
`node_count` counts root and subgraph nodes and is present only when the
operation produced a graph, including a background load that configures a
graph without showing it, so skipped and failed operations omit it. A switch
to a tab whose graph is in memory but cannot be reused reports a skipped
`workflow_switch` and then the `workflow_load` that reconfigures it; a tab
whose graph is no longer in memory reports only the `workflow_load`. A later load or switch is a discrete
operation inside a view, the case
[ADR-TELEMETRY-STARTUP-production-startup-telemetry](TELEMETRY-STARTUP-production-startup-telemetry.md)
reserves duration vitals for, so it adds no phase and does not reopen the
startup trace. Loads during startup stay inside `bootstrap/workflow-restore`.

Startup behavior that belongs to another domain, such as safe extension boot,
cloud identity boot, and the deployment pick, stays with that domain and
reports its phase through the tracer.

## Alternatives

- Keeping the tracer under telemetry leaves the store and the yield without a
  home; neither is telemetry.
- A `@comfyorg/bootstrap` package has no second consumer, and the store
  depends on app stores for auth, settings, and workflows.
- Moving the entry modules and the `GraphCanvas` sequence into the domain
  would change the HTML and build entry paths and put renderer imports in the
  platform layer.
- Putting `yieldToBrowser` in `src/base` fits a generic helper, but its only
  consumer is startup registration. Move it to `base` when a second domain
  needs it.

## Consequences

Startup changes now land in one folder with one record and one set of
characterization tests. Other domains import the tracer, store, and yield only
through their public files, and Fallow reports any deep import.

The sequence itself is still split across three composition roots.

Where the RUM SDK is installed (cloud builds), each workflow load after
startup emits one RUM vital, so RUM volume grows with how often users open
workflows. Local and desktop builds emit nothing, and reporting is best effort:
an error inside the RUM call drops that vital rather than failing the load. The
vital excludes the time a load spends waiting behind an earlier load in the
graph load queue.
