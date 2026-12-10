interface SearchText {
  text: string
  compact: string
}

export function toSearchText(value: string): SearchText {
  const text = value.toLocaleLowerCase()
  return { text, compact: text.replace(/[^\p{L}\p{N}]/gu, '') }
}

export function toSearchTerms(query: string): SearchText[] {
  return query.split(/\s+/).filter(Boolean).map(toSearchText)
}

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
