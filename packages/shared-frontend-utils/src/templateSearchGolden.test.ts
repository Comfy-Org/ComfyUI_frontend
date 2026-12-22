import { describe, expect, it } from 'vitest'

import { buildCorpus, goldenAnswer, sidebarKeys } from './templateSearchGolden'
import type { GoldenQuery, IndexCategory } from './templateSearchGolden'

const NOW = Date.parse('2026-12-01T00:00:00Z')

const english: IndexCategory[] = [
  {
    moduleName: 'default',
    category: 'Applied',
    title: 'Product & Ads',
    isEssential: true,
    templates: [
      { name: 'ads', title: 'Ads', models: ['Flux'], tags: ['Image'] },
    ],
  },
  {
    moduleName: 'default',
    category: 'Foundation',
    title: 'Image',
    templates: [
      { name: 'flux', title: 'Flux', models: ['Flux'], tags: ['Image'] },
      {
        name: 'gemini',
        title: 'Gemini edit',
        models: ['Gemini'],
        tags: ['Image Edit'],
        openSource: false,
      },
    ],
  },
  {
    moduleName: 'default',
    category: 'Foundation',
    title: 'Video',
    templates: [
      { name: 'wan', title: 'Wan', models: ['Wan'], tags: ['Video'] },
      {
        name: 'local_only',
        title: 'Local',
        models: ['Wan'],
        includeOnDistributions: ['local'],
      },
    ],
  },
]

const japanese: IndexCategory[] = english.map((category) => ({
  ...category,
  title: `${category.title} (ja)`,
  templates: category.templates.map((template) => ({
    ...template,
    title: `${template.title} (ja)`,
  })),
}))

const corpus = buildCorpus(english, english)

function query(changes: Partial<GoldenQuery>): GoldenQuery {
  return {
    category: 'all',
    model: [],
    tag: [],
    runs_on: [],
    sort: 'default',
    ...changes,
  }
}

describe('buildCorpus', () => {
  it('keeps localized text and keys categories by English', () => {
    const [first] = buildCorpus(english, japanese)
    expect(first).toMatchObject({
      title: 'Ads (ja)',
      category: 'Product & Ads',
      categoryGroup: 'Applied',
    })
  })

  it.for([
    { name: 'a missing category', file: japanese.slice(1) },
    {
      name: 'a missing template',
      file: japanese.map((category, index) =>
        index === 1
          ? { ...category, templates: category.templates.slice(1) }
          : category,
      ),
    },
  ])('refuses a locale file with $name', ({ file }) => {
    expect(() => buildCorpus(english, file)).toThrow(/differs|has/)
  })

  it('refuses a locale file whose order differs', () => {
    const reordered = japanese.map((category, index) =>
      index === 1
        ? { ...category, templates: [...category.templates].reverse() }
        : category,
    )
    expect(() => buildCorpus(english, reordered)).toThrow(/order differs/)
  })
})

describe('sidebarKeys', () => {
  it('lists all, popular, Basics, groups and partner nodes in modal order', () => {
    expect(sidebarKeys(english)).toEqual([
      'all',
      'popular',
      'basics-product-&-ads',
      'foundation-image',
      'foundation-video',
      'partner-nodes',
    ])
  })
})

describe('goldenAnswer', () => {
  it('leaves out templates that are not on Cloud', () => {
    expect(goldenAnswer(corpus, english, query({}), NOW).names).toEqual([
      'ads',
      'flux',
      'gemini',
      'wan',
    ])
  })

  it('counts each facet with its own filter removed, and a category without the selected values ignores them', () => {
    const { names, facets } = goldenAnswer(
      corpus,
      english,
      query({ model: ['Flux'], tag: ['Image'] }),
      NOW,
    )
    expect(names).toEqual(['ads', 'flux'])
    expect(facets.models).toEqual([
      { value: 'Flux', count: 2 },
      { value: 'Gemini', count: 0 },
      { value: 'Wan', count: 0 },
    ])
    expect(facets.tags).toEqual([
      { value: 'Image', count: 2 },
      { value: 'Image Edit', count: 0 },
      { value: 'Video', count: 0 },
    ])
    expect(facets.categories).toEqual([
      { key: 'all', count: 2 },
      { key: 'popular', count: 2 },
      { key: 'basics-product-&-ads', count: 1 },
      { key: 'foundation-image', count: 1 },
      { key: 'foundation-video', count: 1 },
      { key: 'partner-nodes', count: 1 },
    ])
    expect(facets.runs_on).toEqual([
      { value: 'ComfyUI', count: 2 },
      { value: 'External or Remote API', count: 0 },
    ])
  })

  it('ignores a selected model that the category does not have', () => {
    expect(
      goldenAnswer(
        corpus,
        english,
        query({ category: 'foundation-video', model: ['Flux'] }),
        NOW,
      ).names,
    ).toEqual(['wan'])
  })
})
