# Cloud distribution notes

Constraints that code in the `cloud` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## OAuth consent

- All OAuth calls use same-origin relative URLs, because the session cookie is set on the frontend origin and a cross-origin call would not carry it, so consent would bounce to login and fail as an apparent CORS error.
- The post-consent redirect must match the challenge's registered `redirect_uri` in scheme, host (hostname and port) and path, not userinfo, because the server only appends `code` and `state`; this stops a custom scheme from routing the code to another app. A challenge without `redirect_uri` (older backends) cannot be bound, so its redirect is only held to `http:` or `https:`. Origin-executing schemes (`javascript:` and similar) are never navigable, no per-client scheme list lives in the frontend, and the parsed URL is navigated, not the raw string.
- `oauth_request_id` is captured in the global router guard; absence does not clear it because the social-login return trip arrives without it, but a present malformed value clears it.
- An already-signed-in user bounced to login mid-OAuth goes straight to consent after minting the session cookie; if minting fails the user still lands on consent so it can report the failure. After SSO, a pending consent outranks `previousFullPath`.

## Sign-in pages

- Firebase accepts accounts an SSO organization holds but ingest refuses their session, so such accounts are signed out and sent to SSO.
- The onboarding-status check treats 401/403/5xx as completed and only 404 as not completed; re-authentication belongs to the auth layer.
- A bfcache restore after returning from the identity provider resets the in-flight SSO state.
- `authError` renders only inside the email sign-in form (`CloudSignInForm`), so `usePostAuthRedirect` also toasts an OAuth resume failure for Google and GitHub sign-ins.
- The legacy `/login` URL redirects to `cloud-login`, preserving query and hash, because unregistered it left the SPA on the splash screen.

## Onboarding video carousel

- The `useVideoCarousel` watchdog stays armed during playback and every progress report renews it, because a mid-decode freeze emits no `waiting`, `pause` or `ended`; silence from `timeupdate` is the only signal.
- Once every source has failed, the failed marks are cleared and retried, because that is usually one dropped connection rather than dead sources.

## Desktop login code redemption

- Codes are matched loosely (`dlc_` plus a bounded base64url body); the backend owns the exact length.
- Each code must be approved for the current account, which defeats device-code phishing through a leaked link; an account change while the dialog is open voids the approval and asks again.
- 400/403/404/409/410 drop the code and 401 is transient; one delayed retry per code guarantees a success or failure toast without looping.
- The preserved-query tracker strips the code from the URL, so the session-storage stash is its only copy; a newer stashed code is never cleared by an older code settling.
- Routes that hard-reload (`UserCheckView`) defer the prompt, which would otherwise be destroyed mid-dialog.

## Cloud telemetry providers

- ClickHouse is a separate provider because it is the canonical store for post-hoc analytics.
- PostHog: `cookie_domain` is not set, because overriding it hits posthog-js#3578 (identity bleed on logout).
- PostHog: reset is tied to session state, not the logout button; pre-init events are not cleared on logout, an accepted race.
- PostHog: Desktop attribution is set on the person so backend billing events inherit it; `agent_panel_open` is sampled at execution, not carried from the click; teardown events go via `sendBeacon` immediately.
- GA4 event names are bare snake_case without the `app:` prefix, and gtag's queue requires `dataLayer.push(arguments)`.
- Impact requires a SHA1-hashed email.
- Vendor upgrades must recheck the PostHog, Sentry and gtag constraints.

## PII scrubbing

- `piiUtil` sanitizes `properties`, `$set` and `$set_once`, because `posthog.identify(id, { email })` lands in `$set`, not `properties`. New PostHog events go through the same `before_send` scrubs.
- `createPostHogUrlQueryScrub` (installed by billing-web) drops the query and fragment of an absolute `http(s)://` URL that is a top-level value of `properties`, `$set` or `$set_once`, because a billing return URL holds a payment client secret. Relative URLs and URLs nested in objects are not scrubbed.

## Run button

- `CloudRunButtonWrapper`: a sales-managed plan has no self-serve checkout, so the run button stays a run button and lapsed access routes through sales.

## Previews

- On Cloud, preview URLs built through `appendCloudResParam` (`cloudPreviewUtil.ts`) request `res=512` for images other than SVG so the server resizes them. A full-resolution URL (`resultItemPreviewUrl` with `fullRes`, used by the Vue node `ImagePreview`) adds no `res`; HDR uses its preview asset if any.
