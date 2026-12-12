# Account UI integration notes

Constraints that code in the `account` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Workspace auth gate

- On Cloud, `WorkspaceAuthGate` waits for Firebase; for a signed-in user it then loads authenticated remote config and initializes the workspace token (unless on the web session) and store, rendering its slot only if all succeed. The token is guaranteed only then: `/features` may go out on the Firebase token, and the token may be cleared later. Otherwise the slot renders without them.
- The gate sits on the authenticated layout so it mounts fresh after login and unmounts on logout; it shows no loader because the `index.html` splash covers this phase.
- A tab signed in on the web session takes its workspace from the session.

## Session minting

- `SessionState.committedMint` holds the session the winning mint published. A caller that joins the same `mintId` while the current credential is still that session returns it instead of running the commit and publication path again.
