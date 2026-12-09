import type { EncoderOptions } from 'flexsearch'
import { Charset, Encoder, Index } from 'flexsearch'

/** How the typo tier finds candidates: FlexSearch's transposition and deletion tokenizer, or a phonetic charset matched as a word prefix. */
export type FlexFuzzyMode =
  | 'tolerant'
  | 'LatinBalance'
  | 'LatinAdvanced'
  | 'LatinExtra'
  | 'LatinSoundex'

interface FlexTermSearchOptions {
  fuzzy?: FlexFuzzyMode | 'none'
}

interface SearchTerm {
  compact: string
  maxEdits: number
}

interface TermSearchMatch<T> {
  item: T
  typo: boolean
}

const FIELD_SEPARATOR = '\n'

const compactFieldEncoder: EncoderOptions = {
  numeric: false,
  dedupe: false,
  split: FIELD_SEPARATOR,
  prepare: (text) => text.replace(/[^\p{L}\p{N}\n]/gu, '')
}

const wordEncoder: EncoderOptions = { numeric: false, dedupe: false }

function createLiteralIndex(): Index {
  return new Index({
    tokenize: 'full',
    encoder: new Encoder(compactFieldEncoder)
  })
}

function createFuzzyIndex(mode: FlexFuzzyMode): Index {
  if (mode === 'tolerant')
    return new Index({
      tokenize: 'tolerant',
      encoder: new Encoder(wordEncoder)
    })
  return new Index({
    tokenize: 'forward',
    encoder: new Encoder({ ...Charset[mode], numeric: false })
  })
}

function toSearchTerms(query: string): SearchTerm[] {
  return query
    .split(/\s+/)
    .filter(Boolean)
    .map((value) => {
      const compact = value
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLocaleLowerCase()
        .replace(/[^\p{L}\p{N}]/gu, '')
      const maxEdits = /\p{N}/u.test(compact)
        ? 0
        : Math.floor(compact.length / 5)
      return { compact, maxEdits }
    })
}

function searchIds(index: Index, term: string, limit: number): Set<number> {
  if (!term) return new Set()
  return new Set(index.search(term, { limit }).map(Number))
}

interface TermIndexes {
  literal: Index
  fuzzy: Index | undefined
  limit: number
}

function matchTermIds(
  indexes: TermIndexes,
  term: SearchTerm
): { ids: Set<number>; typoIds: Set<number> } {
  const literal = searchIds(indexes.literal, term.compact, indexes.limit)
  const fuzzy =
    indexes.fuzzy && term.maxEdits > 0
      ? searchIds(indexes.fuzzy, term.compact, indexes.limit)
      : new Set<number>()
  return {
    ids: new Set([...literal, ...fuzzy]),
    typoIds: new Set([...fuzzy].filter((id) => !literal.has(id)))
  }
}

function matchQueryIds(
  indexes: TermIndexes,
  terms: readonly SearchTerm[]
): { ids: Set<number>; typoIds: Set<number> } {
  return terms
    .map((term) => matchTermIds(indexes, term))
    .reduce((all, next) => ({
      ids: new Set([...all.ids].filter((id) => next.ids.has(id))),
      typoIds: new Set([...all.typoIds, ...next.typoIds])
    }))
}

/** FlexSearch-backed `createTermMatchSearch`: FlexSearch finds the candidates for each term, then every term must match and literal results list before typo-only ones in data order. */
export function createFlexTermMatchSearch<T>(
  items: readonly T[],
  fieldsOf: (item: T) => readonly string[],
  { fuzzy = 'tolerant' }: FlexTermSearchOptions = {}
): (query: string) => TermSearchMatch<T>[] {
  const indexes: TermIndexes = {
    literal: createLiteralIndex(),
    fuzzy: fuzzy === 'none' ? undefined : createFuzzyIndex(fuzzy),
    limit: Math.max(items.length, 1)
  }
  items.forEach((item, id) => {
    const fields = fieldsOf(item)
    indexes.literal.add(id, fields.join(FIELD_SEPARATOR))
    indexes.fuzzy?.add(id, fields.join(' '))
  })

  return (query) => {
    const terms = toSearchTerms(query)
    if (!terms.length) return items.map((item) => ({ item, typo: false }))
    const { ids, typoIds } = matchQueryIds(indexes, terms)
    const ordered = [...ids].sort((a, b) => a - b)
    return [
      ...ordered.filter((id) => !typoIds.has(id)),
      ...ordered.filter((id) => typoIds.has(id))
    ].map((id) => ({ item: items[id], typo: typoIds.has(id) }))
  }
}

/** FlexSearch-backed `createTermSearch`. */
export function createFlexTermSearch<T>(
  items: readonly T[],
  fieldsOf: (item: T) => readonly string[],
  options?: FlexTermSearchOptions
): (query: string) => T[] {
  const search = createFlexTermMatchSearch(items, fieldsOf, options)
  return (query) => search(query).map(({ item }) => item)
}

/** FlexSearch-backed `createTermMatcher`; builds a one-document index for every call. */
export function createFlexTermMatcher(
  query: string,
  options?: FlexTermSearchOptions
): ((fields: readonly string[]) => boolean) | undefined {
  if (!toSearchTerms(query).length) return undefined
  return (fields) =>
    createFlexTermMatchSearch([fields], (item) => item, options)(query).length >
    0
}
