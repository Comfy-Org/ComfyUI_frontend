import type {
  TextSuggestion,
  WidgetAugmentation,
  WidgetAugmentationTarget
} from '@/platform/extensions/widgetAugmentation'

type TextCompletion = Extract<WidgetAugmentation, { kind: 'text-completion' }>

export type TextareaCompletion = TextSuggestion & { from: number }

function queryStart(before: string, delimiter: string): number {
  const index = before.lastIndexOf(delimiter)
  return index < 0 ? 0 : index + delimiter.length
}

function completionQuery(before: string, delimiters: string): string {
  const start = Math.max(
    0,
    ...Array.from(delimiters, (delimiter) => queryStart(before, delimiter))
  )
  return before.slice(start).trimStart()
}

function readSuggestion(entry: unknown): TextSuggestion {
  if (typeof entry === 'string') return { label: entry, insert: entry }
  if (typeof entry === 'object' && entry !== null) {
    const { label, insert }: { label?: unknown; insert?: unknown } = entry
    if (typeof label === 'string' && typeof insert === 'string')
      return { label, insert }
  }
  throw new TypeError(
    'Widget completion must return strings or { label, insert } items'
  )
}

/** Asks one provider for the completions of the query ending at `caret`. */
export function textCompletions(
  completion: TextCompletion,
  {
    text,
    caret,
    widget
  }: { text: string; caret: number; widget: WidgetAugmentationTarget }
): TextareaCompletion[] {
  const { delimiters = ',;\n', minQueryLength = 2 } = completion
  const query = completionQuery(text.slice(0, caret), delimiters)
  if (Array.from(query).length < minQueryLength) return []
  const result: unknown = completion.suggest(query, {
    widget: { ...widget },
    textAfter: text.slice(caret)
  })
  if (!Array.isArray(result))
    throw new TypeError('Widget completion must return an array')
  const from = caret - query.length
  return result
    .map(readSuggestion)
    .filter(({ label, insert }) => label !== '' && insert !== '')
    .slice(0, 8)
    .map((suggestion) => ({ ...suggestion, from }))
}
