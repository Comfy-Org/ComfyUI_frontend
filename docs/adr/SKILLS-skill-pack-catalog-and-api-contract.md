# ADR-SKILLS-skill-pack-catalog-and-api-contract: Skill Pack Catalog and API Contract

Date: 2026-12-05

## Status

Accepted

## Context

Skill packs are listed, published and deleted through agent routes that may
be disabled by backend gates, independently of PostHog flags. These records
were moved out of code comments when the repository adopted a no-comments
policy.

## Decision

- Disabled backend gates answer 404. A delete 404 is ambiguous between a
  missing pack and a disabled gate, so the client re-lists to tell them apart.
- Only a full listing proves a pack is absent; CRUD responses can populate a
  partial cache. A refresh keeps the last confirmation until a response
  replaces it.
- Responses sync the scope first, because a backend change has no reactive
  source and a response may be the first to notice it.
- Agent routes answer `{ error }` and ingest answers the canonical
  `ErrorResponse`; both messages are kept, preferring explicit `message`.
- Expected refusals (an ended session, the local loopback-only fence) are kept
  out of Sentry; Datadog still counts them.
- Validation mirrors the spec: description length is counted in code points as
  JSON Schema defines; all-dot names are rejected because clients normalise
  `.` and `..`; only always-on built-in names are reserved, on-demand
  built-ins may be shadowed.

## Consequences

- The skill catalogue never reports absence from a partial cache.
