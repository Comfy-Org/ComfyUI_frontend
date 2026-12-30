# @comfyorg/account-core

Shared account layer: a framework-free session core that exchanges a signed-in identity for the
workspace-scoped Cloud JWT, plus the package-owned Firebase identity entry. No view layer and no Vue
dependency; the composables and unstyled components ship from `@comfyorg/account-ui`.

## Install from the `next` tag, not `latest`

```bash
npm install @comfyorg/account-core@next
```

Every published version of this package is a prerelease (`1.0.0-alpha.N`), so none of them is
eligible for the `latest` tag. `publish-package-on-merge.yaml` routes a prerelease to `next`, which
is correct, and npm pinned `latest` to the package's very first publish because it always does that
on initial publish.

The result is that a bare `npm install @comfyorg/account-core` resolves `latest` and installs
`1.0.0-alpha.0` from September, which predates most of the exports below. It fails as a **missing
export rather than an error**, which is slow to diagnose. A partner integrating Cloud sign-in lost
time to exactly this.

When a non-prerelease version ships, the release workflow moves `latest` on its own and this stops
mattering. Until then, use `@next` or pin an exact version.

## Entry points

Each export is a separate entry point, so a consumer pulls only what it uses. The common ones are
below; `package.json` lists all of them.

| Entry point            | Use it when                                                                           |
| ---------------------- | ------------------------------------------------------------------------------------- |
| `./oauthPkce`          | A browser page signs in to Cloud as a public OAuth client (authorization code + PKCE) |
| `./session`            | You need the workspace-scoped Cloud JWT with valid-on-read freshness                  |
| `./webSession`         | One raw call against the shared web session at `/api/auth/session`                    |
| `./webSessionIdentity` | The session as state: boot, heartbeat, remembered login, account change               |
| `./requestAuth`        | The credential headers for a single request, by principal and target                  |
| `./sessionTokenMint`   | A service cannot read the cookie and needs a Bearer token                             |
| `./billing`            | Billing calls that should travel on the session cookie                                |
| `./firebase`           | The package-owned Firebase identity entry                                             |

[The web-session guide](https://github.com/Comfy-Org/ComfyUI_frontend/blob/main/packages/account-core/docs/web-session.md) (in the repository, not the published package) covers the shared web session in full, including the error vocabulary and
which host uses which entry point.

## Signing a user in to Comfy Cloud

`./oauthPkce` is the entry point for a third-party or loopback web app that signs a Comfy user in so
calls act as that user. It holds no state: the caller keeps the verifier and `state` across the
redirect and owns where tokens live.

```ts
import {
  createPkceRequest,
  authorizeUrl,
  readAuthorizationResponse,
  exchangeAuthorizationCode,
  refreshAccessToken,
} from '@comfyorg/account-core/oauthPkce'
```

The flow is standard authorization code with PKCE (S256 only), against `https://cloud.comfy.org`.
Two things catch people out:

- **You do not send a scope list.** Scopes live on the client registration server-side, so a wider
  request cannot widen them. The token response echoes a `scope` string you can assert against.
- **Redirect URIs are matched exactly** for `web` clients. Loopback (`native`) clients get
  port variance, so a registered port-less loopback URI admits any dev port.

Access tokens last 15 minutes. Refresh tokens last 30 days, rotate on every use, and replaying an
old one revokes the whole family, so store only the newest value returned. `refreshAccessToken` does not
store tokens: the caller must save `result.tokens.refreshToken` after each successful refresh.
