# ADR-AUTHENTICATION-one-tab-per-user-and-workspace-refreshes-the-session: One tab per user and workspace refreshes the session, and the others adopt its credential

Date: 2026-12-05

## Status

Accepted

## Decision

The `@comfyorg/account-core` session client is valid-on-read, and a host that needs proactive refresh opts into its refresh scheduler. With several tabs open on the same account and workspace, every tab refreshing on its own multiplies mints and lets tabs race each other's rotations. So one tab per (uid, server-resolved workspace) holds a Web Locks lease and refreshes; it publishes each committed credential on a same-origin `BroadcastChannel`, and the other tabs adopt any strictly newer credential instead of minting. When the lease holder dies, the browser releases the lock and the next tab is promoted. Browsers without both APIs fall back to per-tab refresh.

The channel is a trust boundary we accept: any same-origin script can derive the channel and forge a message. Such a script already holds the token and storage, so this widens what it can do to sibling tabs, not what it can reach.

## Considered Options

- Per-tab refresh only: simplest, but multiplies mints and rotations across tabs.
- Shared storage as the coordination medium: no lock semantics, so leadership races.

## Consequences

Hosts that load third-party scripts should not enable cross-tab refresh. The cloud app's `workspaceAuthStore` keeps host policies (telemetry, toasts, cookie rotation) around this, and an adopted rotation still notifies them.
