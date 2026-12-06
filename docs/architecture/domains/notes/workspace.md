# Workspace collaboration notes

Constraints that code in the `workspace` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Workspace auth

- Auth cannot resolve the active workspace until `POST /api/auth/token` mints a token, so cloud boots in specs stub it.
- `teamWorkspaceStore` imports `workspaceAuthStore`, so the team store registers itself through `teamWorkspaceStoreAccess` on load and `workspaceAuthStore` reaches it there instead of importing it.
- A workspace listing's `default_workspace_id` is the SSO organization's workspace that a sign-in opens.
- In `WORKSPACE_STORAGE_KEYS`, `CURRENT_WORKSPACE`, `TOKEN`, `EXPIRES_AT`, `OWNER_UID`, `SWITCH_TARGET_ID` and `DEPLOYMENT_LINK_SWITCH` live in sessionStorage; `LAST_WORKSPACE_ID` and the deployment and unconfirmed-cloud hint prefixes live in localStorage.

## Invites

- The create-invite response omits the token, so shareable links come from re-fetching the pending list; if that fails the rows render without Copy, since the invites were sent.
- The backend returns a token only for non-expired invites, so an absent or empty `WorkspacePendingInvite.token` marks the invite expired.
- `buildInviteLink` builds the invite URL on the page origin without the base path, because every surface that renders invite links is Cloud-only and Cloud serves from `/`.
- The wrong-account invite dialog stashes the invite in the preserved query before it signs out, so the accept runs again after the next sign-in; a cancelled unsaved-changes prompt brings the dialog back on the next load, which is correct while the invite is pending.
- Invite links use the same `?invite=TOKEN` shape as the emails and are bound to the invited email, so sharing them is safe.
- On accept, 404 covers expired, revoked and rotated invites alike and 403 is an email mismatch, except that with SSO enabled a 403 with code `membership_managed_by_directory` gets the directory-managed message; responses without a parsed `code` come from infrastructure and get the generic toast.
- After accept the invite is consumed, so a failed list refresh is not reported as an accept failure.
- Creating a workspace clears any preserved invite query so an owner cannot accept a stale invite into their own workspace after the reload.

## Members

- The original owner is the `is_original_owner` member, else the earliest-joined owner, never a plain member; the original-owner gate finds the signed-in user's row in the members roster by email.
- A role change merges only the role onto the existing row, because the PATCH response may be partial.
- An API-key credential's single workspace may omit role, which fails closed to member.
- Teleporting the members panel controls into the header blurs focus and aborts IME composition, so focus is restored after the move.
- The members panel builds every member's menu once per filtered member list (`memberMenus`), so unrelated re-renders such as search typing do not rebuild row menus or churn `MemberListItem` props.

## Partner node policy

- A workspace the policy endpoint refuses with a 403 (`ineligible`) keeps the provider catalog when that read succeeded, so the panel can render its gated view.

## Workspace links (`workspace` query parameter)

- The `workspace` query parameter is the one deep-link contract every surface (the cloud app, comfy.org, the billing SDK's entry URL) reads and writes; `POST /api/auth/token` still takes `{ workspace_id }`. A destination applies the link before loading workspace-scoped content by minting for the named id and letting the server decide membership. A payment or billing destination fails closed on a link it cannot honour, including an empty `workspace=`, and never acts on another workspace; a navigation destination may fall back to its active workspace but shows which one it landed on. The parameter survives the sign-in redirect like any other.
- Workspace ids in links use the `@comfyorg/billing-contract` identifier charset (`[A-Za-z0-9_-]{1,128}`), so no path separator, query delimiter or percent escape survives; the two change together.
- A repeated or bare `?workspace` value is invalid.
- In the cloud app (`useWorkspaceUrlLoader`) a member switches into the named workspace; a non-member, a gone workspace or an invalid link stays on the active workspace with a toast naming it, and an absent param is a silent no-op. It runs before the settings, invite and billing URL loaders, so `?settings=plan-credits&workspace=<id>` opens Settings on the named workspace.
- A deployment link's workspace switch is recorded once; if it did not land, it is never tried again.
- An API-key session is bound to one workspace and cannot pick a deployment, so a deployment link drops its `deployment` param for it and leaves `workspace` to the workspace loader.

## Deployment pick (`deploymentPickStore`)

- The pick is an HttpOnly cookie that ingest sets; the editor learns it from the listing and never reads it. A pick follows a deployment across new Releases.
- A pick or clear changes what the editor is served at boot, so it reloads the page; `setDefault` reloads only a browser with no pick of its own, and otherwise shows the new default at once and keeps it when the confirming refresh fails, since the server has it.
- `pickSource` is `browser` when this browser picked for itself (a deployment or Comfy Cloud), `workspace_default` when it follows the workspace default, and null when there is neither, so it runs on Comfy Cloud.
- `goneDefaultDeploymentId` names a workspace default whose deployment is gone, with `defaultDeploymentId` null; it repeats on every listing until an owner sets or clears the default, and members who followed it run on Comfy Cloud.
- Listing answers are ordered by request number: a listing or 403 applies when newer than what is shown, and a plain failure applies only when it is the latest request and nothing newer applied. A server-accepted default drops listings requested before it.
- The switcher is `hidden` when the account is outside the rollout (403), ingest has no deployment routes (404), the session cannot pick, or the first listing failed; a 403 or 404 hides it whatever was shown before.
- Every switcher open reloads the listing; reloading keeps the last listing on screen, and a listing arriving during a switch does not end the switch.
- After a Start is accepted (`followStart`), the store names the deployment as started on every listing until a listing requested after the start offers Start on it again or no longer lists it.
- `bootDeployment` comes from the first listing that answered: null for Comfy Cloud, undefined before the model source is known. The editor's node catalog is that deployment's Release as it was at boot.
- If the boot listing fails or times out the editor boots on Comfy Cloud; a later listing shows as `changeSinceBoot` instead of changing the boot.
- A workspace or account change drops the shown listing and any listing in flight at once but keeps `bootDeployment`, since its nodes stay the editor's until a reload.
- The missing-model check's backstop sits above the request timeout, because the sign-in step before the request can hang.

## Deployments

- A deployment switcher row or `DeploymentStatusIcon` sets `tone` only for a deployment's status and leaves it out for the Comfy Cloud row.
- The deployment compatibility read keeps its node-type array when the types are unchanged, because `graphChanged` also fires on node moves and resizes and a new array would rebuild the request key.
- A `MarkFor` lookup takes null to ask about Comfy Cloud and returns null until the compatibility check answers; a `DeploymentChoice`'s mark is null when the answer leaves that deployment out.
- A deployment brief's workflow serializes when the brief is handed over and returns null once that workflow is unloaded.
- `MissingBuildPack.loadFailure` is set when the Build has the pack but its Release cannot load it.
- In a deployment's loader dropdowns the workspace library's model names follow the Release's own, and names the Build's model rules block are kept apart.
