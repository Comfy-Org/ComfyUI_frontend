# ADR-I18N-locale-loading-and-node-text-resolution: Locale loading and node definition text resolution

Date: 2026-12-05

## Status

Accepted

## Context

Locales load lazily, node definition text comes from both generated catalogs
and the live backend, and stored locale settings can predate the current
build. These records were moved out of code comments when the repository
adopted a no-comments policy.

## Decision

### Untrusted locale input

`loadLocale` accepts only a shipped `SupportedLocale`. Arbitrary input
(settings, browser preferences) goes through `setActiveLocale`, which resolves
it to a shipped tag. When that clamps a value, it logs a single warning per
clamp event, never per missing key, so stale stored locales are visible
without bringing back the per-key spam of #1867. `GraphView` writes the
resolved tag back to `Comfy.Locale`, because a value from an older build would
otherwise leave the language dropdown with nothing selected.

### Backend node text stays out of the message tree

Raw `/object_info` text is kept in `backendNodeText`, outside vue-i18n, so
English source text never reaches the message compiler. It is rebuilt on every
fetch, so a field the backend stops sending stops resolving from
`backendNodeText`; in `en` the bundled snapshot can still resolve it.

### Resolution order

For `en`: custom-node `/api/i18n` translations, then the live backend value,
then the bundled snapshot; the backend value is data, returned without
compilation. For other locales, translations stay authoritative and fall back
to the live backend value, not the stale English snapshot.

### Slot fields

The locale serializer escapes slot `name` and stores `tooltip` verbatim. Names
are compiled back with `st`; tooltips are read uncompiled with `stRaw`, so
stored text renders as written, and a tooltip that contains `{'@'}` shows that
syntax literally.

### Generated namespaces

`commands`, `nodeDefs` and `settings` in `main.json` are overwritten by the
generated catalogs at build time, while ESLint unions all catalogs. A key
placed there would pass lint and resolve to nothing, so a test keeps those
namespaces out of `main.json`.

## Consequences

New locale entry points must go through `setActiveLocale`. Backend-provided
text must not be merged into the vue-i18n message tree.
