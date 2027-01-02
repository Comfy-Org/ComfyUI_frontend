# Domain catalog

This directory records which application, package and tooling source paths belong to
which domain, and which parts of each domain other domains may import. Fallow enforces the boundaries; `tools/architecture` generates its
config from the records and tracks architecture suppressions.

## Commands

```sh
pnpm architecture:check    # validate records, ledger, and boundaries.json
pnpm architecture:update   # regenerate boundaries.json from the records
pnpm architecture:catalog  # print records, owners, dependencies, exceptions, and coverage as JSON
pnpm test:unit tools/architecture
```

## Files

- `records/*.domain.json`: one hand-edited record per domain. The zod schema
  in `tools/architecture/src/schema.ts` defines the fields and rejects unknown
  ones.
- `exceptions.json`: the hand-edited ledger of architecture suppressions.
- `notes/<id>.md`: the constraints a maintainer of domain `<id>` must keep:
  invariants, external limits and ordering rules that the code cannot show.
  Edit them with the code they describe. Decisions that pass the ADR test in
  the root `AGENTS.md` go in `docs/adr/` instead. `repository-tooling.md`
  covers build, lint and dev-server tooling that no domain claims.
- `boundaries.json`: generated Fallow `boundaries` config, loaded through
  `extends` in `.fallowrc.jsonc`. Do not edit it by hand.

Owners come from `CODEOWNERS`; records do not repeat them.

Omitted `publicExcludes` and `adrs` default to empty lists.
`characterizationScenarios` and `compatibilityPromises` are optional; include
them when they document behavior or commitments worth preserving.

Pure formatting, math, and type-guard utilities belong to
`shared-foundation`. Separate records are useful when they express distinct
ownership or dependency constraints, not just different utility names.

## Module paths

A module path is a file or a directory ending in `/**` under `src/` or
under `packages/<name>/src/` or `tools/<name>/src/`. Prefer directories: a file
added under a claimed directory joins its domain without a record change.
Paths may nest. Each file belongs to the most specific path that matches it: a
file path beats any directory, and a deeper directory beats a shallower one.
Claim a directory for its main domain, then claim the paths inside it that
belong to another domain. A test that no module names belongs with the file path
it checks: `foo.ts` claims `foo.test.ts` and `foo.cloud.test.ts`, and the
longest matching file path wins. A source file with the test's own name, such
as `foo.cloud.vue`, is always the subject, so a test never inherits a domain past
it. List a test only when its domain differs from its subject's. Two
modules may not name the same path, and
`architecture:check` warns about a path whose nearest enclosing path, or whose
subject, has the same domain.

`architecture:catalog` also reports classification coverage: each domain's
`sourceFileCount`, and a top-level `coverage` object with `total`,
`classified`, and `unclassified` counts plus the sorted `unclassifiedFiles`
list. Coverage counts `src/**/*.{ts,tsx,vue}`,
`packages/*/src/**/*.{ts,tsx,vue}` and `tools/*/src/**/*.{ts,tsx,vue}`, tests included. It excludes `apps/`,
workspace files outside `src/` such as build and test configs, and non-code
files such as JSON, CSS, and assets, so 100% coverage means every `src` and
workspace `src` code file belongs to a domain. Tooling may be a technical domain
without being a frontend product domain. Unclaimed tooling remains unclassified.

## Boundaries

Each record becomes a Fallow zone named after its id, and its public entry
points become a `<domain>/public` zone. Inventory domains share one
`_inventory` zone, because any domain may import them and Fallow rules must
name every zone they allow. Fallow puts a file in the first zone that matches
it, so a path that contains another domain's path moves to a later
`outer-<n>` zone with the same rules.
Every other covered source file falls into the `unclassified` zone.
The generated rules allow:

- any import within a domain;
- imports from another domain or from unclassified code into a public entry
  point, or into any file of a domain whose `deepImports` is `"inventory"`;
- imports from any zone into unclassified code.

`deepImports: "enforced"` limits outside callers to public entry points.
Records do not declare which domains they depend on or who may import them.
`architecture:catalog` reports each domain's observed `dependencies`: every
other domain it imports, with the number of file-to-file imports, read from
Fallow's module graph.

List public files explicitly or declare a directory ending in `/**` in
`publicEntryPoints`. A directory entry expands to source files owned by that
domain. Tests, stories, mocks, fixtures, and files in private or internal
directories are excluded. Use `publicExcludes` for additional files or
directories that must remain private. More specific feature ownership still
applies inside a shared directory.

The pre-push hook and the `CI: Fallow` job run `fallow audit` with the
`new-only` gate, so only newly introduced violations fail. Existing violations
are inherited findings, and `pnpm exec fallow dead-code --boundary-violations`
lists them. An empty `publicEntryPoints` list means the domain has no supported
API yet. To add one, declare the supported entry point, then migrate callers
to it. Tests protect meaningful caller behavior and compatibility contracts;
cataloging an existing API does not require a new test per file or trivial icon.
Boundary tests must still distinguish allowed reuse from forbidden imports,
including access to excluded or feature-owned files.

Imports through `@comfyorg/*` reach package source only because each package
export lists the package's own name as its first condition, pointing at `src`,
and `.fallowrc.jsonc` lists that name in `resolve.conditions`.
Without it Fallow follows the `types` condition to the built declarations,
which are outside every zone. A new package needs both.

Fallow analyzes only files reachable from its entry points. A new file that
nothing imports is reported as an unused file, not as a boundary violation.

## Suppression ledger

`architecture:check` scans the comments in the covered code files for
suppressions of the layer rule (`eslint-disable` or `oxlint-disable` naming
`comfy/no-restricted-paths`, or a blanket disable), and for
`fallow-ignore-next-line` or `fallow-ignore-file` comments that name
`boundary-violation` or no issue type. The check fails when:

- a suppression is not listed in exactly one exception's `exactFingerprints`;
- a suppression names `architecture-exception: DDD-EX-NNN` but a different
  exception lists it;
- a listed fingerprint no longer exists; or
- `boundaries.json` differs from what the records generate.

`sunset` is review metadata; the check does not fail when the date passes.

`architecture:check` warns, without failing, about covered code files no
domain claims and module paths that match no files, so adding, moving, or
deleting a file does not block a pull request. In GitHub Actions each warning is an
annotation on the file to categorize or the record to update, and the
findings appear in the **Architecture** section of the shared PR report
comment, or for fork PRs in the job summary (`--report <file>` writes that
section's Markdown).
`architecture:catalog` lists the full `unclassifiedFiles` backlog.
