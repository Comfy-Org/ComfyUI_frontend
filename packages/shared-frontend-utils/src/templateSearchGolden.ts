import {
  filterTemplatesByCategoryKey,
  templateCategoryFilters,
  templateCategoryKey,
} from './templateCategories'
import type { TemplateCategoryFilter } from './templateCategories'
import {
  RUNS_ON_COMFYUI,
  RUNS_ON_EXTERNAL_API,
  filterByAnySelected,
  filterByRunsOn,
  isTemplateVisibleForDistributions,
  largestUsage,
  sortTemplates,
} from './templateFilters'
import type { FilterableTemplate, TemplateSortMode } from './templateFilters'
import { recommendedScore } from './templateRanking'
import { createTemplateSearchIndex, searchTemplates } from './templateSearch'

interface IndexTemplate extends FilterableTemplate {
  description?: string
  searchRank?: number
  isApp?: boolean
}

export interface IndexCategory {
  moduleName: string
  category?: string
  title: string
  isEssential?: boolean
  templates: IndexTemplate[]
}

export interface CorpusTemplate extends IndexTemplate {
  sourceModule: string
  category: string
  categoryGroup?: string
  isEssential?: boolean
  isPartnerNode: boolean
}

export type GoldenSort =
  | 'default'
  | 'recommended'
  | 'popular'
  | 'newest'
  | 'alphabetical'
  | 'size'
  | 'relevance'

export interface GoldenQuery {
  q?: string
  category: string
  is_app?: boolean
  model: string[]
  tag: string[]
  runs_on: string[]
  sort: GoldenSort
}

interface GoldenFacetValue {
  value: string
  count: number
}

interface GoldenAnswer {
  names: string[]
  facets: {
    categories: { key: string; count: number }[]
    models: GoldenFacetValue[]
    tags: GoldenFacetValue[]
    runs_on: GoldenFacetValue[]
  }
}

const MODAL_SORT: Record<GoldenSort, TemplateSortMode> = {
  default: 'relevance',
  relevance: 'relevance',
  recommended: 'recommended',
  popular: 'popular',
  newest: 'newest',
  alphabetical: 'alphabetical',
  size: 'model-size-low-to-high',
}

const CLOUD_DISTRIBUTIONS = ['cloud']

/** Localized templates keyed by the English category, which the sidebar keys come from. */
export function buildCorpus(
  english: readonly IndexCategory[],
  localized: readonly IndexCategory[],
): CorpusTemplate[] {
  if (localized.length !== english.length) {
    throw new Error(
      `Locale file has ${localized.length} categories, English has ${english.length}`,
    )
  }
  return english.flatMap((englishCategory, categoryIndex) => {
    const templates = localized[categoryIndex].templates
    if (templates.length !== englishCategory.templates.length) {
      throw new Error(
        `Locale file template count differs in ${englishCategory.title}`,
      )
    }
    return englishCategory.templates.map((englishTemplate, templateIndex) => {
      const template = templates[templateIndex]
      if (template.name !== englishTemplate.name) {
        throw new Error(
          `Locale file order differs at ${englishCategory.title}/${englishTemplate.name}`,
        )
      }
      return {
        ...template,
        sourceModule: englishCategory.moduleName,
        category: englishCategory.title,
        categoryGroup: englishCategory.category,
        isEssential: englishCategory.isEssential,
        isPartnerNode: template.openSource === false,
      }
    })
  })
}

/** The sidebar keys in the modal's order. */
export function sidebarKeys(english: readonly IndexCategory[]): string[] {
  const basics = english
    .filter((category) => category.isEssential && category.templates.length)
    .map((category) => templateCategoryKey('basics', category.title))
  const grouped = [...templateCategoryFilters(english).keys()]
  const hasPartnerNodes = english.some((category) =>
    category.templates.some((template) => template.openSource === false),
  )
  return [
    'all',
    'popular',
    ...basics,
    ...grouped,
    ...(hasPartnerNodes ? ['partner-nodes'] : []),
  ]
}

function inScope(
  corpus: CorpusTemplate[],
  query: GoldenQuery,
  filters: ReadonlyMap<string, TemplateCategoryFilter>,
): CorpusTemplate[] {
  const byCategory = filterTemplatesByCategoryKey(
    corpus,
    query.category,
    filters,
  )
  const byType =
    query.is_app === undefined
      ? byCategory
      : byCategory.filter(
          (template) => (template.isApp === true) === query.is_app,
        )
  return byType.filter((template) =>
    isTemplateVisibleForDistributions(template, CLOUD_DISTRIBUTIONS),
  )
}

function distinctSorted(values: readonly (readonly string[] | undefined)[]) {
  return [...new Set(values.flatMap((list) => list ?? []))].sort()
}

const scopeIndexes = new WeakMap<
  CorpusTemplate[],
  Map<string, ReturnType<typeof createTemplateSearchIndex>>
>()

function scopeIndex(
  corpus: CorpusTemplate[],
  scope: CorpusTemplate[],
  query: GoldenQuery,
) {
  const indexes = scopeIndexes.get(corpus) ?? new Map()
  scopeIndexes.set(corpus, indexes)
  const key = `${query.category}|${query.is_app}`
  const index =
    indexes.get(key) ??
    createTemplateSearchIndex(
      scope.map((template) => ({
        ...template,
        localizedTitle: template.title,
        localizedDescription: template.description,
      })),
    )
  indexes.set(key, index)
  return index
}

function searched(
  corpus: CorpusTemplate[],
  scope: CorpusTemplate[],
  query: GoldenQuery,
): CorpusTemplate[] {
  if (!query.q?.trim()) return scope
  const byName = new Map(scope.map((template) => [template.name, template]))
  return searchTemplates(scopeIndex(corpus, scope, query), query.q).flatMap(
    (name) => byName.get(name) ?? [],
  )
}

/** The templates the modal lists for a query, in its order. */
export function runGoldenQuery(
  corpus: CorpusTemplate[],
  filters: ReadonlyMap<string, TemplateCategoryFilter>,
  query: GoldenQuery,
  now: number,
): CorpusTemplate[] {
  const scope = inScope(corpus, query, filters)
  const models = distinctSorted(scope.map((template) => template.models))
  const tags = distinctSorted(scope.map((template) => template.tags))
  const matched = filterByRunsOn(
    filterByAnySelected(
      filterByAnySelected(
        searched(corpus, scope, query),
        query.model.filter((model) => models.includes(model)),
        (template) => template.models,
      ),
      query.tag.filter((tag) => tags.includes(tag)),
      (template) => template.tags,
    ),
    query.runs_on,
  )
  const largest = largestUsage(matched)
  return sortTemplates(matched, MODAL_SORT[query.sort], (template) =>
    recommendedScore(template, largest, now),
  )
}

function countBy(
  matched: CorpusTemplate[],
  values: string[],
  valuesOf: (template: CorpusTemplate) => readonly string[] | undefined,
): GoldenFacetValue[] {
  return values.map((value) => ({
    value,
    count: matched.filter((template) => valuesOf(template)?.includes(value))
      .length,
  }))
}

/** Names in order plus facets, each counted with its own filter removed. */
export function goldenAnswer(
  corpus: CorpusTemplate[],
  english: readonly IndexCategory[],
  query: GoldenQuery,
  now: number,
): GoldenAnswer {
  const filters = templateCategoryFilters(english)
  const run = (changes: Partial<GoldenQuery>) =>
    runGoldenQuery(corpus, filters, { ...query, ...changes }, now)
  const scope = inScope(corpus, query, filters)
  const runsOn = (template: CorpusTemplate) => [
    template.openSource === false ? RUNS_ON_EXTERNAL_API : RUNS_ON_COMFYUI,
  ]
  return {
    names: run({}).map((template) => template.name),
    facets: {
      categories: sidebarKeys(english).map((key) => ({
        key,
        count: run({ category: key }).length,
      })),
      models: countBy(
        run({ model: [] }),
        distinctSorted(scope.map((template) => template.models)),
        (template) => template.models,
      ),
      tags: countBy(
        run({ tag: [] }),
        distinctSorted(scope.map((template) => template.tags)),
        (template) => template.tags,
      ),
      runs_on: countBy(
        run({ runs_on: [] }),
        [RUNS_ON_COMFYUI, RUNS_ON_EXTERNAL_API],
        runsOn,
      ),
    },
  }
}
