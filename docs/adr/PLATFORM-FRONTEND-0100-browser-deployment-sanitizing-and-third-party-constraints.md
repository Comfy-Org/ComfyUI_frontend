# ADR-PLATFORM-FRONTEND-0100: Browser, deployment, sanitizing and third-party constraints

Date: 2026-12-05

## Status

Accepted

## Context

Several low-level helpers, shared utilities and rendering paths are shaped by
browser behaviour, hosting setups, untrusted input, vue-i18n's compiler, or
third-party licences rather than by our own design. Locales load lazily, node
definition text comes from both generated catalogs and the live backend, and
stored locale settings can predate the current build. These decisions were
recovered from code comments in the comment purge.

## Decision

### Browser behaviour

- **`installTranslationSafeDomOps`**: browser page translation moves or
  detaches text nodes that Vue still references, which makes `insertBefore`
  throw. The patch makes `insertBefore` tolerate such reference nodes.
- **`isCanvasGestureWheel`**: on macOS trackpads, `ctrl/meta + wheel` (pinch)
  triggers page zoom, which pushes fixed-position UI such as the actionbar off
  screen until reload, and a horizontal-dominant swipe triggers back/forward
  navigation away from the workflow. Components that otherwise let the browser
  scroll natively must still suppress the default for these gestures. On a tie
  (`|deltaX| == |deltaY|`, including idle 0/0 frames) native vertical scroll
  wins. ADR-GRAPH-CANVAS-0094 holds the canvas forwarding rule built on this.
- **`parseIsoDateSafe`**: some JavaScript `Date` parsers reject fractional
  seconds that are not exactly three digits (`10:04:55.6Z`,
  `10:04:55.6513Z`). The fraction is normalized to milliseconds before
  parsing.
- **`parseUrl`**: `URL.parse` is missing on Chrome < 126 and Safari < 18, so a
  try/catch wrapper around `new URL` is used.
- **External script loading (`createScriptLoader`)**: when a matching script
  tag already exists, its load or error event may already have fired, and the
  global may arrive after load, so readiness is polled under the shared
  timeout.

### Deployment and hosting

- **`downloadFile` and `openFileInNewTab`**: cloud assets are served
  cross-origin (GCS), where an anchor `download` attribute is ignored, so cloud
  downloads fetch the asset as a blob first. Opening a cloud file in a new tab
  also goes through a blob, because a GCS redirect would trigger a download
  instead of displaying the file. The tab is opened synchronously before the
  fetch, since browsers block `window.open` after an `await`, and is navigated
  to the blob URL when the fetch completes.
- **`LogsTerminal`**: the logs terminal enforces a minimum of 80 columns so
  output stays readable in Colab-sized containers (comfyanonymous/ComfyUI#6396).
- **App workflow suffix (`formatUtil`)**: the backend stores no metadata
  alongside a user workflow file, so the `.app.json` extension encodes App
  Mode.
- Router base path rules are in ADR-WORKBENCH-SHELL-0109.

### Untrusted text rendered as HTML

Node progress text and release-note markdown are rendered with `v-html` and
can carry untrusted content.

- **`TextPreviewWidget`**: raw `modelValue` text is never treated as author
  HTML. `[[label|url]]` links are swapped for placeholders, then the text is
  HTML-escaped before linkification, so bracketed text that looks like a tag
  (`<lora:style:0.8>`) displays literally instead of being parsed and dropped.
  `linkifyHtml` matches only http(s), ftp, file and www URLs, and its URL
  character class includes `&` and `;`, so an escaped `&amp;` inside a URL
  stays in the link and the `href` decodes to the original URL. A URL that
  ends in an escaped character links through the entity without its `;`
  (`&amp` for `&`, `&lt` for `<`), leaving the `;` outside the link. The result
  is sanitized with DOMPurify against a strict allowlist of `a` and `br` with
  `href`, `target` and `rel`, because raw websocket progress text flows into
  this widget.
- **`markdownRendererUtil`**: values interpolated into HTML attributes or text
  are escaped so a `"` in an image or link URL or alt text cannot break out of
  the quoted attribute and add attributes such as `style`. Rooted paths,
  fragments, queries and anything with a scheme (http, javascript, data) are
  not rebased onto the base URL, so they reach the sanitizer in their original
  form. The exception: with a base URL set, `resolveMarkdownUrl` rewrites an
  absolute `comfy.org` URL whose path starts with `/api/` onto the base URL,
  keeping its query and fragment.

### i18n

- **Untrusted locale input**: `loadLocale` accepts only a shipped
  `SupportedLocale`. Arbitrary input (settings, browser preferences) goes
  through `setActiveLocale`, which resolves it to a shipped tag. When that
  clamps a value, it logs a single warning per clamp event, never per missing
  key, so stale stored locales are visible without bringing back the per-key
  spam of #1867. `GraphView` writes the resolved tag back to `Comfy.Locale`,
  because a value from an older build would otherwise leave the language
  dropdown with nothing selected.
- **Backend node text stays out of the message tree**: raw `/object_info` text
  is kept in `backendNodeText`, outside vue-i18n, so English source text never
  reaches the message compiler. It is rebuilt on every fetch, so a field the
  backend stops sending stops resolving from `backendNodeText`; in `en` the
  bundled snapshot can still resolve it.
- **Raw node def text resolves on read**: `display_name` and `description`
  keep raw `/object_info` text and resolve against the active locale on read,
  so a locale switch retitles every def without a refetch.
  ADR-NODE-DEFINITION-0097 holds the storage mechanics of those fields.
- **Resolution order**: for `en`, custom-node `/api/i18n` translations, then
  the live backend value, then the bundled snapshot; the backend value is
  data, returned without compilation. For other locales, translations stay
  authoritative and fall back to the live backend value, not the stale English
  snapshot.
- **Slot fields**: the locale serializer escapes slot `name` and stores
  `tooltip` verbatim. Names are compiled back with `st`; tooltips are read
  uncompiled with `stRaw`, so stored text renders as written, and a tooltip
  that contains `{'@'}` shows that syntax literally.
- **Escaping (`escapeI18nMessage`)**: backslashes are doubled first, because
  since vue-i18n 11 the compiler treats `\` as an escape introducer. Apply it
  exactly once (it is not idempotent), and only to values read through
  `t()`/`st()`; `tm()`/`stRaw()` values are not compiled.
- **Generated namespaces**: `commands`, `nodeDefs` and `settings` in
  `main.json` are overwritten by the generated catalogs at build time, while
  ESLint unions all catalogs. A key placed there would pass lint and resolve
  to nothing, so a test keeps those namespaces out of `main.json`.

### Value formatting

- **Sub-credit charges (`isSubCreditCharge`)**: a charge below one credit
  displays as `<1`, because rounding would show a free run (0) or overstate it
  (1).

### Third-party code

- **Class merging (`cn` in `tailwind-utils`)**: tailwind-merge does not know
  Tailwind's `max-h-none`, so conflicts such as `max-h-[80vh] max-h-none`
  would both survive. The merge config registers `max-h-none` in the `max-h`
  group.
- **Licence notices are obligations, not comments**: `TransitionCollapse.vue`
  is adapted from https://stackoverflow.com/a/71426342/22392721, licensed
  CC BY-SA, which requires attribution. `draggableList.ts` is derived from
  TahaSh/drag-to-reorder under the MIT licence, whose notice must remain in
  the file. Both are exempt from comment removal.

## Consequences

- New locale entry points must go through `setActiveLocale`. Backend-provided
  text must not be merged into the vue-i18n message tree.
- Any new `v-html` surface fed by server or extension data should escape
  before transforming and sanitize with an allowlist sized to what it
  actually renders.
- Changing a shared-utils rule above is a behaviour change for every surface
  that imports `@comfyorg/shared-frontend-utils`.
- Upgrading tailwind-merge should re-check whether the custom group is still
  needed. If an attribution comment is ever removed, the attribution must be
  kept somewhere that ships with the source.
