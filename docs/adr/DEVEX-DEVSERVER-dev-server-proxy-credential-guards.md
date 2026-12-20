# ADR-DEVEX-DEVSERVER-dev-server-proxy-credential-guards: Dev Server Proxy Credential Guards

Date: 2026-12-05

## Status

Accepted

## Context

The Vite dev server can attach a Cloudflare Access service token and a local agent session token to proxied requests. That turns it into an authenticated relay that any page in the browser could use. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### Access token forwarding (`vite.config.mts`, `build/cloudflareAccess.ts`)

`backendProxyConfig` changes the Host header because Cloudflare routes on it, so a token only works on a request carrying the backend's host. With no token configured, the proxy behaves exactly as it did before.

### Foreign-caller rejection (`isCrossOrigin`, `isForeignCaller`, `rejectForeignCaller`, `authenticatedWsGuard`)

A foreign page cannot read a cross-origin response, but its request still reaches the backend with the token attached, so a CORS-simple `POST /api/interrupt` causes a real side effect. Token-bearing routes reject a request whose `Origin` is foreign, or whose `Sec-Fetch-Site` is not same-origin when the browser omits `Origin` on a simple GET. A request with neither header is not from a browser page and is allowed. Rejection writes the 403 and reason itself because Vite turns a `false` bypass result into a bare 404. `bypass` is a single slot, so routes that own one call the guard themselves. Browsers do not apply the same-origin policy to WebSocket handshakes, so a cross-origin `/ws` upgrade is rejected whenever credentials are attached; an unconfigured checkout's `/ws` is unchanged.

### Local agent token (`build/devAgentConfig.ts`, `build/devAgentDiscovery.ts`)

The agent proxy adds the session token, so only the dev server's own pages may use it, by the same `Origin`/`Sec-Fetch-Site` rule. The discovery file mirrors `localdb.DiscoveryFile` in Comfy-Org/cloud. `readAgentDiscoveryToken` is uncached because an mtime cache cannot tell apart two writes in one timestamp tick, which a fast agent restart produces. Parse errors are dropped because their message would quote the token.

### GCS redirects (`handleGcsRedirect`)

A GCS redirect is fetched server-side to avoid CORS, forwarding Range headers and relaying partial content so ranged reads behave as in production, where the browser talks to GCS directly.

### Tests

`build/devAgentTokenRotation.test.ts` uses `node:http` because `vitest.network.setup.ts` blocks `fetch`. `scripts/vite-config-cloudflare-access.test.ts` drives the real `bypass` and `configure` hooks and writes results to stdout directly because the config's import graph decorates console output.

## Consequences

- Non-browser clients (curl, scripts) can still use the token-bearing proxy.
- Any new token-bearing route with its own `bypass` must call the guard explicitly.
