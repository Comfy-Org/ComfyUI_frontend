# App composition and startup notes

Constraints that code in the `app-host` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## URL action loaders (`useUrlActionLoaders`)

- A loader strips its params before any switch or pick reloads the page, or the reload would replay the link. The one exception is the deployment link's own workspace switch, below.
- A loader that triggers a reload returns `true` and the caller stops running loaders, because `location.reload()` does not halt the script and later URL cleanup would land on the live page; one loader's failure never blocks the rest.
- The deployment link is read before the workspace link and owns `?workspace` too; it keeps both params across its own switch reload so the next boot can pick, and nothing, including the sweep, may strip them first.
- Pending checkout recovery runs from `onMounted` after overlays settle, is not awaited (it can take hours), and is skipped when a switch reload is in flight because the active workspace context is already stale.
- New loaders must report reloads and never strip another loader's params.

## Host watchers

- The execution progress watcher in `GraphCanvas` has no `deep: true` because `nodeLocationProgressStates` returns a new record on every progress event; it also depends on `currentGraph`, so stale progress bars clear when navigating back to the root graph.
- The Desktop task-completion watcher in `GraphView` has no `deep: true` because `queueStore.tasks` is a new array on every change and `TaskItemImpl` instances are replaced, never mutated; a producer that starts mutating in place breaks it silently.

## Desktop window

- `navigator.windowControlsOverlay` is a non-standard WICG API that Electron always provides and Firefox and older browsers leave undefined; its `visible` is true when the Desktop window uses the custom window style (`isNativeWindow`).

## Router

- Unknown paths redirect to root and the auth guard routes from there. The reported error message is static so all unmatched paths group into one issue; the path rides along as context, truncated because it is attacker-supplied. It is not redacted, although an unmatched path can hold anything a user or link put there, including a credential: the specific path is the diagnostic, and both error providers already receive it in the page URL, which telemetry scrubs of query strings and credentials but not of path segments.
- `getBasePath`: Desktop always routes from `/`, Cloud uses Vite's build-time `BASE_URL`, and a self-hosted web build uses `window.location.pathname` so it works behind a reverse-proxy subpath such as `http://mysite.com/ComfyUI/`.

## i18n

- `loadLocale` accepts only a shipped `SupportedLocale`. Arbitrary input (settings, browser preferences) goes through `setActiveLocale`, which clamps it to a shipped tag and logs one warning per clamp event, never per missing key, so stale stored locales are visible without the per-key spam of #1867.
- `GraphView` writes the resolved locale tag back to `Comfy.Locale`, because a value from an older build would otherwise leave the language dropdown with nothing selected.
- Node definition `display_name` and `description` keep raw `/object_info` text and resolve against the active locale on read, so a locale switch retitles every def without a refetch.
- The locale serializer escapes slot `name` and stores `tooltip` verbatim. Names are compiled back with `st`; tooltips are read uncompiled with `stRaw`, so a tooltip containing `{'@'}` shows that syntax literally.
- `escapeI18nMessage` doubles backslashes first, because since vue-i18n 11 the compiler treats `\` as an escape introducer. Apply it exactly once (it is not idempotent), and only to values read through `t()`/`st()`; `tm()`/`stRaw()` values are not compiled.
- `commands`, `nodeDefs` and `settings` in `main.json` are overwritten by the generated catalogs at build time while ESLint unions all catalogs, so a key placed there passes lint and resolves to nothing; a test keeps those namespaces out of `main.json`.

## Non-fatal bootstrap reads

- In `bootstrapStore`, a 404 from `/api/i18n` means "no custom-node translations" and does not stop startup.
- The bootstrap Firebase auth wait uses the same timeout as the router and `WorkspaceAuthGate`, awaits only `isInitialized` (signed-out users resolve immediately), retries once, then reports and lets bootstrap continue.

## Backend node text

- `src/i18n.ts` keeps raw backend node text (display names, descriptions, tooltips) in `backendNodeText`, outside the vue-i18n message tree, rebuilt on every fetch. Backend-provided text is never merged into the message tree, because the message compiler treats `{`, `@`, `|` and `\` in arbitrary source text as syntax or a compile error.
- For `en`, node text resolves from custom-node translations (`/api/i18n`), then the live `/object_info` value, returned as data without compilation, then the bundled build-time snapshot, because preferring the snapshot shows text the running backend no longer sends.
- For other locales, translations stay authoritative and fall back to the live backend value, not to the stale English snapshot.
- A field the backend stops sending stops resolving from `backendNodeText`; in `en` the bundled snapshot can still resolve it.
