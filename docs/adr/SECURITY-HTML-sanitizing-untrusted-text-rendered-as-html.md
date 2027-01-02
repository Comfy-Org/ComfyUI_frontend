# ADR-SECURITY-HTML-sanitizing-untrusted-text-rendered-as-html: Sanitizing untrusted text rendered as HTML

Date: 2026-12-05

## Status

Accepted

## Context

Node progress text and release-note markdown are rendered with `v-html`. Both
can carry untrusted content. These records were moved out of code comments
when the repository adopted a no-comments policy.

## Decision

### `TextPreviewWidget`

Raw `modelValue` text is never treated as author HTML. `[[label|url]]` links
are swapped for placeholders, then the text is HTML-escaped before
linkification, so bracketed text that looks like a tag (`<lora:style:0.8>`)
displays literally instead of being parsed and dropped. `linkifyHtml` matches
only http(s), ftp, file and www URLs, and its URL character class includes
`&` and `;`, so an escaped `&amp;` inside a URL stays in the link and the
`href` decodes to the original URL. A URL that ends in an escaped character
links through the entity without its `;` (`&amp` for `&`, `&lt` for `<`),
leaving the `;` outside the link. The result is
sanitized with DOMPurify against a strict allowlist of `a` and `br` with
`href`, `target` and `rel`, because raw websocket progress text flows into
this widget.

### `markdownRendererUtil`

Values interpolated into HTML attributes or text are escaped so a `"` in an
image or link URL or alt text cannot break out of the quoted attribute and add
attributes such as `style`. Rooted paths, fragments, queries and anything with
a scheme (http, javascript, data) are not rebased onto the base URL, so they
reach the sanitizer in their original form. The exception: with a base URL
set, `resolveMarkdownUrl` rewrites an absolute `comfy.org` URL whose path
starts with `/api/` onto the base URL, keeping its query and fragment.

## Consequences

Any new `v-html` surface fed by server or extension data should escape before
transforming and sanitize with an allowlist sized to what it actually renders.
