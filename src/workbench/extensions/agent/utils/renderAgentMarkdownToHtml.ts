import { Tokenizer, marked } from 'marked'
import type { Renderer, TokensList } from 'marked'

import { renderMarkdownToHtml } from '@/utils/markdownRendererUtil'

class DoubleTildeTokenizer extends Tokenizer {
  override del(src: string) {
    return src.startsWith('~~') ? super.del(src) : undefined
  }

  override inlineText(src: string) {
    if (!/^~(?!~)/.test(src)) return super.inlineText(src)
    return {
      type: 'text' as const,
      raw: '~',
      text: '~',
      escaped: this.lexer.state.inRawBlock,
    }
  }
}

/** Lexes agent reply markdown, where a single `~` means "about". */
export function lexAgentMarkdown(markdown: string): TokensList {
  return marked.lexer(markdown, {
    ...marked.defaults,
    tokenizer: new DoubleTildeTokenizer(),
  })
}

/** Renders agent reply markdown, striking out only `~~text~~`. */
export function renderAgentMarkdownToHtml(
  markdown: string,
  baseUrl?: string,
  renderTable?: Renderer['table'],
): string {
  return renderMarkdownToHtml(markdown, baseUrl, {
    table: renderTable,
    tokenizer: new DoubleTildeTokenizer(),
  })
}
