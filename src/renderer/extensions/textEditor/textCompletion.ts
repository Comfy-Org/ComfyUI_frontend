import type {
  AugmentedWidget,
  TextSuggestion,
  WidgetAugmentation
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

function readSuggestion(entry: unknown): TextSuggestion | undefined {
  if (typeof entry === 'string') return { label: entry, insert: entry }
  if (typeof entry === 'object' && entry !== null) {
    const { label, insert }: { label?: unknown; insert?: unknown } = entry
    if (typeof label === 'string' && typeof insert === 'string')
      return { label, insert }
  }
  return undefined
}

function invalid(message: string) {
  return { ok: false as const, cause: new TypeError(message) }
}

/** Asks one provider for the completions of the query ending at `caret`. */
export function textCompletions(
  completion: TextCompletion,
  {
    text,
    caret,
    widget
  }: { text: string; caret: number; widget: AugmentedWidget }
): { ok: true; value: TextareaCompletion[] } | { ok: false; cause: TypeError } {
  const { delimiters = ',;\n', minQueryLength = 2 } = completion
  const query = completionQuery(text.slice(0, caret), delimiters)
  if (Array.from(query).length < minQueryLength) return { ok: true, value: [] }
  const result: unknown = completion.suggest(query, {
    widget: { ...widget },
    textAfter: text.slice(caret)
  })
  if (!Array.isArray(result))
    return invalid('Widget completion must return an array')
  const suggestions = result.map(readSuggestion)
  const valid = suggestions.filter((suggestion) => suggestion !== undefined)
  if (valid.length !== suggestions.length)
    return invalid(
      'Widget completion must return strings or { label, insert } items'
    )
  const from = caret - query.length
  return {
    ok: true,
    value: valid
      .filter(({ label, insert }) => label !== '' && insert !== '')
      .slice(0, 8)
      .map((suggestion) => ({ ...suggestion, from }))
  }
}
