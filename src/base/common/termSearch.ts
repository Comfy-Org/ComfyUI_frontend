import { deburr } from 'es-toolkit'

interface SearchText {
  text: string
  compact: string
  words: string[]
}

interface SearchTerm extends SearchText {
  maxEdits: number
}

type FieldMatch = 'literal' | 'fuzzy' | 'none'

function toSearchText(value: string): SearchText {
  const text = deburr(value).toLocaleLowerCase()
  return {
    text,
    compact: text.replace(/[^\p{L}\p{N}]/gu, ''),
    words: text.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  }
}

const searchTextsByFields = new WeakMap<readonly string[], SearchText[]>()

function toCachedSearchTexts(fields: readonly string[]): SearchText[] {
  const cached = searchTextsByFields.get(fields)
  if (cached) return cached
  const searchTexts = fields.map(toSearchText)
  searchTextsByFields.set(fields, searchTexts)
  return searchTexts
}

function typoAllowance(compact: string): number {
  return /\p{N}/u.test(compact) ? 0 : Math.floor(compact.length / 5)
}

function toSearchTerms(query: string): SearchTerm[] {
  return query
    .split(/\s+/)
    .filter(Boolean)
    .map((value) => {
      const term = toSearchText(value)
      return { ...term, maxEdits: typoAllowance(term.compact) }
    })
}

function editDistanceToPrefix(
  term: string,
  word: string,
  limit: number
): number {
  let beforePrevious: number[] = []
  let previous = Array.from({ length: word.length + 1 }, (_, j) => j)
  for (let i = 1; i <= term.length; i++) {
    const current = [i]
    for (let j = 1; j <= word.length; j++) {
      const substitution = term[i - 1] === word[j - 1] ? 0 : 1
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + substitution
      )
      const transposed =
        i > 1 &&
        j > 1 &&
        term[i - 1] === word[j - 2] &&
        term[i - 2] === word[j - 1]
      if (transposed)
        current[j] = Math.min(current[j], beforePrevious[j - 2] + 1)
    }
    if (Math.min(...current) > limit) return limit + 1
    beforePrevious = previous
    previous = current
  }
  const lastLetter = term[term.length - 1]
  return Math.min(
    limit + 1,
    ...previous.filter((_, j) => j > 0 && word[j - 1] === lastLetter)
  )
}

function matchTerm(
  term: SearchTerm,
  fields: readonly SearchText[]
): FieldMatch {
  const literal = fields.some(
    (field) =>
      field.text.includes(term.text) ||
      (term.compact !== '' && field.compact.includes(term.compact))
  )
  if (literal) return 'literal'
  if (term.maxEdits === 0) return 'none'
  const fuzzy = fields.some((field) =>
    field.words.some(
      (word) =>
        word[0] === term.compact[0] &&
        editDistanceToPrefix(term.compact, word, term.maxEdits) <= term.maxEdits
    )
  )
  return fuzzy ? 'fuzzy' : 'none'
}

function matchTerms(
  terms: readonly SearchTerm[],
  fields: readonly SearchText[]
): FieldMatch {
  let result: FieldMatch = 'literal'
  for (const term of terms) {
    const match = matchTerm(term, fields)
    if (match === 'none') return 'none'
    if (match === 'fuzzy') result = 'fuzzy'
  }
  return result
}

/** Returns whether fields match every term of `query`, ignoring case, accents and punctuation and tolerating typos in long terms; `undefined` for a blank query. */
export function createTermMatcher(
  query: string
): ((fields: readonly string[]) => boolean) | undefined {
  const terms = toSearchTerms(query)
  if (!terms.length) return undefined
  return (fields) => matchTerms(terms, fields.map(toSearchText)) !== 'none'
}

interface TermSearchMatch<T> {
  item: T
  typo: boolean
}

/** Like `createTermSearch`, but flags each result that matched only through typo tolerance. */
export function createTermMatchSearch<T>(
  items: readonly T[],
  fieldsOf: (item: T) => readonly string[]
): (query: string) => TermSearchMatch<T>[] {
  const index = items.map((item) => ({
    item,
    fields: toCachedSearchTexts(fieldsOf(item))
  }))
  return (query) => {
    const terms = toSearchTerms(query)
    if (!terms.length) return items.map((item) => ({ item, typo: false }))
    const literal: TermSearchMatch<T>[] = []
    const fuzzy: TermSearchMatch<T>[] = []
    for (const { item, fields } of index) {
      const match = matchTerms(terms, fields)
      if (match === 'literal') literal.push({ item, typo: false })
      else if (match === 'fuzzy') fuzzy.push({ item, typo: true })
    }
    return [...literal, ...fuzzy]
  }
}

/** Returns a search over `items` that matches like `createTermMatcher`, listing exact matches before typo-tolerant ones, each in their original order; each array `fieldsOf` returns must not be mutated afterwards. */
export function createTermSearch<T>(
  items: readonly T[],
  fieldsOf: (item: T) => readonly string[]
): (query: string) => T[] {
  const search = createTermMatchSearch(items, fieldsOf)
  return (query) => search(query).map(({ item }) => item)
}
