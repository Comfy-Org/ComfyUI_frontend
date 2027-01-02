# ADR-WORKSPACE-workspace-membership-links-and-deployment-pick: Workspace membership, links and deployment pick

Date: 2026-12-05

## Status

Accepted

## Context

Team workspaces have members, invites, deep links, and a per-browser choice of developer-platform deployment. ADR-AUTH-WORKSPACE-workspace-deep-link-contract defines the workspace deep-link contract. The decisions below were recorded in code comments under `src/platform/workspace` and `src/platform/account` and moved here under the no-comments policy.

## Decision

### Invites

- The create-invite response omits the token, so shareable links come from re-fetching the pending list; on failure the rows render without Copy, since the invites were sent.
- The backend returns a token only for non-expired invites, so a missing token marks the invite expired.
- Links use the same `?invite=TOKEN` shape as the emails and are bound to the invited email, so sharing them is safe.
- On accept, 404 covers expired, revoked and rotated invites alike and 403 is an email mismatch; responses without a parsed `code` come from infrastructure and get the generic toast.
- After accept the invite is consumed, so a failed list refresh is not reported as an accept failure.
- Creating a workspace clears any preserved invite query so an owner cannot accept a stale invite into their own workspace after the reload.

### Members

- The original owner is the `is_original_owner` member, else the earliest-joined owner, never a plain member.
- A role change merges only the role onto the existing row; the PATCH response may be partial.
- An API-key credential's single workspace may omit role, which fails closed to member.

### Members panel

Teleporting the controls into the header blurs focus and aborts IME composition, so focus is restored after the move.

### URL loaders

Loaders strip their params before any switch or pick reloads the page, or the reload would replay the link. The one exception is a deployment link's workspace switch: it keeps `?workspace` and `?deployment` across that reload so the next boot can pick the deployment (see AUTH-WORKSPACE-url-action-loader-ordering). A loader that triggers a reload returns `true` and the caller stops running loaders, because `location.reload()` does not halt the script. A repeated or bare `?workspace` value is invalid. A deployment link's workspace switch is recorded once; if it did not land, it is never tried again.

### Deployment pick

- The pick is an HttpOnly cookie that ingest sets; the editor learns it from the listing and never reads it. A pick follows a deployment across new Releases.
- A pick or clear changes what the editor is served at boot, so it reloads the page. A new workspace default reloads only a browser that follows the default.
- Listing answers are ordered by request number: a listing or 403 applies when newer than what is shown; a plain failure applies only when it is the latest request and nothing newer applied. A server-accepted default drops listings requested before it. A reload of the listing keeps the last one on screen, and a listing arriving during a switch does not end the switch.
- If the boot listing fails or times out the editor boots on Comfy Cloud; a later listing shows as `changeSinceBoot` instead of changing the boot.
- The missing-model check's backstop sits above the request timeout, because the sign-in step before the request can hang.

## Consequences

Anything that reloads the page must strip its link first and stop the loader chain. Deployment state must keep ordered answers and server-owned picks.
