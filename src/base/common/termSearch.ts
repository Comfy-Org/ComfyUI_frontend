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

const searchTextsByFields = new WeakMap<readonly string[], SearchText[]>()

function toCachedSearchTexts(fields: readonly string[]): SearchText[] {
  const cached = searchTextsByFields.get(fields)
  if (cached) return cached
  const searchTexts = fields.map(toSearchText)
  searchTextsByFields.set(fields, searchTexts)
  return searchTexts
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

function resetEditRows(width: number): Int32Array {
  if (editRows[0].length < width)
    editRows = editRows.map(() => new Int32Array(width))
  const first = editRows[0]
  for (let j = 0; j < width; j++) first[j] = j
  return first
}

function editDistanceToPrefix(
  term: string,
  word: string,
  limit: number
): number {
  const width = word.length + 1
  let previous = resetEditRows(width)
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
  return distanceEndingOn(
    previous,
    word,
    term.charCodeAt(term.length - 1),
    limit
  )
}

function distanceEndingOn(
  row: Int32Array,
  word: string,
  letter: number,
  limit: number
): number {
  let distance = limit + 1
  for (let j = 1; j <= word.length; j++)
    if (word.charCodeAt(j - 1) === letter) distance = Math.min(distance, row[j])
  return distance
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
  match: TermMatch
  looseTerms: number
}

function matchTerm(
  term: SearchTerm,
  fields: readonly SearchText[],
  approximate: boolean
): TermsMatch | undefined {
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
  if (!approximate || !term.compact || !matchesApproximately(term, fields))
    return undefined
  return {
    match: 'approximate',
    looseTerms: abbreviatesWord(term, fields) ? 0 : 1
  }
}

function matchTerms(
  terms: readonly SearchTerm[],
  fields: readonly SearchText[],
  approximate: boolean
): TermsMatch | undefined {
  let worst = 0
  let looseTerms = 0
  for (const term of terms) {
    const result = matchTerm(term, fields, approximate)
    if (!result) return undefined
    worst = Math.max(worst, termMatches.indexOf(result.match))
    looseTerms += result.looseTerms
  }
  return { match: termMatches[worst], looseTerms }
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

interface TermSearchMatch<T> extends TermsMatch {
  item: T
}

/**
 * Like `createTermSearch`, but reports how each result matched. With
 * `approximate`, a term may also match anywhere in a field within 30% of its
 * length in edits; those results come last, with terms that abbreviate a word
 * (`ckpt` for `checkpoint`) ahead of looser ones, and are skipped once `limit`
 * better matches are found. `looseTerms` counts the terms that matched neither
 * way.
 */
export function createTermMatchSearch<T>(
  items: readonly T[],
  fieldsOf: (item: T) => readonly string[],
  { approximate = false }: { approximate?: boolean } = {}
): (query: string, limit?: number) => TermSearchMatch<T>[] {
  const index = items.map((item) => ({
    item,
    fields: toCachedSearchTexts(fieldsOf(item))
  }))
  return (query, limit = Infinity) => {
    const terms = toSearchTerms(query)
    if (!terms.length)
      return items.map((item) => ({
        item,
        match: 'literal' as const,
        looseTerms: 0
      }))
    const found: TermSearchMatch<T>[] = []
    const misses: typeof index = []
    for (const entry of index) {
      const match = matchTerms(terms, entry.fields, false)
      if (match) found.push({ item: entry.item, ...match })
      else misses.push(entry)
    }
    if (approximate && found.length < limit)
      for (const { item, fields } of misses) {
        const match = matchTerms(terms, fields, true)
        if (match) found.push({ item, ...match })
      }
    return found.sort(
      (a, b) =>
        termMatches.indexOf(a.match) - termMatches.indexOf(b.match) ||
        a.looseTerms - b.looseTerms
    )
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
