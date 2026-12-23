const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

export function escapeHtml(text: string): string {
  if (!text) return ''
  return text.replace(/[&<>"']/g, (char) => HTML_ESCAPE_MAP[char])
}
