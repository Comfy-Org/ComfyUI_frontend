# Run error IDs

Run `pnpm exec tsx scripts/export-error-catalog.ts` from the repository root
after changing resolver IDs. Commit the resulting `error-catalog.json`.
Consumers pin the file to a frontend commit. Schema version 1 maps each
resolved ID to its English copy prefixes in `src/locales/en/main.json`.
A missing model, for example, has both missing-resource and runtime copy.

Preserve unknown-ID fallbacks. The export does not describe the charge or
retry outcome for a particular job. See the [catalog decision](../../../../docs/adr/ERROR-CATALOG-one-catalog-id-for-every-run-error-surface.md).
