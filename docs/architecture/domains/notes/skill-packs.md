# Skill packs notes

Constraints that code in the `skill-packs` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Skill pack catalog

- Disabled backend gates answer 404, so a delete 404 is ambiguous between a missing pack and a disabled gate and the client re-lists to tell them apart.
- Only a full listing proves a pack is absent, because CRUD responses can populate a partial cache; a refresh keeps the last confirmation until a response replaces it.
- Responses sync the scope first, because a backend change has no reactive source and a response may be the first to notice it.
- Agent routes answer `{ error }` and ingest answers the canonical `ErrorResponse`; both messages are kept, preferring an explicit `message`.
- Expected refusals (an ended session, the local loopback-only fence) are kept out of Sentry; Datadog still counts them.

## Validation

- Skill validation mirrors the spec: description length is counted in code points as JSON Schema defines, all-dot names are rejected because clients normalise `.` and `..`, and only always-on built-in names are reserved while on-demand built-ins may be shadowed.
