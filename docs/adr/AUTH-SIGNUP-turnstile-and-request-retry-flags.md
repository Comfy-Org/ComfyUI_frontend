# ADR-AUTH-SIGNUP-turnstile-and-request-retry-flags: Turnstile challenge handling and request retry flags

Date: 2026-12-05

## Status

Accepted

## Context

Cloud signup is protected by Cloudflare Turnstile, and authenticated requests
share retry and re-mint logic in axios. These records were moved out of code
comments when the repository adopted a no-comments policy.

## Decision

### Turnstile tokens are single-use

`SignUpForm.resetTurnstile` is called by the parent only after a failed
signup, because the form cannot observe the submit outcome itself. Driving the
reset from the result, rather than watching the store-wide loading flag,
keeps an unrelated auth action from wiping a freshly solved token and avoids
resetting a widget that is about to unmount on success.

### Turnstile theme

`TurnstileWidget` passes the theme as a computed, because the palette setting
can settle after the dialog mounts and the shared widget reads `theme` only
once its loader resolves.

### `getTurnstileSiteKey`

Public per-environment sitekeys are baked into cloud builds so the widget
renders during a remote-config gap; remote config (`turnstile_sitekey`) still
overrides them, so keys rotate without a rebuild. `getTurnstileSiteKey`
decides by `__DISTRIBUTION__`, not hostname: a cloud build uses the remote or
baked cloud key even on localhost. Non-cloud builds never get a cloud key,
because the server exempts loopback signup; in dev they use Cloudflare's
always-pass test key so the flow can be exercised, and in production they get
an empty key.

### Axios request flags

`__unifiedRetried` latches a single reactive 401 retry, so a replayed request
cannot trigger a second credential re-mint.

## Consequences

A new signup path must reset Turnstile only on failure. A new retry layer must
honour `__unifiedRetried` or it can loop on 401.
