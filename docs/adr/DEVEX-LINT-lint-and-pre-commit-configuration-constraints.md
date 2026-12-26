# ADR-DEVEX-LINT-lint-and-pre-commit-configuration-constraints: Lint and Pre-commit Configuration Constraints

Date: 2026-12-05

## Status

Accepted

## Context

The ESLint, oxlint, knip and lint-staged configurations and the repository's own oxlint plugins encode choices forced by tool behaviour. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### `eslint.config.ts`

- **Tailwind token utilities.** `tailwindTokenUtilityPrefixPattern` checks only utilities that resolve a theme token, so `text-danger` without `--color-danger` fails while custom CSS hooks (`side-bar-button`, `lg-node`, PrimeIcons `pi-*`) stay allowed.
- **Shared ignores.** `.oxlintrc.json` `ignorePatterns` is the one ignore list for both linters; the oxlint flat configs only switch off ESLint rules oxlint already runs.
- **`toLocale*String` ban.** It is a syntax rule because syntax cannot tell a `Date` from a number. Formatting belongs to `src/utils/dateTimeUtil.ts`, `src/utils/numberUtil.ts` and vue-i18n `d()`/`n()`.
- **vue-i18n `no-missing-keys`.** The rule checks that a path exists, not that it reaches a string, so `t('g')` passes. `packages/**` is excluded because shared packages are consumed against all three catalogs, except `packages/mask-editor/src/ui/**`, which is checked against the app catalog. ESLint's `--cache` keys on file content and config, not catalog content, so a removed key can survive a cache hit. `cwd` is pinned to the config directory because `localeDir` resolves against ESLint's cwd, and a workspace-local run would otherwise find no catalog and report nothing.
- **better-tailwindcss.** `enforce-consistent-line-wrapping` is off because it conflicts with oxfmt. `enforce-canonical-classes` runs with `collapse: false` because collapse is an unmemoized subset search costing about 30 s per lint.
- **`.vue` files.** `no-undef` is off because vue-tsc owns undefined-name checks in script blocks. `unused-imports/no-unused-imports` runs in ESLint for `.vue` only, because oxlint cannot see template usages.
- **Restricted-syntax ordering.** Flat config replaces a rule's options per file, so an entry placed after the channels block must repeat the channel restrictions and add its own.

### `scripts/eslintScope.ts`

better-tailwindcss also reads class strings from `cn()`/`cva()` calls, so `.ts` sources under `src`, `apps` and `packages` are in its scope.

### `scripts/i18n/eslint-generated-messages.js`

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

## Consequences

- Removing a catalog key may need `--no-cache` or a cache clear to surface missing-key errors locally.
- Canonical-class fixes arrive from CI rather than the pre-commit hook.
- Plugin rule tests are slower than in-memory rule tests but catch configuration scoping regressions.
