# ADR-DEVEX-I18N-locale-script-safety: Locale Script Safety

Date: 2026-12-05

## Status

Accepted

## Context

The i18n scripts rebuild locale trees and call a paid translation API. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

- **`scripts/i18n/locale-tree.ts` (`rebuildObject`).** Objects are rebuilt with `Object.fromEntries`, which defines own data properties, so a key such as `__proto__` survives instead of invoking the prototype setter.
- **`scripts/i18n/translate.ts` (`mapWithConcurrency`).** Unlike es-toolkit's `mapAsync`, which dispatches every item up front, the pool stops dispatching after the first failure so a fatal error does not keep spending API requests, and waits for in-flight tasks before rethrowing so no work outlives the call.

## Consequences

- Replacing `mapWithConcurrency` with a library helper would change cost on failure.
