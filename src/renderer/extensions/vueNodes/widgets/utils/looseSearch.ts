interface SearchText {
  text: string
  compact: string
}

/** Lowercases a value and also keeps a copy with punctuation and whitespace removed. */
export function toSearchText(value: string): SearchText {
  const text = value.toLocaleLowerCase()
  return { text, compact: text.replace(/[^\p{L}\p{N}]/gu, '') }
}

/** Splits a query into whitespace-separated search terms. */
export function toSearchTerms(query: string): SearchText[] {
  return query.split(/\s+/).filter(Boolean).map(toSearchText)
}

/** True when every term appears in one field, literally or with punctuation ignored. */
export function matchesSearchTerms(
  terms: readonly SearchText[],
  fields: readonly SearchText[]
): boolean {
  return terms.every((term) =>
    fields.some(
      (field) =>
        field.text.includes(term.text) ||
        (term.compact !== '' && field.compact.includes(term.compact))
    )
  )
}
