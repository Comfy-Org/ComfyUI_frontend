import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

import {
  buildCorpus,
  goldenAnswer,
  sidebarKeys
} from '../src/templateSearchGolden'
import type {
  CorpusTemplate,
  GoldenQuery,
  GoldenSort,
  IndexCategory
} from '../src/templateSearchGolden'
import queries from './templateSearchGoldenQueries.json'

const { values } = parseArgs({
  options: {
    corpus: { type: 'string' },
    out: { type: 'string' },
    now: { type: 'string', default: '2026-12-01T00:00:00Z' }
  }
})
if (!values.corpus || !values.out) {
  throw new Error(
    'Usage: tsx scripts/generateTemplateSearchGolden.ts --corpus <dir with index.json and index.<locale>.json> --out <dir> [--now <ISO time>]'
  )
}
const corpusDir = values.corpus
const outDir = values.out
const now = Date.parse(values.now)

const BROWSE_SORTS: GoldenSort[] = [
  'default',
  'recommended',
  'popular',
  'newest',
  'alphabetical',
  'size'
]
const TOP_NAMES = 50

interface GoldenCase {
  id: string
  locale: string
  source: string
  query: GoldenQuery
}

function readIndex(locale: string): IndexCategory[] {
  const file = locale === 'en' ? 'index.json' : `index.${locale}.json`
  return JSON.parse(readFileSync(join(corpusDir, file), 'utf8'))
}

function query(changes: Partial<GoldenQuery>): GoldenQuery {
  return {
    category: 'all',
    model: [],
    tag: [],
    runs_on: [],
    sort: 'default',
    ...changes
  }
}

function mostUsed(corpus: CorpusTemplate[], field: 'models' | 'tags') {
  const counts = new Map<string, number>()
  for (const value of corpus.flatMap((template) => template[field] ?? [])) {
    counts.set(value, (counts.get(value) ?? 0) + 1)
  }
  return [...counts]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 8)
    .map(([value]) => value)
}

function browseCases(
  english: IndexCategory[],
  corpus: CorpusTemplate[]
): GoldenCase[] {
  const keys = sidebarKeys(english)
  const [modelA, modelB] = mostUsed(corpus, 'models')
  const [tagA] = mostUsed(corpus, 'tags')
  const filters: Partial<GoldenQuery>[] = [
    ...mostUsed(corpus, 'models').map((model) => ({ model: [model] })),
    ...mostUsed(corpus, 'tags').map((tag) => ({ tag: [tag] })),
    { model: [modelA, modelB] },
    { model: [modelA], tag: [tagA] },
    { runs_on: ['ComfyUI'] },
    { runs_on: ['External or Remote API'] },
    { is_app: true },
    { is_app: false },
    { is_app: true, tag: [tagA] }
  ]
  return [
    ...keys.flatMap((category) =>
      BROWSE_SORTS.map((sort) => ({
        source: 'browse',
        query: query({ category, sort })
      }))
    ),
    ...filters.flatMap((filter) =>
      ['default', 'popular'].map((sort) => ({
        source: 'filter',
        query: query({ ...filter, sort: sort as GoldenSort })
      }))
    )
  ].map((entry, index) => ({
    id: `en-browse-${index}`,
    locale: 'en',
    ...entry
  }))
}

function searchCases(
  corpusByLocale: Map<string, CorpusTemplate[]>
): GoldenCase[] {
  const english = corpusByLocale.get('en') ?? []
  const exact = english
    .filter((_, index) => index % 50 === 0)
    .flatMap((template) => [template.name, template.title ?? template.name])
  const searches = [
    ...queries.searches.map(({ locale, q }) => ({
      locale,
      q,
      source: 'search'
    })),
    ...exact.map((q) => ({ locale: 'en', q, source: 'exact-name-or-title' }))
  ]
  const fromSearches = searches.flatMap(({ locale, q, source }, index) =>
    (['relevance', 'popular'] as GoldenSort[]).map((sort) => ({
      id: `${locale}-search-${index}-${sort}`,
      locale,
      source,
      query: query({ q, sort })
    }))
  )
  const fromEvals = queries.mcpEvals.map(({ case: name, q, tag, sort }) => ({
    id: `mcp-eval-${name}`,
    locale: 'en',
    source: `mcp-eval:${name}@${queries.evalsCommit}`,
    query: query({
      q,
      tag: tag ?? [],
      sort: (sort ?? (q ? 'relevance' : 'default')) as GoldenSort
    })
  }))
  return [...fromSearches, ...fromEvals]
}

const locales = [
  ...new Set(['en', ...queries.searches.map(({ locale }) => locale)])
]
const english = readIndex('en')
const corpusByLocale = new Map(
  locales.map((locale) => [locale, buildCorpus(english, readIndex(locale))])
)
const englishCorpus = corpusByLocale.get('en') ?? []
const cases = [
  ...browseCases(english, englishCorpus),
  ...searchCases(corpusByLocale)
]

mkdirSync(outDir, { recursive: true })
for (const [locale, corpus] of corpusByLocale) {
  writeFileSync(
    join(outDir, `corpus.${locale}.json`),
    `${JSON.stringify(corpus)}\n`
  )
}
const answers = cases.map((golden) => {
  const corpus = corpusByLocale.get(golden.locale) ?? englishCorpus
  const { names, facets } = goldenAnswer(corpus, english, golden.query, now)
  return {
    ...golden,
    total: names.length,
    top: names.slice(0, TOP_NAMES),
    namesSha256: createHash('sha256').update(names.join('\n')).digest('hex'),
    facets
  }
})
writeFileSync(
  join(outDir, 'cases.json'),
  `${JSON.stringify({ now: values.now, surface: 'cloud', sidebar: sidebarKeys(english), cases: answers })}\n`
)
process.stdout.write(
  `Wrote ${answers.length} cases for ${locales.join(', ')} to ${outDir}\n`
)
