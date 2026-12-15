import { deburr } from 'es-toolkit'

interface SearchText {
  text: string
  compact: string
  words: string[]
}

interface SearchTerm extends SearchText {
  maxEdits: number
}

type TermMatch = 'literal' | 'typo' | 'approximate'
type FieldMatch = TermMatch | 'none'

const matchOrder: readonly FieldMatch[] = [
  'literal',
  'typo',
  'approximate',
  'none'
]

function toWords(value: string, boundary: RegExp): string[] {
  return value
    .split(boundary)
    .filter(Boolean)
    .map((word) => word.toLocaleLowerCase())
}

function toSearchText(value: string): SearchText {
  const plain = deburr(value)
  const text = plain.toLocaleLowerCase()
  return {
    text,
    compact: text.replace(/[^\p{L}\p{N}]/gu, ''),
    words: [
      ...new Set([
        ...toWords(plain, /[^\p{L}\p{N}]+/u),
        ...toWords(
          plain,
          /[^\p{L}\p{N}]+|(?<=\p{Ll})(?=\p{Lu})|(?<=\p{Lu})(?=\p{Lu}\p{Ll})/u
        )
      ])
    ]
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
      return {
        ...term,
        maxEdits: typoAllowance(term.compact)
      }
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

const approximateThreshold = 0.3
const approximateDistance = 100

function sharedCharacterCount(term: string, text: string): number {
  const available = new Map<string, number>()
  for (const char of text) available.set(char, (available.get(char) ?? 0) + 1)
  let shared = 0
  for (const char of term) {
    const count = available.get(char) ?? 0
    if (count === 0) continue
    available.set(char, count - 1)
    shared++
  }
  return shared
}

function approximateScore(term: string, field: string): number {
  const maxEdits = Math.floor(term.length * approximateThreshold)
  const latestStart = approximateThreshold * approximateDistance + 1
  const text = field.slice(0, latestStart + term.length + maxEdits)
  if (sharedCharacterCount(term, text) < term.length - maxEdits) return Infinity
  let previous = new Uint16Array(text.length + 1)
  let current = new Uint16Array(text.length + 1)
  for (let i = 1; i <= term.length; i++) {
    current[0] = i
    let rowMin = i
    for (let j = 1; j <= text.length; j++) {
      const substitution =
        term[term.length - i] === text[text.length - j] ? 0 : 1
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + substitution
      )
      rowMin = Math.min(rowMin, current[j])
    }
    if (rowMin > maxEdits) return Infinity
    ;[previous, current] = [current, previous]
  }
  let best = Infinity
  for (let end = 0; end <= text.length; end++) {
    const start = Math.max(0, text.length - end - 1)
    best = Math.min(
      best,
      previous[end] / term.length + start / approximateDistance
    )
  }
  return best
}

function matchesApproximately(
  term: SearchTerm,
  fields: readonly SearchText[]
): boolean {
  return fields.some(
    (field) =>
      approximateScore(term.compact, field.compact) <= approximateThreshold
  )
}

function isSubsequence(term: string, word: string): boolean {
  let next = 0
  for (const char of word) if (char === term[next]) next++
  return next === term.length
}

function abbreviatesWord(
  term: SearchTerm,
  fields: readonly SearchText[]
): boolean {
  return fields.some((field) =>
    field.words.some(
      (word) => word[0] === term.compact[0] && isSubsequence(term.compact, word)
    )
  )
}

interface TermsMatch {
  match: FieldMatch
  looseTerms: number
}

function matchTerm(
  term: SearchTerm,
  fields: readonly SearchText[],
  approximate: boolean
): TermsMatch {
  const literal = fields.some(
    (field) =>
      field.text.includes(term.text) ||
      (term.compact !== '' && field.compact.includes(term.compact))
  )
  if (literal) return { match: 'literal', looseTerms: 0 }
  const typo =
    term.maxEdits > 0 &&
    fields.some((field) =>
      field.words.some(
        (word) =>
          word[0] === term.compact[0] &&
          editDistanceToPrefix(term.compact, word, term.maxEdits) <=
            term.maxEdits
      )
    )
  if (typo) return { match: 'typo', looseTerms: 0 }
  if (!approximate || !matchesApproximately(term, fields))
    return { match: 'none', looseTerms: 1 }
  return {
    match: 'approximate',
    looseTerms: abbreviatesWord(term, fields) ? 0 : 1
  }
}

function matchTerms(
  terms: readonly SearchTerm[],
  fields: readonly SearchText[],
  approximate = false
): TermsMatch {
  let result: TermsMatch = { match: 'literal', looseTerms: 0 }
  for (const term of terms) {
    const { match, looseTerms } = matchTerm(term, fields, approximate)
    if (match === 'none') return { match, looseTerms }
    result = {
      match:
        matchOrder.indexOf(match) > matchOrder.indexOf(result.match)
          ? match
          : result.match,
      looseTerms: result.looseTerms + looseTerms
    }
  }
  return result
}

/** Returns whether fields match every term of `query`, ignoring case, accents and punctuation and tolerating typos in long terms; `undefined` for a blank query. */
export function createTermMatcher(
  query: string
): ((fields: readonly string[]) => boolean) | undefined {
  const terms = toSearchTerms(query)
  if (!terms.length) return undefined
  return (fields) =>
    matchTerms(terms, fields.map(toSearchText)).match !== 'none'
}

interface TermSearchMatch<T> {
  item: T
  match: TermMatch
  looseTerms: number
}

/**
 * Like `createTermSearch`, but reports how each result matched. With
 * `approximate`, a term may also match anywhere in a field within
 * 30% of its length in edits; those results come last, with terms that
 * abbreviate a word (`ckpt` for `checkpoint`) ahead of looser ones.
 * `looseTerms` counts the terms that matched neither way.
 */
export function createTermMatchSearch<T>(
  items: readonly T[],
  fieldsOf: (item: T) => readonly string[],
  { approximate = false }: { approximate?: boolean } = {}
): (query: string) => TermSearchMatch<T>[] {
  const index = items.map((item) => ({
    item,
    fields: toCachedSearchTexts(fieldsOf(item))
  }))
  return (query) => {
    const terms = toSearchTerms(query)
    if (!terms.length)
      return items.map((item) => ({
        item,
        match: 'literal' as const,
        looseTerms: 0
      }))
    const tiers: Record<TermMatch, TermSearchMatch<T>[]> = {
      literal: [],
      typo: [],
      approximate: []
    }
    for (const { item, fields } of index) {
      const { match, looseTerms } = matchTerms(terms, fields, approximate)
      if (match !== 'none') tiers[match].push({ item, match, looseTerms })
    }
    return [
      ...tiers.literal,
      ...tiers.typo,
      ...tiers.approximate.sort((a, b) => a.looseTerms - b.looseTerms)
    ]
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
