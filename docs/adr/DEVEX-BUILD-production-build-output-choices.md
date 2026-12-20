# ADR-DEVEX-BUILD-production-build-output-choices: Production Build Output Choices

Date: 2026-12-05

## Status

Accepted

## Context

`vite.config.mts` and the Desktop QA script make choices about build identity, asset names, sourcemaps and preloading that respond to incidents and external systems. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

- **Commit hash.** The build reads `FRONTEND_COMMIT_HASH` first, then `git rev-parse HEAD`, then `unknown`. The variable exists for builds without `.git`, such as Docker containers.
- **`ASSET_CACHE_BUST` (`assetCacheBustNames`).** Content hashes do not change for byte-identical vendor chunks, so a 404 pinned by a CDN or browser (IR-105) survives redeploys. Setting the variable inserts its value into every asset name. Only ever increment it; clearing it restores the poisoned names.
- **Sourcemaps.** Cloud builds outside `NODE_ENV=development` with a complete Sentry upload configuration upload sourcemaps to both the staging and production Sentry projects; in those builds a partial configuration fails the build. Non-cloud builds, development builds and cloud builds with no Sentry configuration skip the upload, and development builds do not validate the configuration. They are generated as `hidden`, so the `sourceMappingURL` comment is not emitted; this removed the `/assets/*.js.map` 404 noise in production without losing symbolication. Coverage builds restore the comment because monocart follows it to map V8 coverage to `src/**`. `GENERATE_SOURCEMAP=false` turns off sourcemap generation, so there are no maps to upload and coverage builds get no comment; it does not skip the Sentry configuration check, so a partial configuration still fails a non-development cloud build.
- **Module preload.** The HTML entry does not preload `vendor-three`, `vendor-xterm`, `vendor-tiptap`, `vendor-chart` and `vendor-yjs`; they load when their feature is used. Dynamic imports are not filtered.
- **Desktop QA builds (`scripts/qa-desktop-frontend.ts`).** Desktop 2.0 local installs run the `frontend-dist` (localhost) artifact; `frontend-dist-desktop` is the Desktop v1 distribution. Non-production CI builds call the staging API but the testcloud Cloud API, so testing against one environment needs its own local build (`QaEnv`).

## Consequences

- Bumping `ASSET_CACHE_BUST` invalidates every cached asset for every user.
- Cloud production stack traces depend on the Sentry upload being configured and succeeding, since browsers cannot load maps.
