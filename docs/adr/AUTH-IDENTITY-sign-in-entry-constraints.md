# ADR-AUTH-IDENTITY-sign-in-entry-constraints: Sign-In Entry Constraints

Date: 2026-12-05

## Status

Accepted

## Context

`@comfyorg/account-core/firebase` and the sign-in helpers (`provisioning`, `redirect`, `sso`, `oauthPkce`, `turnstile`, `firebaseAuthError`, `telemetry`) are shared by the cloud app, comfy.org, platform and billing-web. Several rules come from Firebase, browser, or backend behaviour. Builds on ADR-AUTH-IDENTITY-account-package-firebase-entry-delivers-cloud-identity and ADR-AUTH-IDENTITY-account-package-owns-identity-taken-at-construction. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### Firebase entry (`firebase/index.ts`, `firebase/configSource.ts`)

- Popup only, never `signInWithRedirect`: the redirect flow breaks under Safari ITP for cross-origin helper domains. Provider scopes and `select_account` match the cloud app.
- This entry is the only place the package touches the Firebase SDK; `importGuard.test.ts` keeps `./core` free of it.
- The package initializes a named app so it never contends with a default app another script creates. An existing app under that name must be the same project, checked on the fields that select a session; `appId` is excluded so a partial same-project config still binds.
- Host persistence goes through `initializeAuth`: Firebase allows one Auth per app, so a conflicting initialization fails with `auth/already-initialized` instead of silently winning. `initializeAuth` wires no popup resolver, so the entry supplies one.
- Firebase options, the Stripe publishable key and PostHog settings are read at runtime from the Cloud app's `/api/features` rather than baked in at build time. One fetch per origin and timeout is shared by every reader. A document with neither Firebase nor Stripe config evicts like a failed fetch, because the cache cannot tell a transient failure from an origin with nothing configured.
- A watched popup reports a closed window at once instead of after Firebase's 8-10 s wait. Attempts are keyed by the provider object passed to `signInWithPopup`, because Firebase still opens a window for an operation it already cancelled.
- Password reset for an unknown email resolves as sent, matching Firebase's email-enumeration protection; a distinct failure would be an enumeration oracle. `authErrorMessage` collapses user-not-found and wrong-password for the same reason.

### Error classification (`firebaseAuthError.ts`)

Errors are typed structurally, not via `instanceof FirebaseError`, so the module needs no Firebase dependency. A blocked sign-up is detected from `error.message` containing `signup_blocked`, because Firebase `beforeUserCreated` rejections collapse the code to `auth/internal-error`; `signup_blocked` is a cross-repository contract token.

### Account creation (`provisioning.ts`)

- Email sign-up deletes the just-created Firebase user if customer provisioning (where Turnstile is validated) fails, with one retried delete; otherwise every retry fails "email already in use". A cleanup failure never masks the original error.
- Social sign-in always runs find-or-create on the customer, because a social user's first touch may be this host, and never rolls back, because the signed-in user may be a long-standing account.

### Redirects and SSO (`redirect.ts`, `sso.ts`)

- `safeInternalPath` rejects any C0 control character outright and re-parses against the origin, because the WHATWG URL parser strips tab, LF and CR before parsing, so `/<TAB>//evil.com` passes a `startsWith('//')` check yet resolves cross-origin.
- SSO `returnTo` values on `/api` routes are sent to `/`, because ingest API routes refuse a cross-site navigation.

### OAuth PKCE (`oauthPkce.ts`)

The Cloud OAuth server rotates refresh tokens on every success and revokes the family when an old one is replayed, so callers keep only the returned refresh token.

### Turnstile, webviews and telemetry (`turnstile.ts`, `webviewDetection.ts`, `telemetry.ts`)

- An unknown Turnstile mode resolves to `off`, mirroring the server, so a bad value never leaves a widget rendered but unenforced. Hosts with no site key (OSS and local production builds) never render it; a non-cloud development build gets the always-pass test key from `getTurnstileSiteKey`, so it can render the widget in `shadow` or `enforce` mode. OSS and local hosts are exempted server-side (the loopback-IP check in CreateCustomer).
- Embedded app browsers block Google's popup sign-in, so both hosts show the same notice.
- Auth event names match the cloud app's `TelemetryEvents` verbatim so an outcome is one queryable event across hosts; the package never calls a telemetry API.
- SSO flow ids use `getRandomValues` because `randomUUID` is unavailable outside a secure context.

## Consequences

- Firebase upgrades must keep the popup watch's contract test green before shipping.
- Changing the `signup_blocked` token requires coordinated changes in the backend blocking function.
- Hosts must not add a redirect sign-in path.
