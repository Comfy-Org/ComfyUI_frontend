# ADR-CRDT-DEVTOOLS-crdt-debug-panel-and-merge-lab: CRDT Debug Panel and Merge Lab

Date: 2026-12-05

## Status

Accepted

## Context

`CrdtDevPanel`, `mergeScenarios`, and `mergeTrace` give testers a view of CRDT behaviour. Their design choices were recorded in code comments. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

- **Layout**: the panel is a flex sibling above the composer, not an overlay (an overlay covered the submit button). The outer wrapper has `max-h-1/2` and `min-h-0` and is not `shrink-0`; both were needed to stop it pushing the composer out.
- **Strings** are script-side, kept out of `src/locales` so the dev tool never enters the translation surface.
- **Identifiers** are collected per field with separate try/catch so one failing store does not blank the rest; this lives in the component because `crdtDebugReport.ts` stays free of stores.
- **Merge lab** runs the real `applyOps` from the pinned package, so verdicts match production; a descriptive model would drift. Scenario ops are minted with the real envelope code. Batching is explicit because the applier aborts the remainder of a batch. Workflows are JSON round-tripped because `structuredClone` throws on Vue proxies.
- **Verdicts**: duplicate vs delete-wins `no-op` can only be told apart from the document before each op, so presence and duplicates are sampled at each op's own position. Node incarnations are numbered, and only applied ops seed them.
- **Vocabulary**: re-exports the applier's own terms (`writeTarget`, `stampKey`, `ApplyOutcome`) rather than inventing new ones.

## Consequences

The merge lab must keep calling the real applier; any reimplementation defeats its purpose.
