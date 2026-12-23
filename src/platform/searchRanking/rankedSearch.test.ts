import { describe, expect, it } from 'vitest'

import {
  OptionFilter,
  RankedSearch,
  compareRankScores,
  defaultRankWeights,
  rankScore,
  unmatchedTier,
} from '@/platform/searchRanking/rankedSearch'

interface FilterItem {
  options: string[]
}

const makeSearch = <T extends { name: string }>(
  data: T[] = [],
  tieBreaker?: () => (item: T) => number,
) =>
  new RankedSearch<T>(data, {
    keys: ['name'],
    advancedScoring: true,
    tieBreaker,
  })

describe('RankedSearch', () => {
  const tierWeights = {
    exact: 8,
    prefix: 7,
    word: 6,
    substring: 5,
    words: 4,
    wordStarts: 3,
    substrings: 2,
    deprecated: 0,
  }

  it.for([
    { query: 'load image', item: 'load image', tier: tierWeights.exact },
    { query: 'acmeimage', item: 'ACME_IMAGE', tier: tierWeights.exact },
    { query: 'load', item: 'Load Image', tier: tierWeights.prefix },
    { query: 'image', item: 'LoadImage', tier: tierWeights.word },
    { query: 'cast', item: 'broadcast', tier: tierWeights.substring },
    { query: 'batch latent', item: 'LatentBatch', tier: tierWeights.words },
    { query: 'prev ima', item: 'Preview Image', tier: tierWeights.wordStarts },
    { query: 'ew age', item: 'Preview Image', tier: tierWeights.substrings },
    { query: 'vae', item: 'KSampler', tier: unmatchedTier },
  ])('ranks "$query" against $item at tier $tier', ({ query, item, tier }) => {
    expect(rankScore(query, item, tierWeights)[0]).toBe(tier)
  })

  it('penalizes deprecated non-exact matches without penalizing exact matches', () => {
    const deprecatedPrefix = { name: 'Image Deprecated' }
    const substring = { name: 'PreimageNode' }
    const deprecatedExact = { name: 'Load Image', category: 'deprecated' }
    const prefix = { name: 'Load Image Advanced', category: 'loaders' }
    const search = new RankedSearch([prefix, deprecatedExact], {
      keys: ['name', 'category'],
      advancedScoring: true,
    })

    expect(makeSearch([deprecatedPrefix, substring]).search('image')).toEqual([
      substring,
      deprecatedPrefix,
    ])
    expect(search.search('load image')).toEqual([deprecatedExact, prefix])
  })

  it('penalizes a deprecated prefix match even when prefix weighs the same as exact', () => {
    const weights = { ...defaultRankWeights, prefix: 0 }
    const deprecatedPrefix = { name: 'Image Deprecated', category: 'loaders' }
    const prefix = { name: 'Image Loader Advanced', category: 'loaders' }
    const deprecatedExact = { name: 'Image', category: 'deprecated' }
    const search = new RankedSearch(
      [deprecatedPrefix, prefix, deprecatedExact],
      { keys: ['name', 'category'], advancedScoring: true, weights },
    )

    expect(search.search('image')).toEqual([
      deprecatedExact,
      prefix,
      deprecatedPrefix,
    ])
    expect(
      new RankedSearch([prefix, deprecatedPrefix], {
        keys: ['name', 'category'],
        advancedScoring: true,
        weights: { ...weights, deprecated: 0 },
      }).search('image'),
    ).toEqual([deprecatedPrefix, prefix])
  })

  it('exempts an exact match of a deprecated item even when exact weighs more than prefix', () => {
    const deprecatedExact = { name: 'Crop', category: 'Crop (DEPRECATED)' }
    const substring = { name: 'Autocrop', category: 'masks' }
    const search = new RankedSearch([substring, deprecatedExact], {
      keys: ['name', 'category'],
      advancedScoring: true,
      weights: { ...defaultRankWeights, exact: 2 },
    })

    expect(search.search('crop')).toEqual([deprecatedExact, substring])
  })

  it('orders equally matching items by the tie-breaker', () => {
    const rare = { name: 'Image Saver' }
    const frequent = { name: 'Image Loader' }

    expect(
      makeSearch(
        [rare, frequent],
        () => (item) => (item === frequent ? -100 : 0),
      ).search('image'),
    ).toEqual([frequent, rare])
  })

  it('sorts advanced search results by auxiliary ranking instead of match order', () => {
    const exact = { name: 'Image' }
    const prefix = { name: 'Image Loader' }
    const camelCaseWord = { name: 'LoadImage' }
    const substring = { name: 'PreimageNode' }
    const deprecated = { name: 'Image Deprecated' }
    const search = makeSearch([
      substring,
      deprecated,
      camelCaseWord,
      prefix,
      exact,
    ])

    expect(search.search('image')).toEqual([
      exact,
      prefix,
      camelCaseWord,
      substring,
      deprecated,
    ])
    expect(search.explain('image').map(({ reason }) => reason)).toEqual([
      'exact',
      'prefix',
      'word',
      'substring',
      'prefix',
    ])
  })

  it('lists literal matches before more frequent typo-only matches', () => {
    const literal = { name: 'Check-point Loader' }
    const frequentTypo = { name: 'Chekpoint Saver' }

    expect(
      makeSearch(
        [frequentTypo, literal],
        () => (item) => (item === frequentTypo ? -100 : 0),
      ).search('checkpoint'),
    ).toEqual([literal, frequentTypo])
  })

  it('returns data in original order for an empty query', () => {
    const data = [{ name: 'B' }, { name: 'A' }]

    expect(makeSearch(data).search('')).toEqual(data)
  })

  it('compares rank scores by the first differing value and then length', () => {
    expect(
      [
        [1, 4],
        [1, 2],
        [0, 99],
      ].sort(compareRankScores),
    ).toEqual([
      [0, 99],
      [1, 2],
      [1, 4],
    ])

    expect(
      [
        [1, 2, 0],
        [1, 2],
      ].sort(compareRankScores),
    ).toEqual([
      [1, 2],
      [1, 2, 0],
    ])
  })
})

describe('OptionFilter', () => {
  it('matches single values, comma-separated values, and wildcard fallbacks', () => {
    const imageItem = { options: ['IMAGE', 'LATENT'] }
    const modelItem = { options: ['MODEL'] }
    const filter = new OptionFilter<FilterItem>([imageItem, modelItem], {
      id: 'type',
      name: 'Type',
      invokeSequence: 't',
      getItemOptions: (item) => item.options,
    })

    expect(filter.getAllNodeOptions([imageItem, modelItem, imageItem])).toEqual(
      ['IMAGE', 'LATENT', 'MODEL'],
    )
    expect(filter.matches(imageItem, 'IMAGE')).toBe(true)
    expect(filter.matches(imageItem, 'MODEL')).toBe(false)
    expect(filter.matches(imageItem, 'MODEL,IMAGE')).toBe(true)
    expect(filter.matches(modelItem, '*', { wildcard: '*' })).toBe(true)
    expect(filter.matches(imageItem, 'MODEL', { wildcard: 'IMAGE' })).toBe(true)
    expect(filter.matches(modelItem, 'MODEL', { wildcard: 'IMAGE' })).toBe(
      false,
    )
  })

  it('lists the option equal to the query before options that only contain it', () => {
    const filter = new OptionFilter<FilterItem>(
      [{ options: ['ACME_IMAGE_0', 'ACME_IMAGE_1', 'ACME_IMAGE'] }],
      {
        id: 'type',
        name: 'Type',
        invokeSequence: 't',
        getItemOptions: (item) => item.options,
      },
    )

    expect(filter.optionSearch.search('acme_image')[0]).toBe('ACME_IMAGE')
  })
})
