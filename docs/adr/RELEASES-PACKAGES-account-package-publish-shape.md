# ADR-RELEASES-PACKAGES-account-package-publish-shape: Account Package Publish Shape

Date: 2026-12-05

## Status

Accepted

## Context

`@comfyorg/account-core`, `@comfyorg/account-ui`, `@comfyorg/billing-contract` and `@comfyorg/ingest-types` publish to npm from this repository. Their build and pack scripts made several choices about what a tarball may contain and what a consumer resolves. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### `packages/account-core/scripts/publishableTarball.ts` is the single definition of "publishable"

The dist-only rules apply to the three dist-shipping tarballs (`account-core`, `billing-contract`, `ingest-types`). `@comfyorg/design-system` deliberately publishes `packages/design-system/src/css`, `packages/design-system/src/icons` and `packages/design-system/src/workspaceAvatar.ts`, which these rules would reject, so it keeps its own allowlist in `.github/workflows/ci-design-system-pack.yaml`. The module is pure: the pack smoke test and the per-package CI check (`checkPublishable.ts`) both hand it the packed file list and manifest, so they enforce identical rules.

### Bundler-only entries in `smokePack.ts`

`@stripe/stripe-js` publishes no `exports` map, so `@stripe/stripe-js/pure` is a directory specifier that Node ESM refuses (`ERR_UNSUPPORTED_DIR_IMPORT`) while bundlers resolve it. `@comfyorg/account-ui/billing/stripe` and `@comfyorg/account-ui/billing/checkout` (which renders the same form) are therefore excluded from the plain-Node import check and covered only by the typed consumer. The exclusion is about the provider's packaging, not ours.

### Test fixture split in `account-core/src/core/__fixtures__`

The session client builder (`sessionClientFixture.ts`) lives apart from the data fakes (`sessionFakes.ts`) so the pure-module suites (credential cache, mint coordinator, state machine) do not evaluate the whole client graph.

### `account-ui/vite.config.ts` externals

Vue, VueUse, Reka and the sibling packages resolve from the consumer's tree. A bundled Vue would give the consumer two runtimes, and the billing composables' injection keys are compared by identity. The stateless class recipes (`design-system` variants, `tailwind-utils` `cn`) are bundled, because neither ships a build a plain consumer can import.

## Consequences

- A package that legitimately ships non-dist files needs its own allowlist rather than an exception in `publishableTarball.ts`.
- Adding a Stripe-backed entry to `account-ui` requires adding it to the bundler-only list.
- Adding a stateful dependency to `account-ui` requires marking it external, or consumers get duplicate instances.
