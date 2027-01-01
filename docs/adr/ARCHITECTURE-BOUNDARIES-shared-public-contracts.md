# ADR-ARCHITECTURE-BOUNDARIES-shared-public-contracts: Shared public contracts

Date: 2026-10-26

## Status

Proposed

## Context

Cross-domain imports into public entry points no longer need declared edges,
and inventory domains are reachable from any domain. Enforced shared domains
still have to list every public file, and some contain implementation details
or feature-specific helpers that should stay private even when the rest of the
directory is a supported API.

Separate records for pure formatting, math, and type-guard utilities repeat
the same boundary policy. Required metadata lists add boilerplate without
expressing a different ownership decision.

## Decision

Combine pure formatting, math, and type-guard utilities in
`shared-foundation`. Keep separate domains for distinct ownership or dependency
constraints. Omitted `publicExcludes` and `adrs` default to empty lists. Make
`characterizationScenarios` and `compatibilityPromises` optional so records
carry meaningful commitments rather than empty boilerplate.

Allow `publicEntryPoints` to name files or directories ending in `/**`.
Expand a declared directory to its owned source files, excluding tests,
stories, mocks, fixtures, and files in private or internal directories. Apply
explicit `publicExcludes` for other implementation details. Resolve feature
ownership overrides before granting public access.

Protect meaningful caller behavior and compatibility contracts with tests.
Cataloging an existing API does not require a characterization test per entry,
including trivial icons. Boundary tests still protect private files and
feature ownership while allowing intended shared reuse.

## Alternatives and consequences

- Opening all inventory internals would turn classification into permission
  and expose helpers that have no supported external contract.
- Merging feature domains to silence warnings would obscure their distinct
  responsibilities. Shared public access does not require merging ownership.
- File-only public entries require record changes for every new API. Declared
  public directories avoid that duplication, but new owned source files become
  public unless an exclusion applies. Authors must exclude private helpers or
  place them in private or internal directories.
- A characterization test per catalog entry would reward test counts rather
  than behavioral coverage. Existing tests can protect shared contracts
  without mirroring the catalog.
- Test fixtures and cross-feature orchestration still need separate dependency
  decisions. This policy does not exempt them from boundary checks.
