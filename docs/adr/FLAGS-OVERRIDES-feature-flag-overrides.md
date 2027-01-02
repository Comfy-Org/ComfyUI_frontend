# ADR-FLAGS-OVERRIDES-feature-flag-overrides: Dev and session feature flag overrides

Date: 2026-12-05

## Status

Accepted

## Context

Feature flags can be overridden locally (`ff:` in localStorage, dev builds
only) and per tab through `?ff=` links. These records were moved out of code
comments when the repository adopted a no-comments policy.

## Decision

### Session overrides apply only to Comfy employees

Every flag can be overridden by `?ff=`. `getSessionOverride` ignores the
request outside Cloud builds, resolves the flag's prerequisites, and then
applies the override only when `isComfyEmployee` passes. That check fails
closed, so a link given to a customer is inert. It reads
the identity modules rather than `authStore`, because `authStore` imports
`useFeatureFlags` and would pull the whole app module graph into every flag
read. A web-session sign-in has no Firebase user, so its server-verified user
also counts.

### Capture and evaluation timing

`getSessionOverride` captures the request into `sessionStorage` on first read,
so it survives reloads and in-app navigation but dies with the tab. Capture
happens before authentication resolves; the employee check is re-evaluated on
every read with no reactive dependency, so a flag flips on the next read after
the user is known.

### No-override sentinel

`getDevOverride` and `getSessionOverride` return `undefined` for "no
override", because `null` is a valid JSON override value.

## Consequences

Session overrides must never be honoured without the employee check, and the
check must not move into a module that imports feature flags.
