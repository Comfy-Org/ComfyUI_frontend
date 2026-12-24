import DOMPurify from 'dompurify'

const ALLOWED_TAGS = ['span', 'b', 'i', 'em', 'strong']
const ALLOWED_STYLE_PROPS = new Set([
  'display',
  'color',
  'background-color',
  'padding-left',
  'border-left',
])

const menuSanitizer = DOMPurify(window)

menuSanitizer.addHook('uponSanitizeAttribute', (_node, data) => {
  if (data.attrName !== 'style') return
  data.attrValue = data.attrValue
    .split(';')
    .map((declaration) => declaration.trim())
    .filter((declaration) => {
      const colonIdx = declaration.indexOf(':')
      if (colonIdx === -1) return false
      const prop = declaration.slice(0, colonIdx).trim().toLowerCase()
      return ALLOWED_STYLE_PROPS.has(prop)
    })
    .join('; ')
})

/** Whether a legacy menu label is markup rather than plain text. */
export function isHtmlMenuLabel(label: string): boolean {
  return /<[a-z][\s\S]*>/i.test(label)
}

/** Sanitizes a markup menu label to inline formatting and a few color styles. */
export function sanitizeMenuLabelHtml(html: string): string {
  return menuSanitizer.sanitize(html, {
    ALLOWED_TAGS,
    ALLOWED_ATTR: ['style'],
  })
}

/** The visible text of a markup menu label. */
export function menuLabelText(html: string): string {
  return new DOMParser().parseFromString(html, 'text/html').body.textContent
}
