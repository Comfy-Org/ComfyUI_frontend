# ADR-BOOTSTRAP-server-connection-and-bootstrap-resilience: Server Connection and Bootstrap Resilience

Date: 2026-12-05

## Status

Accepted

## Context

Bootstrap, the logs terminal and the API client must survive backend restarts, missing endpoints and HTTP/2 behaviour. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

- `useLogsTerminal`: listeners register synchronously before any await so a reconnect during mount is not missed. In-flight fetches use AbortControllers: a resync aborts the mount fetch and any earlier resync so a late response cannot overwrite the post-reconnect view, and unmount mid-fetch never writes to a disposed terminal. After a backend restart the per-client log subscription is lost, so the resync re-subscribes.
- `useReconnectingNotification`: background-tab timer throttling can fire disconnect and reconnect together when focus returns, so a longer toast delay applies during a grace window after visibility is regained.
- API error messages must not depend on `statusText`: HTTP/2 carries no reason phrase, and an error built from it alone groups as an untitled error in monitoring. `storeUserData` failure reports keep the file name out of the reported message, tags and route, to keep grouping cardinality bounded; it is carried only in `context.file`.
- `getPreviewFormatParam` must only be used for image outputs; it forces the server to load the file as an image.
- `bootstrapStore`: a 404 from `/api/i18n` means "no custom-node translations". The Firebase auth wait matches the timeout used by the router and `WorkspaceAuthGate`, awaits only `isInitialized` (signed-out users resolve immediately), retries once, then reports and lets bootstrap continue.

## Consequences

Reconnects, missing endpoints and stale sessions degrade gracefully instead of hanging or producing unattributable error groups.
