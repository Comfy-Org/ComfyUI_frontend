import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

import {
  buildCorpus,
  goldenAnswer,
  sidebarKeys,
} from '../src/templateSearchGolden'
import type {
  CorpusTemplate,
  GoldenQuery,
  GoldenSort,
  IndexCategory,
} from '../src/templateSearchGolden'
import queries from './templateSearchGoldenQueries.json'

const COLLATION_LOCALE = 'en-US'
const BROWSE_SORTS: GoldenSort[] = [
  'default',
  'recommended',
  'popular',
  'newest',
  'alphabetical',
  'size',
]
const FILTER_SORTS: GoldenSort[] = ['default', 'popular']
const SEARCH_SORTS: GoldenSort[] = ['relevance', 'popular']
const TOP_NAMES = 50

const { values } = parseArgs({
  options: {
    corpus: { type: 'string' },
    out: { type: 'string' },
    now: { type: 'string', default: '2026-12-01T00:00:00Z' },
  },
})
if (!values.corpus || !values.out) {
  throw new Error(
    'Usage: golden:template-search --corpus <dir with index.json and index.<locale>.json> --out <dir> [--now <ISO time>]',
  )
}
const collation = new Intl.Collator().resolvedOptions()
if (collation.locale !== COLLATION_LOCALE) {
  throw new Error(
    `The alphabetical sort uses the default collation, which is ${collation.locale} here. Run with LC_ALL=en_US.UTF-8.`,
  )
}
const corpusDir = values.corpus
const outDir = values.out
const now = Date.parse(values.now)
if (!Number.isFinite(now)) {
  throw new Error(
    `--now ${values.now} is not a valid ISO time, for example 2026-12-01T00:00:00Z`,
  )
}

interface GoldenCase {
  locale: string
  source: string
  query: GoldenQuery
}

function isGoldenSort(sort: string): sort is GoldenSort {
  return [...BROWSE_SORTS, 'relevance'].includes(sort)
}

function readIndex(locale: string): IndexCategory[] {
  const file = locale === 'en' ? 'index.json' : `index.${locale}.json`
  const index: unknown = JSON.parse(readFileSync(join(corpusDir, file), 'utf8'))
  if (!Array.isArray(index)) throw new Error(`${file} is not a category list`)
  return index
}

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

function caseId({ locale, source, query }: GoldenCase): string {
  const digest = createHash('sha256')
    .update(JSON.stringify(query))
    .digest('hex')
    .slice(0, 12)
  return `${locale}:${source.split('@')[0]}:${digest}`
}

function reachableInDialog({ query }: GoldenCase): boolean {
  if (query.sort === 'default' && !query.q) return false
  if (query.category === 'popular' && !query.q) return query.sort === 'popular'
  return true
}

function mostUsed(corpus: CorpusTemplate[], field: 'models' | 'tags') {
  const counts = new Map<string, number>()
  for (const value of corpus.flatMap((template) => template[field] ?? [])) {
    counts.set(value, (counts.get(value) ?? 0) + 1)
  }
  return [...counts]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, 8)
    .map(([value]) => value)
}

function browseCases(
  english: IndexCategory[],
  corpus: CorpusTemplate[],
): GoldenCase[] {
  const [modelA, modelB] = mostUsed(corpus, 'models')
  const [tagA] = mostUsed(corpus, 'tags')
  const filters: Partial<GoldenQuery>[] = [
    ...mostUsed(corpus, 'models').map((model) => ({ model: [model] })),
    ...mostUsed(corpus, 'tags').map((tag) => ({ tag: [tag] })),
    ...(modelA && modelB ? [{ model: [modelA, modelB] }] : []),
    ...(modelA && tagA ? [{ model: [modelA], tag: [tagA] }] : []),
    { runs_on: ['ComfyUI'] },
    { runs_on: ['External or Remote API'] },
    { is_app: true },
    { is_app: false },
    ...(tagA ? [{ is_app: true, tag: [tagA] }] : []),
  ]
  return [
    ...sidebarKeys(english).flatMap((category) =>
      BROWSE_SORTS.map((sort) => ({
        locale: 'en',
        source: 'browse',
        query: query({ category, sort }),
      })),
    ),
    ...filters.flatMap((filter) =>
      FILTER_SORTS.map((sort) => ({
        locale: 'en',
        source: 'filter',
        query: query({ ...filter, sort }),
      })),
    ),
  ]
}

function searchCases(englishCorpus: CorpusTemplate[]): GoldenCase[] {
  const exact = new Set(
    englishCorpus
      .filter((_, index) => index % 50 === 0)
      .flatMap((template) => [template.name, template.title ?? template.name]),
  )
  const searches = [
    ...queries.searches.map(({ locale, q }) => ({
      locale,
      q,
      source: 'search',
    })),
    ...[...exact].map((q) => ({
      locale: 'en',
      q,
      source: 'exact-name-or-title',
    })),
  ]
  const fromSearches = searches.flatMap(({ locale, q, source }) =>
    SEARCH_SORTS.map((sort) => ({ locale, source, query: query({ q, sort }) })),
  )
  const fromEvals = queries.mcpEvals.map(({ case: name, q, tag, sort }) => {
    const evalSort = sort ?? (q ? 'relevance' : 'default')
    if (!isGoldenSort(evalSort)) throw new Error(`Unknown sort ${evalSort}`)
    return {
      locale: 'en',
      source: `mcp-eval:${name}@${queries.evalsCommit}`,
      query: query({ q, tag: tag ?? [], sort: evalSort }),
    }
  })
  return [...fromSearches, ...fromEvals]
}

const locales = [
  ...new Set(['en', ...queries.searches.map(({ locale }) => locale)]),
]
const english = readIndex('en')
const corpusByLocale = new Map(
  locales.map((locale) => [locale, buildCorpus(english, readIndex(locale))]),
)
const englishCorpus = corpusByLocale.get('en') ?? []
const cases = [
  ...browseCases(english, englishCorpus),
  ...searchCases(englishCorpus),
]

mkdirSync(outDir, { recursive: true })
for (const [locale, corpus] of corpusByLocale) {
  writeFileSync(
    join(outDir, `corpus.${locale}.json`),
    `${JSON.stringify(corpus)}\n`,
  )
}
const answers = cases.map((golden) => {
  const corpus = corpusByLocale.get(golden.locale) ?? englishCorpus
  const { names, facets } = goldenAnswer(corpus, english, golden.query, now)
  return {
    id: caseId(golden),
    ...golden,
    reachable: reachableInDialog(golden) ? 'dialog' : 'api',
    total: names.length,
    top: names.slice(0, TOP_NAMES),
    namesSha256: createHash('sha256').update(names.join('\n')).digest('hex'),
    facets,
  }
})
const ids = new Set(answers.map(({ id }) => id))
if (ids.size !== answers.length) throw new Error('Two cases have the same id')
writeFileSync(
  join(outDir, 'cases.json'),
  `${JSON.stringify({
    now: values.now,
    surface: 'cloud',
    collation: {
      locale: collation.locale,
      numeric: true,
      sensitivity: 'base',
      icu: process.versions.icu,
    },
    sidebar: sidebarKeys(english),
    cases: answers,
  })}\n`,
)
process.stdout.write(
  `Wrote ${answers.length} cases for ${locales.join(', ')} to ${outDir}\n`,
)
