# ADR-SHARED-UTILS-shared-frontend-utils-format-and-loading-rules: Shared frontend utils format and loading rules

Date: 2026-12-05

## Status

Accepted

## Context

`@comfyorg/shared-frontend-utils` holds helpers used by the app and other web surfaces. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

- **App workflow suffix (`formatUtil`)**: the backend stores no metadata alongside a user workflow file, so the `.app.json` extension encodes App Mode.
- **i18n escaping (`escapeI18nMessage`)**: backslashes are doubled first, because since vue-i18n 11 the compiler treats `\` as an escape introducer. Apply exactly once (not idempotent), and only to values read through `t()`/`st()`; `tm()`/`stRaw()` values are not compiled.
- **Sub-credit charges (`isSubCreditCharge`)**: a charge below one credit displays as `<1`, because rounding would show a free run (0) or overstate it (1).
- **External script loading (`createScriptLoader`)**: when a matching script tag already exists, its load or error event may already have fired, and the global may arrive after load, so readiness is polled under the shared timeout.
- **URL parsing (`parseUrl`)**: `URL.parse` is missing on Chrome < 126 and Safari < 18, so a try/catch wrapper is used.

## Consequences

Callers depending on these helpers can rely on the rules above; changing them is a behaviour change for every surface that imports the package.
