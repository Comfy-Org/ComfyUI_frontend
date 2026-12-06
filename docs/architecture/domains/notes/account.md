# Account UI integration notes

Constraints that code in the `account` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Workspace auth gate

- `WorkspaceAuthGate` waits for Firebase, loads authenticated remote config, then initializes the workspace token and store before rendering its slot, so nothing the slot renders calls the API on a Firebase token instead of a workspace token. The gate's authenticated `/features` read builds its header through `getUnifiedAuthHeader`, which awaits a first `mintAtLogin`, and goes out on the Firebase token if that mint fails. The gate then calls `mintAtLogin` again and fails only if that attempt also leaves no unified token; either way it cannot recall the `/features` request already sent.
- The gate sits on the authenticated layout so it mounts fresh after login and unmounts on logout; it shows no loader because the `index.html` splash covers this phase.
- A tab signed in on the web session takes its workspace from the session.

## Session minting

- `SessionState.committedMint` holds the session the winning mint published. A caller that joins the same `mintId` while the current credential is still that session returns it instead of running the commit and publication path again.
