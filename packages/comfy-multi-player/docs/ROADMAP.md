# Review-harness roadmap

## Current state

V1 is an op-based Yjs document applier implemented once in the shared `@comfyorg/comfy-multi-player` TypeScript package. The browser and Node doc-host sidecar must consume the same exact published npm version (ADR-006); merging recovery code does not publish it or update consumers. Semantic ops are the replication unit; the widget catalog is sha256-pinned and fail-closed in the deployed architecture.

ADR-031 adds the standalone-only `insert_workflow` kind for atomic template insertion. The applier
derives tree-wide IDs from `op_id`; producers submit raw IDs and do not inspect document state.

## Guard gaps

- ~~**Positive purity assertion (#22):**~~ **CLOSED.** `scripts/check-purity.mjs` asserts directly that the declared and resolved production dependency roots are exactly `{yjs}`, and `scripts/check-import-graph.mjs` asserts the same per source module via `src-runtime-dep-is-yjs-only`. A cross-language parity guard is still only warranted if a second-language implementation is proposed; the preferred policy remains no second implementation (tracked in the separate bullet below).
- **Property tests (#24):** **PARTIALLY CLOSED.** `test/pbt-convergence.test.ts` generates actor counts, legal causal permutations, retries, batch boundaries, convergence, and byte-identical double-apply idempotency. `test/pbt-mint-project-roundtrip.test.ts` generates workflows and op streams for mint/apply/project round trips and retry determinism, with witness guards for optional metadata, definitions, slots, and widget features. These are fixed-seed samples, not exhaustive coverage. The normal read-path schema gate is covered case-by-case, not property-based, in `test/schema-version-on-read.test.ts`; generated malformed/non-current schema layouts remain a gap.
- **Catalog-SHA lint (#22):** ~~fail on moving branch/tag citations in vocabulary and catalog references.~~ **Landed** as `scripts/check-pins.mjs` + `docs/upstream-pins.json` + `test/upstream-pins.test.ts`. Offline in CI; `pnpm run check:pins --verify-remote` additionally proves each pinned SHA still resolves upstream and each cited section still exists at it, and reports INCONCLUSIVE rather than passing when it cannot reach GitHub. Remaining, and the reason KA-12 keeps a scoped UNGUARDED marker: `meta.catalog_version`'s own sha256 shape is asserted by `test/catalog-sha-binding-integration.test.ts` but is not rejected at either write site — neither `mint()` (`src/mint.ts`) nor the module-private `initDoc()` helper (`src/doc.ts`) validates it, so `mint(workflow, catalog, "main")` still succeeds. That is Q4, not this lint.
- **Conformance-corpus provenance (#23):** record generator repository and commit SHA, command, environment, and manifest; regenerate and diff in CI.
- **Cross-language parity guard (#22):** if the single-package decision is deliberately revisited, both implementations must pass shared golden vectors before merge.
- ~~**Reject-without-mutation (#10):**~~ **CLOSED.** #34 closes the swept `connect` paths; Amendment A9 additionally refuses cloneable-but-unstorable values, invalid `connect.link_id`, and non-iterable `delete_node.removed_links` before mutation; Amendment A10 closes reference cycles; Amendment A14 shape-validates `connect.link_type` before any write while continuing to accept arbitrary strings.
- **Invalid op field combinations on the wire (#17):** a sweep of the op types against the applier found twelve representable-but-invalid states. **Five** of them are now unrepresentable for TypeScript callers (`connect`'s two `to_slot`/`grow` combinations, `set_widget`'s two `path`/`inner_widget` combinations, and `reset_doc` as an `Op`); the other seven are not expressible in the type system at all. The runtime validator is unchanged either way and still ACCEPTS most of them, including two of the five now uncompilable. `test/invalid-op-states.test.ts` group 2 pins the behaviour of each — notably `connect` with both `grow` and a numeric `to_slot`, `set_widget` with `inner_widget` and no `path`, `add_node` whose `node.id` disagrees with `node_id` (the only one that corrupts the projection), and `op_id` accepted whatever its shape despite the uuid4-hex contract that KA-2 makes the final LWW tiebreak. Pinned, not endorsed: closing any of them rejects a currently-accepted payload, so each needs a comfy-cli counterpart and its own ticket.
- **Re-seed clobber under the v1 layout (KA-10):** the rule "fork every replica from one snapshot" is followed by `test/convergence.test.ts`, `test/lww.test.ts` and `test/connect-lww.test.ts`, but nothing demonstrates the consequence of breaking it. Under the `Y.Map`-keyed v1 layout the consequence is silent whole-node LWW clobber of a diverged replica's edits, not the `Y.Array` doubling schema §9 describes. This is the KA-10 **UNGUARDED** marker's roadmap entry.

These are follow-up behavior/CI tickets. The remaining ones do not change op semantics. The CI baseline is no longer frozen: it now runs `verify:corpus`, `build`, `check:purity`, `check:profile-claims`, `check:imports`, `check:pins` and `test`; the nightly `mutation-comfy-multi-player.yaml` additionally runs `check:mutation-report`. This list must be updated when a gate is added.

## Repository plan

`packages/comfy-multi-player` in
[Comfy-Org/ComfyUI_frontend](https://github.com/Comfy-Org/ComfyUI_frontend) is now
the canonical writable source for package code, tests, documentation, and release
tooling. It was imported from upstream
[Comfy-Org/comfy-multi-player](https://github.com/Comfy-Org/comfy-multi-player)
`main` at 0.3.12 with that history preserved; target frontend `main`.

The migration separates the import from the consumer switch:

1. **Source import.** The package source, its gates
   (`ci-comfy-multi-player.yaml`, `mutation-comfy-multi-player.yaml`), and its
   CodeRabbit rules live in the frontend repository. That PR retains the
   exact published npm version in the root `pnpm-workspace.yaml` catalog, so
   the import changes no shipped frontend behavior. The imported package
   manifest remains at 0.3.12; local changes are recorded under `Unreleased`
   in `CHANGELOG.md` and are not part of npm 0.3.12. The first monorepo
   release must be a new version above 0.3.12, tagged
   `comfy-multi-player-v<version>`.
2. **Workspace switch, draft.** The frontend imports source through `workspace:*`
   on this branch instead of the npm 0.3.10 catalog pin. Merging remains
   blocked on the cloud rollout. Browser and server must run the same exact
   version (ADR-006). The scheduled CRDT alarm compares the follower suite
   against workspace source and the latest npm release; it does not verify the
   deployed server.

The npm trusted-publisher configuration and the retirement of the standalone
repository are separate maintainer actions that this import does not change.
The earlier attempt,
[ComfyUI_frontend #16644](https://github.com/Comfy-Org/ComfyUI_frontend/pull/16644),
remains recovery evidence rather than a working branch or merge target.
