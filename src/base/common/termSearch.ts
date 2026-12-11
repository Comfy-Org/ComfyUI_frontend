import { deburr } from 'es-toolkit'

interface SearchText {
  text: string
  compact: string
  words: string[]
  charMask: number
}

interface CharBits {
  ascii: Int32Array
  other: Map<number, number>
}

interface SearchTerm extends SearchText {
  maxEdits: number
  charBits?: CharBits
}

type TermMatch = 'literal' | 'typo' | 'approximate'

const termMatches: readonly TermMatch[] = ['literal', 'typo', 'approximate']

const approximateThreshold = 0.3
const approximateDistance = 100
const bitParallelLimit = 32

function charMaskOf(text: string): number {
  let mask = 0
  for (let i = 0; i < text.length; i++) mask |= 1 << (text.charCodeAt(i) & 31)
  return mask
}

function bitCount(bits: number): number {
  let count = 0
  for (; bits; bits &= bits - 1) count++
  return count
}

function toWords(value: string, boundary: RegExp): string[] {
  return value
    .split(boundary)
    .filter(Boolean)
    .map((word) => word.toLocaleLowerCase())
}

function toSearchText(value: string): SearchText {
  const plain = deburr(value)
  const text = plain.toLocaleLowerCase()
  const compact = text.replace(/[^\p{L}\p{N}]/gu, '')
  return {
    text,
    compact,
    words: [
      ...new Set([
        ...toWords(plain, /[^\p{L}\p{N}]+/u),
        ...toWords(
          plain,
          /[^\p{L}\p{N}]+|(?<=\p{Ll})(?=\p{Lu})|(?<=\p{Lu})(?=\p{Lu}\p{Ll})/u
        )
      ])
    ],
    charMask: charMaskOf(compact)
  }
}

function reversedCharBits(term: string): CharBits {
  const bits: CharBits = { ascii: new Int32Array(128), other: new Map() }
  for (let i = 0; i < term.length; i++) {
    const code = term.charCodeAt(term.length - 1 - i)
    if (code < 128) bits.ascii[code] |= 1 << i
    else bits.other.set(code, (bits.other.get(code) ?? 0) | (1 << i))
  }
  return bits
}

function toSearchTerms(query: string): SearchTerm[] {
  return query
    .split(/\s+/)
    .filter(Boolean)
    .map((value) => {
      const term = toSearchText(value)
      return {
        ...term,
        maxEdits: /\p{N}/u.test(term.compact)
          ? 0
          : Math.floor(term.compact.length / 5),
        charBits:
          term.compact.length <= bitParallelLimit
            ? reversedCharBits(term.compact)
            : undefined
      }
    })
}

let editRows = [new Int32Array(0), new Int32Array(0), new Int32Array(0)]

function editDistanceToPrefix(
  term: string,
  word: string,
  limit: number
): number {
  const width = word.length + 1
  if (editRows[0].length < width)
    editRows = editRows.map(() => new Int32Array(width))
  let previous = editRows[0]
  for (let j = 0; j < width; j++) previous[j] = j
  for (let i = 1; i <= term.length; i++) {
    const beforePrevious = editRows[(i + 1) % 3]
    const current = editRows[i % 3]
    previous = editRows[(i + 2) % 3]
    const termChar = term.charCodeAt(i - 1)
    current[0] = i
    let rowMin = i
    for (let j = 1; j < width; j++) {
      const wordChar = word.charCodeAt(j - 1)
      let value = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + (termChar === wordChar ? 0 : 1)
      )
      if (
        j > 1 &&
        termChar === word.charCodeAt(j - 2) &&
        term.charCodeAt(i - 2) === wordChar
      )
        value = Math.min(value, beforePrevious[j - 2] + 1)
      current[j] = value
      rowMin = Math.min(rowMin, value)
    }
    if (rowMin > limit) return limit + 1
    previous = current
  }
  return Math.min(...previous.subarray(0, width))
}

function approximateWindow(termLength: number, fieldLength: number): number {
  const latestStart = approximateThreshold * approximateDistance + 1
  const maxEdits = Math.floor(termLength * approximateThreshold)
  return Math.min(fieldLength, latestStart + termLength + maxEdits)
}

function placedScore(
  distance: number,
  termLength: number,
  window: number,
  end: number
): number {
  return (
    distance / termLength + Math.max(0, window - end - 1) / approximateDistance
  )
}

function bitParallelScore(
  bits: CharBits,
  termLength: number,
  field: string
): number {
  const window = approximateWindow(termLength, field.length)
  const highBit = 1 << (termLength - 1)
  let pv = -1
  let mv = 0
  let distance = termLength
  let best = placedScore(distance, termLength, window, 0)
  for (let end = 1; end <= window; end++) {
    const code = field.charCodeAt(window - end)
    const eq = code < 128 ? bits.ascii[code] : (bits.other.get(code) ?? 0)
    const xv = eq | mv
    const xh = (((eq & pv) + pv) ^ pv) | eq
    const ph = mv | ~(xh | pv)
    const mh = pv & xh
    if (ph & highBit) distance++
    else if (mh & highBit) distance--
    pv = (mh << 1) | ~(xv | (ph << 1))
    mv = (ph << 1) & xv
    best = Math.min(best, placedScore(distance, termLength, window, end))
  }
  return best
}

function dynamicProgrammingScore(term: string, field: string): number {
  const maxEdits = Math.floor(term.length * approximateThreshold)
  const window = approximateWindow(term.length, field.length)
  let previous = new Uint16Array(window + 1)
  let current = new Uint16Array(window + 1)
  for (let i = 1; i <= term.length; i++) {
    current[0] = i
    let rowMin = i
    for (let j = 1; j <= window; j++) {
      const substitution = term[term.length - i] === field[window - j] ? 0 : 1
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
  for (let end = 0; end <= window; end++)
    best = Math.min(best, placedScore(previous[end], term.length, window, end))
  return best
}

function matchesApproximately(
  term: SearchTerm,
  fields: readonly SearchText[]
): boolean {
  const { compact, charBits } = term
  const maxEdits = Math.floor(compact.length * approximateThreshold)
  return fields.some(
    (field) =>
      bitCount(term.charMask & ~field.charMask) <= maxEdits &&
      (charBits
        ? bitParallelScore(charBits, compact.length, field.compact)
        : dynamicProgrammingScore(compact, field.compact)) <=
        approximateThreshold
  )
}

function matchTerm(
  term: SearchTerm,
  fields: readonly SearchText[],
  approximate: boolean
): TermMatch | undefined {
  const literal = fields.some(
    (field) =>
      field.text.includes(term.text) ||
      (term.compact !== '' && field.compact.includes(term.compact))
  )
  if (literal) return 'literal'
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
  if (typo) return 'typo'
  return approximate && term.compact && matchesApproximately(term, fields)
    ? 'approximate'
    : undefined
}

function matchTerms(
  terms: readonly SearchTerm[],
  fields: readonly SearchText[],
  approximate: boolean
): TermMatch | undefined {
  let worst = 0
  for (const term of terms) {
    const match = matchTerm(term, fields, approximate)
    if (!match) return undefined
    worst = Math.max(worst, termMatches.indexOf(match))
  }
  return termMatches[worst]
}

/** Returns whether fields match every term of `query`, ignoring case, accents and punctuation and tolerating typos in long terms; `undefined` for a blank query. */
export function createTermMatcher(
  query: string
): ((fields: readonly string[]) => boolean) | undefined {
  const terms = toSearchTerms(query)
  if (!terms.length) return undefined
  return (fields) =>
    matchTerms(terms, fields.map(toSearchText), false) !== undefined
}

interface TermSearchMatch<T> {
  item: T
  match: TermMatch
}

/**
 * Like `createTermSearch`, but reports how each result matched. With
 * `approximate`, a term may also match anywhere in a field within 30% of its
 * length in edits; those results come last, and are skipped once `limit`
 * better matches are found.
 */
export function createTermMatchSearch<T>(
  items: readonly T[],
  fieldsOf: (item: T) => readonly string[],
  { approximate = false }: { approximate?: boolean } = {}
): (query: string, limit?: number) => TermSearchMatch<T>[] {
  const index = items.map((item) => ({
    item,
    fields: fieldsOf(item).map(toSearchText)
  }))
  return (query, limit = Infinity) => {
    const terms = toSearchTerms(query)
    if (!terms.length)
      return items.map((item) => ({ item, match: 'literal' as const }))
    const found: TermSearchMatch<T>[] = []
    const misses: typeof index = []
    for (const entry of index) {
      const match = matchTerms(terms, entry.fields, false)
      if (match) found.push({ item: entry.item, match })
      else misses.push(entry)
    }
    if (approximate && found.length < limit)
      for (const { item, fields } of misses)
        if (matchTerms(terms, fields, true))
          found.push({ item, match: 'approximate' })
    return termMatches.flatMap((tier) =>
      found.filter(({ match }) => match === tier)
    )
  }
}

/** Returns a search over `items` that matches like `createTermMatcher`, listing exact matches before typo-tolerant ones, each in their original order. */
export function createTermSearch<T>(
  items: readonly T[],
  fieldsOf: (item: T) => readonly string[]
): (query: string) => T[] {
  const search = createTermMatchSearch(items, fieldsOf)
  return (query) => search(query).map(({ item }) => item)
}
