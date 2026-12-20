# ADR-REMOTE-CONFIG-url-feature-flag-overrides-apply-only-to-comfy-employees: URL feature flag overrides apply only to Comfy employees

Date: 2026-12-05

## Status

Accepted

## Decision

On Cloud, any flag whose resolution reads `getSessionOverride` (the
`useFeatureFlags` resolvers and `api.getServerFeature`) can be overridden per
tab with a `?ff=` link (`sessionFeatureFlagOverride.ts`); off Cloud, and in a
getter that answers before reading it (`localMcpConnectEnabled` on Cloud), the link does
nothing. `getSessionOverride` resolves the flag's prerequisites first and then
applies the override only when `isComfyEmployee` passes. That employee check is
the only thing between a shared link and the app's behaviour, so it fails
closed: a link given to a customer is inert. A web-session sign-in has no
Firebase user, so its server-verified user also counts.

The check reads the identity modules rather than `authStore`, because
`authStore` imports `useFeatureFlags` and would pull the whole app module graph
into every flag read. The request is captured into sessionStorage before
authentication resolves, and the check is re-evaluated on every read with no
reactive dependency, so a flag flips on the next read after the user is known.

## Considered Options

- Honour `?ff=` for everyone: any shared link could switch features for
  customers.
- Gate through `authStore`: correct, but creates an import cycle and a heavy
  dependency in every flag read.

## Consequences

Session overrides must never be honoured without the employee check, and the
check must not move into a module that imports feature flags.
