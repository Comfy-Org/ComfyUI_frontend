# Remote configuration notes

Constraints that code in the `remote-config` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Flag resolution policies (`useFeatureFlags`)

- Every flag chooses its resolution explicitly when it is added: plain `resolveFlag` with a default (overrides, then remote config, then server feature), strict Boolean, per-user Cloud-only, or allowlist; `featureFlag` reads a server feature directly.
- Strict Boolean flags (`resolveStrictBooleanFlag`), such as payment flow flags, count only a literal `true`; malformed values or failed lookups resolve false. They need no auth gate because the server returns a concrete `false` to anonymous callers.
- `v1PaymentRecovery` is not a strict Boolean flag: it selects backend behaviour and follows the per-user Cloud-only policy.
- Per-user Cloud-only backend flags are false off Cloud and fall back to the cached session value during the auth window, so anonymous bootstrap config cannot route a user to the wrong backend.

## Overrides

- `ff:<flag>` keys in localStorage override flags in dev builds only (`devFeatureFlagOverride.ts`), so a flag read before init needs its key seeded before navigation.
- `?ff=` session overrides are honoured only for Comfy employees (see ADR-REMOTE-CONFIG-url-feature-flag-overrides-apply-only-to-comfy-employees).
- `getSessionOverride` captures the `?ff=` request into sessionStorage on first read, so it survives reloads and in-app navigation but dies with the tab.
- A `?ff=name:value` value parses as JSON like an `ff:` key, so `:false` is a boolean and `:12` a number; a value JSON rejects (such as `:enforce`) stays a string, `:"12"` forces a string, and a bare `?ff=name` sets `true`.
- `getDevOverride` and `getSessionOverride` return `undefined` for "no override", because `null` is a valid JSON override value.

## Remote config reads

- The bootstrap `/features` fetch has a timeout so a wedged endpoint cannot block `app.mount`; on timeout the last known config or build defaults apply.
- `loadRemoteConfigUntilReady` blocks until the server names the Firebase project; a loopback harness, which never sends one, stops after one more read.
- The standalone agent harness ignores ComfyUI's `agent` feature because it runs its own agent.
- The onboarding survey and its translations are served by the backend so they change without a frontend release.
- Wire values such as `hosted_billing_destination`, `signup_turnstile`, `stripe_publishable_key` and `billing_web_url` are raw and unvalidated and must be normalised before use; a new non-boolean field needs a normalising reader. `flags.signupTurnstileMode` returns the raw `signup_turnstile` value: `useTurnstile` normalises it, but other readers such as the flag telemetry sweep see it unvalidated.

## Allowlist flag grants

- Allowlist flags in `useFeatureFlags` are off until the first authenticated `/features` answer and are never read from storage or given a storage fallback, because a grant persisted in localStorage made browsers disagree for one account and let a revoked grant linger. The cost is a flag-off period on each fresh load until the first authenticated answer arrives.
- On a refresh failure, allowlist flags fall back to the in-memory answer for a bounded window; that answer expires after the window and is dropped at once by an authenticated 401 or 403, an anonymous config load or an invalidation.
