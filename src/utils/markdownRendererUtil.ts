import { default as DOMPurify } from 'dompurify'
import { Renderer, marked } from 'marked'
import type { Tokenizer, Tokens } from 'marked'

const ALLOWED_TAGS = ['video', 'source']
const ALLOWED_ATTRS = [
  'controls',
  'autoplay',
  'loop',
  'muted',
  'preload',
  'poster'
]

type RuntimeLinkToken = Omit<Tokens.Link, 'tokens'> & {
  tokens?: Tokens.Link['tokens']
}

// Escapes a value for safe interpolation into an HTML attribute or text
// node, preventing it from breaking out of a quoted attribute (e.g. a
// markdown image/link whose href or alt text contains a `"` followed by a
// new attribute such as `style="..."`).
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

// Matches relative src attributes in img, source, and video HTML tags
// Captures: 1) opening tag with src=, 2) optional quote, 3) relative path
// Excludes absolute paths (starting with /) and URLs (http:// or https://)
const MEDIA_SRC_REGEX =
  /(<(?:img|source|video)(?:[^>"']|"[^"]*"|'[^']*')*?\ssrc=)(['"]?)(?!(?:[/#?]|[a-z][a-z0-9+.-]*:))([^'"\s>]+)\2/gi

// Rooted paths, fragments, queries, and anything carrying a scheme (http,
// javascript, data, ...) must keep their original form for sanitizing.
const NON_REBASEABLE_HREF = /^(?:[/#?]|[a-z][a-z0-9+.-]*:)/i
const COMFY_ORG_HOST = /(?:^|\.)comfy\.org$/

export function resolveMarkdownUrl(href: string, baseUrl: string): string {
  if (!baseUrl) return href
  if (!NON_REBASEABLE_HREF.test(href)) return `${baseUrl}/${href}`

  try {
    const url = new URL(href)
    if (COMFY_ORG_HOST.test(url.hostname) && url.pathname.startsWith('/api/')) {
      return `${baseUrl}${url.pathname.slice(4)}${url.search}${url.hash}`
    }
  } catch {
    return href
  }

  return href
}

interface MarkdownOverrides {
  table?: Renderer['table']
  tokenizer?: Tokenizer
}

function createMarkdownRenderer(
  baseUrl?: string,
  renderTable?: Renderer['table']
): Renderer {
  const normalizedBase = baseUrl ? baseUrl.replace(/\/+$/, '') : ''
  const renderer = new Renderer()
  renderer.image = ({ href, title, text }) => {
    const src = resolveMarkdownUrl(href, normalizedBase)
    const titleAttr = title ? ` title="${escapeHtml(title)}"` : ''
    return `<img src="${escapeHtml(src)}" alt="${escapeHtml(text)}"${titleAttr} />`
  }
  renderer.link = ({ href, title, tokens, text }: RuntimeLinkToken) => {
    const target = resolveMarkdownUrl(href, normalizedBase)
    const linkText =
      text === href
        ? escapeHtml(target)
        : tokens
          ? renderer.parser.parseInline(tokens)
          : escapeHtml(text)
    const titleAttr = title ? ` title="${escapeHtml(title)}"` : ''
    return `<a href="${escapeHtml(target)}" ${titleAttr} target="_blank" rel="noopener noreferrer">${linkText}</a>`
  }
  if (renderTable) renderer.table = renderTable
  return renderer
}

export function renderMarkdownToHtml(
  markdown: string,
  baseUrl?: string,
  { table, tokenizer }: MarkdownOverrides = {}
): string {
  if (!markdown) return ''

  let html = marked.parse(markdown, {
    renderer: createMarkdownRenderer(baseUrl, table),
    ...(tokenizer && { tokenizer }),
    gfm: true
  }) as string

  if (baseUrl) {
    html = html.replace(
      MEDIA_SRC_REGEX,
      `$1$2${baseUrl.replace(/\/+$/, '')}/$3$2`
    )
  }

  return DOMPurify.sanitize(html, {
    ADD_TAGS: ALLOWED_TAGS,
    ADD_ATTR: [...ALLOWED_ATTRS, 'target', 'rel']
  })
}
