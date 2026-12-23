import { isString, memoize } from 'es-toolkit'

import type { TermMatch } from '@/platform/searchRanking/termSearch'
import {
  createTermMatchSearch,
  termMatches,
} from '@/platform/searchRanking/termSearch'

type RankScore = number[]

export interface OptionFilterWithValue<T, O = string> {
  filterDef: OptionFilter<T, O>
  value: O
}

export class OptionFilter<T, O = string> {
  public readonly optionSearch: RankedSearch<O>
  /** The unique identifier for the filter. */
  public readonly id: string
  /** The name of the filter for display purposes. */
  public readonly name: string
  /** The sequence of characters to invoke the filter. */
  public readonly invokeSequence: string
  /** A function that returns the options for the filter. */
  public readonly getItemOptions: (item: T) => O[]

  constructor(
    data: T[],
    options: {
      id: string
      name: string
      invokeSequence: string
      getItemOptions: (item: T) => O[]
    },
  ) {
    this.id = options.id
    this.name = options.name
    this.invokeSequence = options.invokeSequence
    this.getItemOptions = options.getItemOptions

    this.optionSearch = new RankedSearch(this.getAllNodeOptions(data), {
      advancedScoring: true,
    })
  }

  public getAllNodeOptions(data: T[]): O[] {
    const options = new Set<O>()
    for (const item of data) {
      for (const option of this.getItemOptions(item)) {
        options.add(option)
      }
    }
    return Array.from(options)
  }

  public matches(
    item: T,
    value: O,
    extraOptions: {
      wildcard?: O
    } = {},
  ): boolean {
    const { wildcard } = extraOptions

    if (wildcard && value === wildcard) {
      return true
    }
    const options = this.getItemOptions(item)
    if (wildcard) return options.some((option) => option === wildcard)
    if (typeof value !== 'string' || !value.includes(','))
      return options.includes(value)
    const values = value.split(',')
    //Alas, typescript doesn't understand string satisfies O
    return values.some((v) => options.includes(v as O))
  }
}

interface RankText {
  value: string
  lower: string
  compact: string
  words: string[]
}

interface RankQuery {
  text: string
  compact: string
  parts: string[]
}

function compactText(text: string): string {
  return text.replace(/[^\p{L}\p{N}]/gu, '')
}

function toRankText(value: string): RankText {
  const lower = value.toLocaleLowerCase()
  return {
    value,
    lower,
    compact: compactText(lower),
    words: value
      .split(/ |\b|(?<=[a-z])(?=[A-Z])|(?=[A-Z][a-z])/)
      .map((word) => word.toLocaleLowerCase()),
  }
}

function toRankQuery(query: string): RankQuery {
  const text = query.toLocaleLowerCase()
  return { text, compact: compactText(text), parts: text.split(' ') }
}

function matchFields<T>(item: T, keys: readonly (keyof T)[]): string[] {
  if (isString(item)) return [item]
  return keys
    .flatMap((key) => item[key])
    .filter((value) => typeof value === 'string')
}

function rankFields<T>(item: T, keys: readonly (keyof T)[]): string[] {
  if (isString(item)) return [item]
  return keys
    .map((key) => item[key])
    .filter((value) => typeof value === 'string')
}

function spanScore(item: string, start: number, end: number): number {
  return end - start + end * 0.5 + item.length * 0.5
}

/** Rank tier of each way a query can match a field, lower first, and the tier penalty for deprecated nodes. */
export const defaultRankWeights = {
  exact: 0,
  prefix: 1,
  word: 2,
  substring: 3,
  words: 4,
  wordStarts: 5,
  substrings: 5,
  deprecated: 5,
}

export type RankWeights = typeof defaultRankWeights

/** Tier of a field the query does not match; tuned tiers stay below it. */
export const unmatchedTier = 9

type RankReason = Exclude<keyof RankWeights, 'deprecated'> | 'unmatched'

interface TextRank {
  reason: RankReason
  score: RankScore
}

function rankText(
  query: RankQuery,
  value: RankText,
  weights: RankWeights,
): TextRank {
  const ranked = (reason: RankReason, ...rest: RankScore): TextRank => ({
    reason,
    score: [reason === 'unmatched' ? unmatchedTier : weights[reason], ...rest],
  })
  const { lower: item, words } = value
  const { text, parts } = query
  const lengthPenalty =
    0.2 *
    (1 -
      Math.min(item.length, text.length) / Math.max(item.length, text.length))
  const length = item.length
  if (item === text || value.compact === query.compact)
    return ranked('exact', 0, 0, lengthPenalty)
  if (item.startsWith(text)) return ranked('prefix', 0, length, lengthPenalty)
  const position = item.indexOf(text)
  if (position !== -1)
    return ranked(
      words.includes(text) ? 'word' : 'substring',
      position + length * 0.5,
      length,
      lengthPenalty,
    )
  if (parts.every((part) => words.includes(part))) {
    const indexes = parts.map((part) => words.indexOf(part))
    const span = spanScore(item, Math.min(...indexes), Math.max(...indexes))
    return ranked('words', span, length, lengthPenalty)
  }
  if (parts.every((part) => item.includes(part))) {
    const starts = parts.map((part) => item.indexOf(part))
    const ends = parts.map((part, i) => starts[i] + part.length)
    const span = spanScore(item, Math.min(...starts), Math.max(...ends))
    const startsWords = parts.every((part) =>
      words.some((word) => word.startsWith(part)),
    )
    return ranked(
      startsWords ? 'wordStarts' : 'substrings',
      span,
      length,
      lengthPenalty,
    )
  }
  return ranked('unmatched', 0, 0, lengthPenalty)
}

/** Scores how closely `item` matches `query`, lower first: tier, then position, length and length difference. */
export function rankScore(
  query: string,
  item: string,
  weights: RankWeights = defaultRankWeights,
): RankScore {
  return rankText(toRankQuery(query), toRankText(item), weights).score
}

/** Orders rank scores by their first differing value, then by length. */
export function compareRankScores(a: RankScore, b: RankScore): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++)
    if (a[i] !== b[i]) return a[i] - b[i]
  return a.length - b.length
}

interface ItemRank extends TextRank {
  field: string | undefined
  deprecated: boolean
}

const noField: ItemRank = {
  reason: 'unmatched',
  field: undefined,
  deprecated: false,
  score: [unmatchedTier],
}

function rankItem(
  query: RankQuery,
  texts: readonly RankText[],
  tieBreak: number | undefined,
  weights: RankWeights,
): ItemRank {
  const deprecated = texts.some(({ lower }) => lower.includes('deprecated'))
  const [best = noField] = texts
    .map((text) => {
      const { reason, score } = rankText(query, text, weights)
      const [tier, ...rest] = score
      const penalty = deprecated && reason !== 'exact' ? weights.deprecated : 0
      return { reason, field: text.value, score: [tier + penalty, ...rest] }
    })
    .sort((a, b) => compareRankScores(a.score, b.score))
  const [tier, ...rest] = best.score
  const tieBreaks = tieBreak === undefined ? [] : [tieBreak]
  return { ...best, deprecated, score: [tier, ...tieBreaks, ...rest] }
}

/** How a search result ranked: its full score, compared value by value, and why it scored that way. */
export interface RankedResult<T> extends ItemRank {
  item: T
  match: TermMatch
}

/** Searches `data` with the shared term matcher, optionally ranking results by match quality instead of keeping data order. */
export class RankedSearch<T> {
  public readonly data: T[]
  public readonly search: (query: string, limit?: number) => T[]
  /** Ranks like advanced scoring does, reporting each result's score and why it scored that way. */
  public readonly explain: (query: string, limit?: number) => RankedResult<T>[]

  constructor(
    data: T[],
    {
      keys = [],
      advancedScoring = false,
      approximate,
      tieBreaker,
      weights = defaultRankWeights,
    }: {
      keys?: readonly (keyof T)[]
      advancedScoring?: boolean
      approximate?: boolean
      /** Created once per search; ranks items lower first among equally matching ones. */
      tieBreaker?: () => (item: T) => number
      weights?: RankWeights
    } = {},
  ) {
    this.data = data
    const match = createTermMatchSearch(
      data,
      (item) => matchFields(item, keys),
      { approximate },
    )
    const rankTexts = memoize((item: T) =>
      rankFields(item, keys).map(toRankText),
    )
    const explain = (query: string, limit?: number): RankedResult<T>[] => {
      const rankQuery = toRankQuery(query)
      const tieBreakOf = tieBreaker?.()
      return match(query, limit)
        .map(({ item, match, looseTerms }) => {
          const tieBreak = tieBreakOf?.(item)
          const rank = rankItem(rankQuery, rankTexts(item), tieBreak, weights)
          return {
            ...rank,
            item,
            match,
            score: [termMatches.indexOf(match), looseTerms, ...rank.score],
          }
        })
        .sort((a, b) => compareRankScores(a.score, b.score))
    }
    this.explain = explain
    this.search = advancedScoring
      ? (query, limit) => explain(query, limit).map(({ item }) => item)
      : (query, limit) => match(query, limit).map(({ item }) => item)
  }
}
