# ADR-PERF-BENCHMARKS-perf-spec-measurement-windows: Perf Spec Measurement Windows

Date: 2026-12-05

## Status

Accepted

## Context

Several `@perf` specs choose a measurement window that differs from the
obvious one so that their numbers stay comparable with baseline history. The
reasons were in code comments and were moved here when the repository adopted
a no-comments policy. See ADR-PERF-BENCHMARKS-performance-evidence-and-regression-framework for the overall framework.

## Decision

- The maximum zoom-out idle metric pins scale to 0.1 before measuring, although
  the production floor is now 0.01, so the metric stays comparable with its
  baseline history and captures idle frames only.
- The 80-node subgraph transition test exits the subgraph before measuring and
  records only the enter transition (`subgraph-transition-enter`). It takes one
  sample per CI invocation and returns early on repeats; its cost is dominated by mount time and each repeat
  costs about 30 seconds.
- The CPU-throttled spec (`cpuThrottledPanZoom.spec.ts`) measures pan and
  progress, not zoom. It loads the graph unthrottled and applies the throttle
  only to the measured interaction, approximating a low-end laptop.

## Consequences

Changing these windows breaks comparison with stored baselines and needs a new
baseline series. The pinned 0.1 scale does not measure behaviour below it.
