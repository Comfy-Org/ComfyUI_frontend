import { Renderer } from 'marked'

import { renderMarkdownToHtml } from '@/utils/markdownRendererUtil'

// GFM also strikes out `~text~`, but agent replies write `~` for "about", so
// two approximations in one sentence would cross out the text between them.
const strikeDoubleTildeOnly: Renderer['del'] = function (
  this: Renderer,
  token
) {
  if (token.raw.startsWith('~~'))
    return Renderer.prototype.del.call(this, token)
  return `~${this.parser.parseInline(token.tokens)}~`
}

export function renderAgentMarkdownToHtml(
  markdown: string,
  baseUrl?: string,
  renderTable?: Renderer['table']
): string {
  return renderMarkdownToHtml(markdown, baseUrl, {
    table: renderTable,
    del: strikeDoubleTildeOnly
  })
}
