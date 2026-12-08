# Repository tooling notes

Constraints that code in the `repository-tooling` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Production build

- The build reads `FRONTEND_COMMIT_HASH` first, then `git rev-parse HEAD`, then `unknown`; the variable exists for builds without `.git`, such as Docker containers.
- `ASSET_CACHE_BUST` (`assetCacheBustNames`) inserts its value into every asset name, because content hashes do not change for byte-identical vendor chunks and a 404 pinned by a CDN or browser survives redeploys; only ever increment it, since clearing it restores the poisoned names, and bumping it invalidates every cached asset for every user.
- The HTML entry does not preload `vendor-three`, `vendor-xterm`, `vendor-tiptap`, `vendor-chart` and `vendor-yjs`; they load when their feature is used, and dynamic imports are not filtered.
- `IS_NIGHTLY` marks a nightly build, which comes from `main`; RC and stable builds come from `core/*`. The release workflows derive it from the branch, and it can be set by hand to test.
- In `scripts/qa-desktop-frontend.ts`, Desktop 2.0 local installs run the `frontend-dist` (localhost) artifact and `frontend-dist-desktop` is the Desktop v1 distribution.
- Non-production CI builds call the staging API but the testcloud Cloud API, so testing against one environment needs its own local build (`QaEnv`).
- `pnpm qa:desktop-frontend` needs the GitHub CLI. `use <pr|branch>` points a Desktop local install at that commit's CI build, or with `--env staging|testcloud` builds the commit locally for that backend and points the install's API there; `reset` drops the override, `list` prints the installs, `id` prints the installation id, and `--dev` targets a Desktop dev build (`comfyui-desktop-2`).

## Dev server proxy credentials

- `backendProxyConfig` changes the Host header because Cloudflare Access routes on it, so a service token only works on a request carrying the backend's host; with no token configured, the proxy behaves as before.
- Token-bearing routes reject a request whose `Origin` is foreign, or whose `Sec-Fetch-Site` is not same-origin when the browser omits `Origin`, because a foreign page's CORS-simple request (such as `POST /api/interrupt`) still reaches the backend with the token attached.
- A request with neither `Origin` nor `Sec-Fetch-Site` is not from a browser page and is allowed, so curl and scripts can still use the token-bearing proxy.
- `rejectForeignCaller` writes the 403 and reason itself, because Vite turns a `false` bypass result into a bare 404.
- The dev server answers `/api/extensions` with an empty list, because the extension modules the backend lists are not served by Vite.
- `bypass` is a single slot, so a token-bearing route that owns its own `bypass` must call the guard explicitly.
- A cross-origin `/ws` upgrade is rejected whenever credentials are attached (`authenticatedWsGuard`), because browsers do not apply the same-origin policy to WebSocket handshakes; an unconfigured checkout's `/ws` is unchanged.
- The agent proxy (`build/devAgentConfig.ts`) adds the local agent session token, so only the dev server's own pages may use it, by the same `Origin`/`Sec-Fetch-Site` rule.
- The discovery file read by `build/devAgentDiscovery.ts` mirrors `localdb.DiscoveryFile` in Comfy-Org/cloud.
- `readAgentDiscoveryToken` is uncached, because an mtime cache cannot tell apart two writes in one timestamp tick, which a fast agent restart produces; parse errors are dropped because their message would quote the token.
- `handleGcsRedirect` fetches a GCS redirect server-side to avoid CORS, forwarding Range headers and relaying partial content so ranged reads behave as in production.
- `build/devAgentTokenRotation.test.ts` uses `node:http` because `vitest.network.setup.ts` blocks `fetch`; `scripts/vite-config-cloudflare-access.test.ts` drives the real `bypass` and `configure` hooks.

## Locale scripts

- `rebuildObject` in `scripts/i18n/locale-tree.ts` rebuilds objects with `Object.fromEntries`, which defines own data properties, so a key such as `__proto__` survives instead of invoking the prototype setter.
- `mapWithConcurrency` in `scripts/i18n/translate.ts` stops dispatching after the first failure so a fatal error does not keep spending paid translation API requests, and waits for in-flight tasks before rethrowing; es-toolkit's `mapAsync` dispatches every item up front and would change cost on failure.

## ESLint configuration

- `tailwindTokenUtilityPrefixPattern` checks only utilities that resolve a theme token, so `text-danger` without `--color-danger` fails while custom CSS hooks (`side-bar-button`, `lg-node`, PrimeIcons `pi-*`) stay allowed.
- `.oxlintrc.json` `ignorePatterns` is the one ignore list for both linters; the oxlint flat configs only switch off ESLint rules oxlint already runs.
- The `toLocale*String` ban is a syntax rule because syntax cannot tell a `Date` from a number; formatting belongs to `src/utils/dateTimeUtil.ts`, `src/utils/numberUtil.ts` and vue-i18n `d()`/`n()`.
- vue-i18n `no-missing-keys` checks that a path exists, not that it reaches a string, so `t('g')` passes.
- `no-missing-keys` excludes `packages/**`, because shared packages are consumed against all three catalogs, except `packages/mask-editor/src/ui/**`, which is checked against the app catalog.
- ESLint's `--cache` keys on file content and config, not catalog content, so a removed catalog key can survive a cache hit; use `--no-cache` or clear the cache to surface it locally.
- `cwd` is pinned to the config directory because `localeDir` resolves against ESLint's cwd, and a workspace-local run would otherwise find no catalog and report nothing.
- better-tailwindcss `enforce-consistent-line-wrapping` is off because it conflicts with oxfmt; `enforce-canonical-classes` runs with `collapse: false` because collapse is an unmemoized subset search costing about 30 s per lint.
- `scripts/eslintScope.ts` includes `.ts` sources under `src`, `apps` and `packages` because better-tailwindcss also reads class strings from `cn()`/`cva()` calls.
- For `.vue` files, `no-undef` is off because vue-tsc owns undefined-name checks, and `unused-imports/no-unused-imports` runs in ESLint because oxlint cannot see template usages.
- Flat config replaces a rule's options per file, so a restricted-syntax entry placed after the channels block must repeat the channel restrictions and add its own.

## Generated lint catalog

- `scripts/i18n/eslint-generated-messages.js` is shaped the way `buildLocale()` in `src/i18n.ts` nests it, while `main.json` stays a plain JSON `localeDir` entry so edits refresh live.
- The plugin caches the generated module by its own mtime, so regenerating with `pnpm collect-i18n` needs an ESLint server restart.
- The file must stay `.js`: the plugin's loader handles only `.js`, `.json` and `.yaml`, and any other extension crashes ESLint.

## knip and lint-staged

- `knip.config.ts` lists `xcode-select` as an optional host tool the recorder probes for and degrades without.
- knip ignores `tools/devtools/web/**`, because ComfyUI loads that directory as the devtools custom node's `WEB_DIRECTORY`, so most of its files have no importer.
- knip ignores `packages/comfyui-api-types/src/generated/**` because openapi-ts emits request/response wrappers and a barrel even for the single admitted operation; `packages/comfyui-api-types/src/index.ts` re-exports what is consumed.
- lint-staged calls the config once per concurrent chunk in one process, so `repoWide` claims each fixed-scope command once and only the first matching chunk runs it.
- `skipCanonicalClasses` turns `enforce-canonical-classes` off locally because it costs a ~4.5 s Tailwind warm-up per ESLint process; the CI lint job runs it with `--fix` and commits the result, so canonical-class fixes arrive from CI.
- Unused-directive reporting stays off in lint-staged, or `--fix` would strip the directives that silence the rule in the full run.
- `packageTypecheckScripts` also rechecks the root, because the root program consumes those packages.

## Repository oxlint plugins

- Plugin tests (`comfyIngestTypes.test.ts`, `comfyPageSetup.test.ts`) run oxlint's Node entry directly, because the `.bin` shim is a `.cmd` on Windows and cannot be spawned bare.
- Plugin test probes are written into trees `pnpm lint` really lints and checked through the repo's `.oxlintrc.json`, so a scoping or severity regression fails the test.
- Plugin tests pin `--format`, because oxlint picks its renderer from the environment (compact for agent CLIs, graphical in CI).
- Plugin tests count only diagnostics that carry a `code`, because oxlint's suppressions-file summary diagnostic ("new violations not covered…") has none.
- `browser_tests` has its own overrides block whose `jsPlugins` merge with the root list; the tests pin that the rule reaches fixtures.
- `no-duplicate-ingest-type` resolves same-file key aliases only; keys behind an import or mapped type are unreadable without type information and are never reported.
- `no-duplicate-ingest-type` reports a key omitted from a generated type and re-declared locally as drift; `Omit<G, K> & Partial<Pick<G, K>>` re-declares nothing and stays clean.
- An exempt published-types JSDoc is kept only for a contract the name and type cannot show (units, coordinate space, side effects, the meaning of `null`, ordering, ownership) and deleted when it restates the name or signature; `@deprecated` and its replacement pointer always stay.
- `comfyPageSetup` exists because `comfyPageFixture` already calls `comfyPage.setup()` before each test, and a second call re-navigates and clears storage; vary startup with `test.use({ initialSettings, initialFeatureFlags })` or a fixture option instead.

## comfyui-api-types generation

- openapi-ts writes to `packages/comfyui-api-types/src/generated/`, never `src/`, because the generator's `clean` option wipes its output directory and `packages/comfyui-api-types/src/index.ts` is hand-written.
- `packages/comfyui-api-types/scripts/check-pin.mjs` computes the spec hash in Node rather than with `sha256sum`, which is absent on macOS and would fail the pre-push hook there for a reason unrelated to drift.

## SDK package publishing

- `account-core` keeps `ingest-types` external, so schema changes ship through the `ingest-types` release alone.
- `definePublishedPackageConfig` builds one ES entry per published export and rewrites declaration specifiers (`#/` and extensionless relative ones) to the emitted `.js`, so `nodenext` consumers resolve them.
- `packages/account-core/scripts/publishableTarball.ts` is the single pure definition of "publishable" for the dist-shipping tarballs (`account-core`, `billing-contract`, `ingest-types`); the pack smoke test and `checkPublishable.ts` both hand it the packed file list and manifest, so they enforce identical rules.
- `@comfyorg/design-system` deliberately publishes `packages/design-system/src/css`, `packages/design-system/src/icons` and `packages/design-system/src/workspaceAvatar.ts`, so it keeps its own allowlist in `.github/workflows/ci-design-system-pack.yaml`; another package that ships non-dist files gets its own allowlist rather than an exception in `publishableTarball.ts`.
- `smokePack.ts` excludes `@comfyorg/account-ui/billing/stripe` and `billing/checkout` from the plain-Node import check, because `@stripe/stripe-js` has no `exports` map and Node ESM refuses its `pure` directory specifier; a new Stripe-backed `account-ui` entry joins that bundler-only list.
- `account-ui/vite.config.ts` keeps Vue, VueUse, Reka and the sibling packages external, because a bundled Vue gives the consumer two runtimes and the billing composables' injection keys are compared by identity; any new stateful dependency must be external too.
- `account-ui` bundles the stateless class recipes (`design-system` variants, `tailwind-utils` `cn`), because neither ships a build a plain consumer can import.

## Third-party code provenance

- Licence notices that a licence requires to travel with the code are not comments under the no-comments policy and stay in the files; the MIT headers in `linkFixer.ts`, `async.ts` and `draggableList.ts` are `/*!` blocks so the bundler preserves them; before copying more third-party code, record its origin and licence here.
- `TransitionCollapse.vue` is adapted from https://stackoverflow.com/a/71426342/22392721 under CC BY-SA, which requires attribution; the attribution must ship with the source and is exempt from comment removal.
- `src/scripts/ui/draggableList.ts` is derived from TahaSh/drag-to-reorder under the MIT licence; its licence notice must remain in the file and is exempt from comment removal.
- `src/utils/linkFixer.ts` is adapted from rgthree-comfy's `link_fixer.ts` (commit `b84f39c7c224de765de0b54c55b967329011819d`), MIT, copyright 2023 Regis Gaughan, III; its MIT notice stays at the top of the file.
- `src/base/common/async.ts` (`runWhenGlobalIdle` and its `requestIdleCallback` fallback) is adapted from `async.ts` in microsoft/vscode, MIT, copyright 2015 - present Microsoft Corporation; its MIT notice stays at the top of the file.
- `createUuidv4` in `src/utils/uuid.ts` uses the `getRandomValues` fallback from jed's UUID gist (gist 982883, comment 852670).
- `src/components/node/NodePreview.vue` took its layout from ComfyUI-N-Sidebar `app/js/functions/sb_fn.js` (commit `7ae7da4a9761009fb6629bc04c683087a3e168db`).

## Production sourcemaps

- `vite.config.mts` generates production sourcemaps as `hidden`, with no `sourceMappingURL` comment, so browsers never request them and production has no `/assets/*.js.map` 404 noise. Public maps with the comment would bring the noise back and publish the maps, and no maps would leave Cloud production stack traces unreadable.
- Symbolication comes from uploading the maps to both the staging and production Sentry projects, so Cloud production stack traces depend on that upload being configured and succeeding. Re-enabling the comment or serving the maps reopens this rule.
- The Sentry upload runs for cloud builds outside `NODE_ENV=development` that have a complete upload configuration, and in those builds a partial configuration fails the build rather than shipping unsymbolicated code. Non-cloud builds, development builds and cloud builds with no Sentry configuration skip the upload, and development builds do not validate the configuration.
- Coverage builds restore the `sourceMappingURL` comment, because monocart follows it to map V8 coverage to `src/**`.
- `GENERATE_SOURCEMAP=false` turns generation off, so there is nothing to upload and coverage builds get no comment, but it does not skip the Sentry configuration check.

## Published-types JSDoc exemption

- The `no-comments` oxlint rule (`tools/oxlint-plugins/noComments.ts`) reports every comment except JSDoc on an exported symbol in a file that ships in `@comfyorg/comfyui-frontend-types`, because extension authors read that JSDoc in their editors and the names it documents cannot be renamed without breaking custom nodes. Line comments, block comments and non-exported JSDoc in those files are still reported.
- `publishedTypes.ts` derives the exempt scope from the types build inputs: exports of every file in the TypeScript program rooted at `src/types/index.ts` under `tsconfig.types.json`, plus `declare global` and `declare module` blocks in any other file `tsconfig.types.json` includes, because the bundle carries those augmentations (for example `axios-augmentation.d.ts`) without an import. A hand-kept list would drift and need its own drift check, tracing what `vite-plugin-dts` emits would reimplement the bundler, and matching JSDoc text against the bundle matches non-shipped files such as `src/scripts/app.ts`.
- The import closure is wider than what the bundler emits, so a few non-shipped exports are exempt too.
- The published-types scope is built once per lint process, only when a run reaches an exported JSDoc, and costs about 2 s.
- The `no-comments` rule cannot judge whether an exempt JSDoc earns its place; review does.
