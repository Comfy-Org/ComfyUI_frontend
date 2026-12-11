import { createTermMatchSearch } from '@/base/common/termSearch'

export type SearchAuxScore = number[]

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
    }
  ) {
    this.id = options.id
    this.name = options.name
    this.invokeSequence = options.invokeSequence
    this.getItemOptions = options.getItemOptions

    this.optionSearch = new RankedSearch(this.getAllNodeOptions(data), {
      advancedScoring: true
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
    } = {}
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

export interface RankedSearchable {
  postProcessSearchScores: (scores: SearchAuxScore) => SearchAuxScore
}

function isRankedSearchable(item: unknown): item is RankedSearchable {
  return (
    typeof item === 'object' &&
    item !== null &&
    'postProcessSearchScores' in item
  )
}

const matchTiers = ['literal', 'typo', 'approximate']

function compactText(text: string): string {
  return text.replace(/[^\p{L}\p{N}]/gu, '')
}

function searchFields<T>(entry: T, keys: readonly (keyof T)[]): string[] {
  if (typeof entry === 'string') return [entry]
  return keys
    .flatMap((key) => entry[key])
    .filter((value) => typeof value === 'string')
}

/** Searches `data` with the shared term matcher, optionally ranking results by match quality instead of keeping data order. */
export class RankedSearch<T> {
  public readonly keys: readonly (keyof T)[]
  public readonly data: T[]
  public readonly advancedScoring: boolean
  public readonly search: (query: string) => T[]

  constructor(
    data: T[],
    options: {
      keys?: readonly (keyof T)[]
      advancedScoring?: boolean
      approximate?: boolean
    } = {}
  ) {
    const { keys = [], advancedScoring = false, approximate } = options
    this.data = data
    this.keys = keys
    this.advancedScoring = advancedScoring
    const match = createTermMatchSearch(
      data,
      (entry) => searchFields(entry, keys),
      { approximate }
    )
    this.search = (query) => {
      const matches = match(query)
      if (!advancedScoring) return matches.map(({ item }) => item)
      return matches
        .map(({ item, match, looseTerms }) => ({
          item,
          scores: [
            matchTiers.indexOf(match),
            looseTerms,
            ...this.calcAuxScores(query.toLocaleLowerCase(), item, 0)
          ]
        }))
        .sort((a, b) => this.compareAux(a.scores, b.scores))
        .map(({ item }) => item)
    }
  }

  public calcAuxScores(query: string, entry: T, score: number): SearchAuxScore {
    let values: string[] = []
    if (typeof entry === 'string') {
      values = [entry]
    } else if (typeof entry === 'object' && entry !== null) {
      values = this.keys
        .map((key) => entry[key])
        .filter((value) => typeof value === 'string')
    }
    const scores = values.map((x) => this.calcAuxSingle(query, x, score))
    let result = scores.sort(this.compareAux)[0]

    const deprecated = values.some((x) =>
      x.toLocaleLowerCase().includes('deprecated')
    )
    result[0] += deprecated && result[0] !== 0 ? 5 : 0
    if (isRankedSearchable(entry)) {
      result = entry.postProcessSearchScores(result)
    }
    return result
  }

  public calcAuxSingle(
    query: string,
    item: string,
    score: number
  ): SearchAuxScore {
    const itemWords = item
      .split(/ |\b|(?<=[a-z])(?=[A-Z])|(?=[A-Z][a-z])/)
      .map((x) => x.toLocaleLowerCase())
    const queryParts = query.split(' ')
    item = item.toLocaleLowerCase()

    let main = 9
    let aux1 = 0
    let aux2 = 0

    if (item == query || compactText(item) === compactText(query)) {
      main = 0
    } else if (item.startsWith(query)) {
      main = 1
      aux2 = item.length
    } else if (itemWords.includes(query)) {
      main = 2
      aux1 = item.indexOf(query) + item.length * 0.5
      aux2 = item.length
    } else if (item.includes(query)) {
      main = 3
      aux1 = item.indexOf(query) + item.length * 0.5
      aux2 = item.length
    } else if (queryParts.every((x) => itemWords.includes(x))) {
      const indexes = queryParts.map((x) => itemWords.indexOf(x))
      const min = Math.min(...indexes)
      const max = Math.max(...indexes)
      main = 4
      aux1 = max - min + max * 0.5 + item.length * 0.5
      aux2 = item.length
    } else if (queryParts.every((x) => item.includes(x))) {
      const min = Math.min(...queryParts.map((x) => item.indexOf(x)))
      const max = Math.max(...queryParts.map((x) => item.indexOf(x) + x.length))
      main = 5
      aux1 = max - min + max * 0.5 + item.length * 0.5
      aux2 = item.length
    }

    const lengthPenalty =
      0.2 *
      (1 -
        Math.min(item.length, query.length) /
          Math.max(item.length, query.length))
    return [main, aux1, aux2, score + lengthPenalty]
  }

  public compareAux(a: SearchAuxScore, b: SearchAuxScore) {
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      if (a[i] !== b[i]) {
        return a[i] - b[i]
      }
    }
    return a.length - b.length
  }
}
