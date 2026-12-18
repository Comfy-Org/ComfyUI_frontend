# ADR-EXTENSIONS-NODE-API-0078: Versioned module and pack entry

Date: 2026-12-09

## Status

Proposed

## Context

A custom node pack needs one import whose contract stays fixed while the
editor changes behind it, and one call that gives it a pack-bound context.
[ADR-EXTENSIONS-NODE-API-0070](EXTENSIONS-NODE-API-0070-versioned-node-api-with-document-scoped-handles.md)
served `/comfy/api/v4.js` from a `window.comfy_v4` slot, and made each new
version a copy of the previous contract and implementation in its own
folder. The extension contract in `src/platform/extApi/types.ts` gives a
pack its `ComfyExtensionContext` through an `activate(ctx)` export, one
context per module.

Copying a version copies its bugs and doubles the code a fix must reach. A
context per module splits one pack's registrations and lifetime across its
files, and deactivating a module when another of the same pack activates
ends registrations the pack still uses.

## Decision

### One served module per version

1. `/comfy/api/v4.js` serves 4.0.x. A later minor is `v4_1.js`, a later major
   `v5.js`. There is no unversioned or `latest` module, and no global slot.
2. A served module exports one name, `comfy`, for its whole life. A patch
   adds properties to it, never an export.
3. The module is generated, and holds no logic:

   ```js
   const load = globalThis[Symbol.for('comfyui.nodeApi')]
   export const comfy = await load('v4')
   ```

   `publishedNodeApiPlugin` serves it in development and emits it in a
   build for each name in `src/platform/nodeApi/versionNames.ts`. On a page
   whose host installed no loader, the module fails to evaluate.

4. The import map has one prefix entry, `"/comfy/api/": "%BASE_URL%comfy/api/"`,
   so every version resolves under the configured base path. This is the
   only import map entry; it maps the editor's own modules, not shared
   libraries, so the reasons
   [ADR-EXTENSIONS-PUBLIC-API-0005](EXTENSIONS-PUBLIC-API-0005-bundle-vue-dependencies-in-extensions.md)
   gives for removing the library import map do not apply to it.
5. A pack that must also run on an editor without this module imports it
   with `await import('/comfy/api/v4.js').catch(() => undefined)`.

### One runtime, small versions

6. Everything outside a version folder is the one runtime. A version is a
   frozen object built over it by `createApi(runtime)` in
   `src/platform/nodeApi/<version>/api.ts`. A later version spreads the
   earlier object and replaces what differs; if the runtime's meaning
   changes, the earlier version wraps the new one for that member. No code is
   copied to make a version. This replaces the copy rule of
   ADR-EXTENSIONS-NODE-API-0070, decision 4.
7. `comfy.getApiVersion()` gives the frozen `[major, minor, patch]`.
   `comfy.isApiVersionAtLeast(text)` compares with a version written
   `'v4.0.1'` or `'4.0.1'`, as the Python API spells it; any other text gives
   `undefined`, reported once. `comfy.hasFeature(name)` is `true` for an
   additive feature the version ships, listed in its `features.ts` with the
   patch that added it.
8. A member added after x.y.0 is optional in that version's types and named
   in `features.ts` in the same commit. A call whose meaning must change gets
   `<name>_v2` beside it. `check:types-consumer` compares each version's type
   surface with a committed baseline, and fails on a removal, a changed
   signature, or an addition that is not optional and listed.

### Load the runtime on a pack's first import

9. The host installs the loader before any extension loads. The first
   import of a served module loads and awaits the runtime chunk, and the
   dispatcher replays to it the canvas, the pack list and readiness the host
   has told it so far. A session with
   no pack that imports a served module loads none of the runtime.
   `check:lazy-node-api` fails a build whose host chunk reaches the runtime
   through a static import.

### One context per pack folder

10. A pack is one served folder, `<base>/extensions/<segment>/`, and every
    module below it. A module calls `comfy.registerPack(import.meta)` at its
    top level. The first call from any module of the folder creates the
    context and its `AbortController`; later calls return the same context.
    Registering never deactivates anything.
11. `ctx.pack` is the backend's record for the folder, from
    `GET /extension_packs`, fetched with the script list before pack code
    runs. With no list, or a folder the list names ambiguously, the id is
    `folder:<segment>` and the version `undefined`.
12. `registerPack` never throws. A module outside `/extensions/<segment>/`,
    in a folder the list lacks, or of a pack whose id names a field a node
    saves gets a context whose signal is already aborted with
    `{ reason: 'pack_refused', message }`. Its registrations and storage are
    no-ops, and each refusal is reported once.
13. A module that throws at its top level is reported with its path; the
    pack's other modules, and what this module registered first, stay.
    Deactivating a pack aborts its signal and ends every module's
    registrations; a reload is deactivation, then import.

## Consequences

### Positive

- A fix to the runtime reaches every served version, and a new version adds
  only its own small object, types and feature list.
- A pack's modules share one context, one signal and one lifetime, so a
  multi-file pack registers from any of its files without a shared module of
  its own.
- A session without node API packs pays only for the dispatcher and the
  loader.

### Negative

- A version's behaviour is fixed only through its tests and the surface
  gate, since versions share runtime code rather than freezing a copy.
- The surface gate compares signatures as text, so renaming a type a
  signature uses is reported as a change and needs the baseline regenerated.
- A pack whose folder the backend cannot verify is named `folder:<segment>`,
  so its saved data is keyed by its folder until the backend lists it.

## Separate migration helpers

The preview moves the legacy prompt resolver off `ctx.queue` before the
first stable release. The optional `/comfy/api/v4_migration.js` module
exports `v4_migration`. It shares the loader and requires a live context
from the same runtime. Registrations end with that pack. The helper is
deprecated and outside the official API. It has no entry in the version
list or feature set and will be absent from future API versions.

This gives existing packs a way to remove a monkey patch without making
the replacement a lasting commitment. See the [rewrite guide](../extensions/v4-next.md#moving-away-from-monkey-patches).
Registry eligibility for packs using this module remains undecided.

## Notes

- Once accepted, this ADR and the amendment of
  [ADR-EXT-EDITS-0067](EXT-EDITS-0067-write-only-builders-over-graph-operations.md)
  supersede ADR-EXTENSIONS-NODE-API-0070. It is marked superseded when V4's
  handles are deleted.
