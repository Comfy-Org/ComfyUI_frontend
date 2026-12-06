# Account UI integration notes

Constraints that code in the `account` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Workspace auth gate

- On Cloud, `WorkspaceAuthGate` waits for Firebase, loads authenticated remote config, then initializes the workspace token (unless signed in on the web session) and store, and renders its slot only if every step succeeds. The token is guaranteed only at that point: the `/features` read may go out on the Firebase token, and the token may be cleared later. Outside Cloud the slot renders at once.
- The gate sits on the authenticated layout so it mounts fresh after login and unmounts on logout; it shows no loader because the `index.html` splash covers this phase.
- A tab signed in on the web session takes its workspace from the session.

## Session minting

- `SessionState.committedMint` holds the session the winning mint published. A caller that joins the same `mintId` while the current credential is still that session returns it instead of running the commit and publication path again.
