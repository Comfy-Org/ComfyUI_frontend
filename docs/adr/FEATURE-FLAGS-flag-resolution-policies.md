# ADR-FEATURE-FLAGS-flag-resolution-policies: Feature Flag Resolution Policies

Date: 2026-12-05

## Status

Accepted

## Context

`useFeatureFlags` resolves flags with different safety needs. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

- Strict Boolean flags (`resolveStrictBooleanFlag`), such as payment flow flags, count only a literal `true`; malformed values or failed lookups resolve false. They need no auth gate because the server returns a concrete `false` to anonymous callers. `v1PaymentRecovery` is the exception: it selects backend behaviour and follows the per-user Cloud-only policy below.
- Per-user Cloud-only backend flags are false off Cloud and fall back to the cached session value during the auth window, so anonymous bootstrap config cannot route a user to the wrong backend.
- Allowlist flags are off until the first authenticated answer, then fall back to that in-memory answer on refresh failure for a bounded window. The answer expires after that window and is dropped at once by an authenticated 401 or 403, an anonymous config load or an invalidation. They are never read from storage: a persisted grant made browsers disagree for the same account.

## Consequences

New flags must pick one of these policies explicitly.
