# ADR-AUTH-ONBOARDING-cloud-sign-in-oauth-consent-and-desktop-login: Cloud sign-in, OAuth consent and desktop login

Date: 2026-12-05

## Status

Accepted

## Context

The Cloud onboarding routes host sign-in, SSO, the OAuth consent page for third-party clients, and redemption of desktop login codes. These decisions were recorded in code comments under `src/platform/cloud` and moved here under the no-comments policy.

## Decision

### OAuth consent

- All OAuth calls are same-origin relative URLs. The session cookie is set on the frontend origin through the dev proxy or production ingress, and a cross-origin call would not carry it, so the consent challenge would redirect to login and fail as an apparent CORS error.
- The post-consent redirect is bound to the challenge's registered `redirect_uri`: scheme, authority and path must match, because the server only appends `code` and `state`. This stops an arbitrary custom scheme from routing the code to another app. Schemes that execute in the origin (`javascript:` and similar) are never navigable. No per-client scheme list lives in the frontend. The parsed URL is navigated, not the raw string.
- `oauth_request_id` is captured in the global router guard. Absence does not clear it, because the social-login return trip arrives without it; a present but malformed value clears it.
- An already-signed-in user bounced to login mid-OAuth goes straight to consent after minting the session cookie, a credential separate from the Firebase login. If minting fails, the user still lands on consent so it can report the failure.
- After SSO, a pending OAuth consent outranks `previousFullPath`.

### Sign-in pages

- Firebase accepts accounts an SSO organization holds, but ingest refuses their session; such accounts are signed out and sent to SSO.
- A failed signup re-arms the single-use Turnstile token.
- The onboarding-status check treats 401/403/5xx as completed and only 404 as not completed; the auth layer handles re-authentication.
- A bfcache restore after returning from the identity provider resets the in-flight SSO state.
- The legacy `/login` URL redirects to `cloud-login`, preserving query and hash, because unregistered it left the SPA on the splash screen.

### Desktop login redemption

- The code is matched loosely (`dlc_` plus a bounded base64url body); the backend is the authority on its exact length.
- The user must approve each code for the current account, which defeats device-code phishing through a leaked link. If the account changes while the dialog is open, the approval is void and the user is asked again.
- 400/403/404/409/410 drop the code; 401 is transient. One delayed retry per code ensures a success or failure toast without looping.
- The preserved-query tracker strips the code from the URL, so the session-storage stash is its only copy. A newer stashed code is never cleared by an older code settling.
- Routes that hard-reload (`UserCheckView`) defer the prompt, which would be destroyed mid-dialog.
- The auth watcher is installed lazily because Pinia is not active when the router module evaluates.

### Hero carousel

- Slides stay in flow and are reordered with `order`, because the frame derives its width from in-flow children. Moves animate by nudging the strip one slot and releasing it on the next frame.
- The progress bar writes to the DOM each frame instead of a reactive ref, and sets `scale` because Tailwind's `scale-x-*` uses the standalone property.
- A stall watchdog runs during playback because a mid-decode freeze emits no event. Refused or aborted `play()` is left to the watchdog. When every source has failed, the marks reset and playback retries. Only the active slide preloads, and others use `none`.

## Consequences

Changes to these flows must keep the consent redirect bound to the registered URI, keep per-code, per-account approval for desktop login, and keep same-origin OAuth calls.
