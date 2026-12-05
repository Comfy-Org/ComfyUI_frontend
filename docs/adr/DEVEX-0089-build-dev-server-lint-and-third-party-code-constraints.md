# ADR-DEVEX-0089: Build, Dev Server, Lint and Third-Party Code Constraints

Date: 2026-12-05

## Status

Accepted

## Context

`vite.config.mts`, the dev server proxy, the i18n scripts, the ESLint, oxlint, knip and lint-staged configurations, and the repository's own oxlint plugins encode choices forced by incidents, external systems and tool behaviour. A few source files are also copied or adapted from other projects. These decisions were recovered from code comments in the comment purge.

## Decision

### Production build output (`vite.config.mts`)

- **Commit hash.** The build reads `FRONTEND_COMMIT_HASH` first, then `git rev-parse HEAD`, then `unknown`. The variable exists for builds without `.git`, such as Docker containers.
- **`ASSET_CACHE_BUST` (`assetCacheBustNames`).** Content hashes do not change for byte-identical vendor chunks, so a 404 pinned by a CDN or browser (IR-105) survives redeploys. Setting the variable inserts its value into every asset name. Only ever increment it; clearing it restores the poisoned names.
- **Sourcemaps.** Cloud builds outside `NODE_ENV=development` with a complete Sentry upload configuration upload sourcemaps to both the staging and production Sentry projects; in those builds a partial configuration fails the build. Non-cloud builds, development builds and cloud builds with no Sentry configuration skip the upload, and development builds do not validate the configuration. Maps are generated as `hidden`, so the `sourceMappingURL` comment is not emitted; this removed the `/assets/*.js.map` 404 noise in production without losing symbolication. Coverage builds restore the comment because monocart follows it to map V8 coverage to `src/**`. `GENERATE_SOURCEMAP=false` turns off sourcemap generation, so there are no maps to upload and coverage builds get no comment; it does not skip the Sentry configuration check, so a partial configuration still fails a non-development cloud build.
- **Module preload.** The HTML entry does not preload `vendor-three`, `vendor-xterm`, `vendor-tiptap`, `vendor-chart` and `vendor-yjs`; they load when their feature is used. Dynamic imports are not filtered.
- **Desktop QA builds (`scripts/qa-desktop-frontend.ts`).** Desktop 2.0 local installs run the `frontend-dist` (localhost) artifact; `frontend-dist-desktop` is the Desktop v1 distribution. Non-production CI builds call the staging API but the testcloud Cloud API, so testing against one environment needs its own local build (`QaEnv`).

### Dev server proxy credential guards

The Vite dev server can attach a Cloudflare Access service token and a local agent session token to proxied requests, which turns it into an authenticated relay any page in the browser could use.

- **Access token forwarding (`vite.config.mts`, `build/cloudflareAccess.ts`).** `backendProxyConfig` changes the Host header because Cloudflare routes on it, so a token only works on a request carrying the backend's host. With no token configured, the proxy behaves exactly as it did before.
- **Foreign-caller rejection (`isCrossOrigin`, `isForeignCaller`, `rejectForeignCaller`, `authenticatedWsGuard`).** A foreign page cannot read a cross-origin response, but its request still reaches the backend with the token attached, so a CORS-simple `POST /api/interrupt` causes a real side effect. Token-bearing routes reject a request whose `Origin` is foreign, or whose `Sec-Fetch-Site` is not same-origin when the browser omits `Origin` on a simple GET. A request with neither header is not from a browser page and is allowed. Rejection writes the 403 and reason itself because Vite turns a `false` bypass result into a bare 404. `bypass` is a single slot, so routes that own one call the guard themselves. Browsers do not apply the same-origin policy to WebSocket handshakes, so a cross-origin `/ws` upgrade is rejected whenever credentials are attached; an unconfigured checkout's `/ws` is unchanged.
- **Local agent token (`build/devAgentConfig.ts`, `build/devAgentDiscovery.ts`).** The agent proxy adds the session token, so only the dev server's own pages may use it, by the same `Origin`/`Sec-Fetch-Site` rule. The discovery file mirrors `localdb.DiscoveryFile` in Comfy-Org/cloud. `readAgentDiscoveryToken` is uncached because an mtime cache cannot tell apart two writes in one timestamp tick, which a fast agent restart produces. Parse errors are dropped because their message would quote the token.
- **GCS redirects (`handleGcsRedirect`).** A GCS redirect is fetched server-side to avoid CORS, forwarding Range headers and relaying partial content so ranged reads behave as in production, where the browser talks to GCS directly.
- **Tests.** `build/devAgentTokenRotation.test.ts` uses `node:http` because `vitest.network.setup.ts` blocks `fetch`. `scripts/vite-config-cloudflare-access.test.ts` drives the real `bypass` and `configure` hooks.

### Locale scripts

- **`scripts/i18n/locale-tree.ts` (`rebuildObject`).** Objects are rebuilt with `Object.fromEntries`, which defines own data properties, so a key such as `__proto__` survives instead of invoking the prototype setter.
- **`scripts/i18n/translate.ts` (`mapWithConcurrency`).** Unlike es-toolkit's `mapAsync`, which dispatches every item up front, the pool stops dispatching after the first failure so a fatal error does not keep spending paid translation API requests, and waits for in-flight tasks before rethrowing so no work outlives the call.

### `eslint.config.ts`

- **Tailwind token utilities.** `tailwindTokenUtilityPrefixPattern` checks only utilities that resolve a theme token, so `text-danger` without `--color-danger` fails while custom CSS hooks (`side-bar-button`, `lg-node`, PrimeIcons `pi-*`) stay allowed.
- **Shared ignores.** `.oxlintrc.json` `ignorePatterns` is the one ignore list for both linters; the oxlint flat configs only switch off ESLint rules oxlint already runs.
- **`toLocale*String` ban.** It is a syntax rule because syntax cannot tell a `Date` from a number. Formatting belongs to `src/utils/dateTimeUtil.ts`, `src/utils/numberUtil.ts` and vue-i18n `d()`/`n()`.
- **vue-i18n `no-missing-keys`.** The rule checks that a path exists, not that it reaches a string, so `t('g')` passes. `packages/**` is excluded because shared packages are consumed against all three catalogs, except `packages/mask-editor/src/ui/**`, which is checked against the app catalog. ESLint's `--cache` keys on file content and config, not catalog content, so a removed key can survive a cache hit. `cwd` is pinned to the config directory because `localeDir` resolves against ESLint's cwd, and a workspace-local run would otherwise find no catalog and report nothing.
- **better-tailwindcss.** `enforce-consistent-line-wrapping` is off because it conflicts with oxfmt. `enforce-canonical-classes` runs with `collapse: false` because collapse is an unmemoized subset search costing about 30 s per lint. `scripts/eslintScope.ts` includes `.ts` sources under `src`, `apps` and `packages` because the plugin also reads class strings from `cn()`/`cva()` calls.
- **`.vue` files.** `no-undef` is off because vue-tsc owns undefined-name checks in script blocks. `unused-imports/no-unused-imports` runs in ESLint for `.vue` only, because oxlint cannot see template usages.
- **Restricted-syntax ordering.** Flat config replaces a rule's options per file, so an entry placed after the channels block must repeat the channel restrictions and add its own.

### Generated lint catalog (`scripts/i18n/eslint-generated-messages.js`)

The generated half of the lint catalog is shaped the way `buildLocale()` in `src/i18n.ts` nests it, while `main.json` stays a plain JSON `localeDir` entry so edits refresh live. The plugin caches this module by its own mtime, so regenerating with `pnpm collect-i18n` needs an ESLint server restart. The file must stay `.js`: the plugin's loader handles only `.js`, `.json` and `.yaml`, and any other extension crashes ESLint.

### `knip.config.ts`

`xcode-select` is an optional host tool the recorder probes for and degrades without. `packages/comfyui-api-types/src/generated/**` is ignored because openapi-ts emits request/response wrappers and a barrel even for the single admitted operation; `packages/comfyui-api-types/src/index.ts` re-exports what is consumed.

### `lint-staged.config.ts`

- lint-staged calls the config once per concurrent chunk in one process, so `repoWide` claims each fixed-scope command once and only the first matching chunk runs it.
- `skipCanonicalClasses` turns `enforce-canonical-classes` off locally because it costs a ~4.5 s Tailwind warm-up per ESLint process; the CI lint job runs it with `--fix` and commits the result. Unused-directive reporting stays off, or `--fix` would strip the directives that silence the rule in the full run.
- `packageTypecheckScripts`: the root program consumes these packages, so a package change also rechecks the root.

### Repository oxlint plugins

- **Plugin tests** (`comfyIngestTypes.test.ts`, `comfyPageSetup.test.ts`) run oxlint's Node entry directly because the `.bin` shim is a `.cmd` on Windows and cannot be spawned bare. Probes are written into trees `pnpm lint` really lints and checked through the repo's `.oxlintrc.json`, so a scoping or severity regression fails the test. `--format` is pinned because oxlint picks its renderer from the environment (compact for agent CLIs, graphical in CI). `browser_tests` has its own overrides block whose `jsPlugins` merge with the root list; the tests pin that the rule reaches fixtures.
- **`no-duplicate-ingest-type`** resolves same-file key aliases only; keys behind an import or mapped type are unreadable without type information and are never reported. A key omitted from a generated type and then re-declared locally is reported as drift; `Omit<G, K> & Partial<Pick<G, K>>` re-declares nothing and stays clean.
- **`no-comments` published-types exemption.** JSDoc on an exported symbol is allowed only in files that ship in `@comfyorg/comfyui-frontend-types`, because extension authors read it in their editors and the names it documents cannot be renamed without breaking custom nodes. `publishedTypes.ts` derives the scope from the types build inputs, so it follows the shipped surface without a hand-kept list or a drift check: exports of every file in the TypeScript program rooted at `src/types/index.ts` under `tsconfig.types.json`, plus `declare global` and `declare module` blocks in any other file `tsconfig.types.json` includes, because the bundle carries those augmentations (for example `axios-augmentation.d.ts`) without an import. The import closure is wider than what `vite-plugin-dts` finally emits; tracing emitted declarations would mean reimplementing the bundler. A JSDoc text match against the built bundle is not a substitute, because duplicated text matches files that do not ship, such as `src/scripts/app.ts`. It is built once per lint process and only when a run reaches an exported JSDoc, costing about 2 s. Line comments, block comments and non-exported JSDoc in those files are still reported. Whether an exempt JSDoc earns its place is a review judgement the rule cannot make: keep it only for a contract the name and type cannot show (units, coordinate space, side effects, the meaning of `null`, ordering, ownership); delete it when it restates the name or signature. `@deprecated` and its replacement pointer always stay.
- **`comfyPageSetup`** exists because `comfyPageFixture` already calls `comfyPage.setup()` before each test. Calling it again re-navigates and clears storage, which caused video-recording timeouts (PR 16711 review). Vary startup with `test.use({ initialSettings, initialFeatureFlags })` or a fixture option instead.

### Third-party code provenance

Licence notices that a licence requires to travel with the code are not comments under the no-comments policy and stay in the files. Other attributions live here:

- `src/utils/linkFixer.ts` is adapted from rgthree-comfy's `link_fixer.ts` (commit `b84f39c7c224de765de0b54c55b967329011819d`), MIT licence, copyright 2023 Regis Gaughan, III. The MIT notice stays at the top of the file.
- `src/base/common/async.ts` (`runWhenGlobalIdle` and its `requestIdleCallback` fallback) is based on `async.ts` in microsoft/vscode (MIT).
- `createUuidv4` in `src/utils/uuid.ts` uses the `getRandomValues` fallback from jed's UUID gist (gist 982883, comment 852670).
- `src/components/node/NodePreview.vue` took its layout from ComfyUI-N-Sidebar `app/js/functions/sb_fn.js` (commit `7ae7da4a9761009fb6629bc04c683087a3e168db`).

Before copying more third-party code, record its origin and licence in this section and keep any notice its licence requires.

## Consequences

- Bumping `ASSET_CACHE_BUST` invalidates every cached asset for every user.
- Cloud production stack traces depend on the Sentry upload being configured and succeeding, since browsers cannot load hidden maps.
- Non-browser clients (curl, scripts) can still use the token-bearing proxy. Any new token-bearing route with its own `bypass` must call the guard explicitly.
- Replacing `mapWithConcurrency` with a library helper would change cost on failure.
- Removing a catalog key may need `--no-cache` or a cache clear to surface missing-key errors locally.
- Canonical-class fixes arrive from CI rather than the pre-commit hook.
- Plugin rule tests are slower than in-memory rule tests but catch configuration scoping regressions.
