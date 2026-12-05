# Markdown rendering and sanitization (shared technical module) notes

Constraints that code in the `markdown-rendering` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## URL and attribute handling

- `markdownRendererUtil` escapes values interpolated into HTML attributes or text, so a `"` in an image or link URL or alt text cannot break out of the quoted attribute and add attributes such as `style`.
- Rooted paths, fragments, queries and anything with a scheme (http, javascript, data) are not rebased onto the base URL, so they reach the sanitizer in their original form.
- Exception: with a base URL set, `resolveMarkdownUrl` rewrites an absolute `comfy.org` URL whose path starts with `/api/` onto the base URL, keeping its query and fragment.
