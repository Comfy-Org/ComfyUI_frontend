# Workspace collaboration notes

Constraints that code in the `workspace` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Workspace auth

- Auth cannot resolve the active workspace until `POST /api/auth/token` mints a token, so cloud boots in specs stub it.

## Invites

- The create-invite response omits the token, so shareable links come from re-fetching the pending list; if that fails the rows render without Copy, since the invites were sent.
- The backend returns a token only for non-expired invites, so a missing token marks the invite expired.
- Invite links use the same `?invite=TOKEN` shape as the emails and are bound to the invited email, so sharing them is safe.
- On accept, 404 covers expired, revoked and rotated invites alike and 403 is an email mismatch, except that with SSO enabled a 403 with code `membership_managed_by_directory` gets the directory-managed message; responses without a parsed `code` come from infrastructure and get the generic toast.
- After accept the invite is consumed, so a failed list refresh is not reported as an accept failure.
- Creating a workspace clears any preserved invite query so an owner cannot accept a stale invite into their own workspace after the reload.

## Members

- The original owner is the `is_original_owner` member, else the earliest-joined owner, never a plain member; the original-owner gate finds the signed-in user's row in the members roster by email.
- A role change merges only the role onto the existing row, because the PATCH response may be partial.
- An API-key credential's single workspace may omit role, which fails closed to member.
- Teleporting the members panel controls into the header blurs focus and aborts IME composition, so focus is restored after the move.

## Workspace links (`workspace` query parameter)

- The `workspace` query parameter is the one deep-link contract every surface (the cloud app, comfy.org, the billing SDK's entry URL) reads and writes; `POST /api/auth/token` still takes `{ workspace_id }`. A destination applies the link before loading workspace-scoped content by minting for the named id and letting the server decide membership. A payment or billing destination fails closed on a link it cannot honour, including an empty `workspace=`, and never acts on another workspace; a navigation destination may fall back to its active workspace but shows which one it landed on. The parameter survives the sign-in redirect like any other.
- Workspace ids in links use the `@comfyorg/billing-contract` identifier charset (`[A-Za-z0-9_-]{1,128}`), so no path separator, query delimiter or percent escape survives; the two change together.
- A repeated or bare `?workspace` value is invalid.
- A deployment link's workspace switch is recorded once; if it did not land, it is never tried again.

## Deployment pick (`deploymentPickStore`)

- The pick is an HttpOnly cookie that ingest sets; the editor learns it from the listing and never reads it. A pick follows a deployment across new Releases.
- A pick or clear changes what the editor is served at boot, so it reloads the page; a new workspace default reloads only a browser that follows the default.
- Listing answers are ordered by request number: a listing or 403 applies when newer than what is shown, and a plain failure applies only when it is the latest request and nothing newer applied. A server-accepted default drops listings requested before it.
- Reloading the listing keeps the last one on screen, and a listing arriving during a switch does not end the switch.
- If the boot listing fails or times out the editor boots on Comfy Cloud; a later listing shows as `changeSinceBoot` instead of changing the boot.
- The missing-model check's backstop sits above the request timeout, because the sign-in step before the request can hang.
