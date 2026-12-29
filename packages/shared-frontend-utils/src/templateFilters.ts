export interface FilterableTemplate {
  name: string
  title?: string
  localizedTitle?: string
  models?: string[]
  tags?: string[]
  openSource?: boolean
  usage?: number
  date?: string
  size?: number
  includeOnDistributions?: string[]
}

export type TemplateBrowseSort =
  | 'recommended'
  | 'popular'
  | 'alphabetical'
  | 'newest'
  | 'vram-low-to-high'
  | 'model-size-low-to-high'

export type TemplateSortMode = TemplateBrowseSort | 'relevance'

export const RUNS_ON_COMFYUI = 'ComfyUI'
export const RUNS_ON_EXTERNAL_API = 'External or Remote API'

/** A template without `includeOnDistributions` shows on every distribution. */
export function isTemplateVisibleForDistributions(
  template: Pick<FilterableTemplate, 'includeOnDistributions'>,
  distributions: readonly string[],
): boolean {
  const allowed = template.includeOnDistributions
  if (!allowed?.length) return true
  return distributions.some((distribution) => allowed.includes(distribution))
}

/** Keeps templates that carry any selected value; no selection keeps all. */
export function filterByAnySelected<T>(
  templates: T[],
  selected: readonly string[],
  valuesOf: (template: T) => readonly string[] | undefined,
): T[] {
  if (selected.length === 0) return templates
  return templates.filter((template) => {
    const values = valuesOf(template)
    return (
      Array.isArray(values) && selected.some((value) => values.includes(value))
    )
  })
}

function runsOnOf(template: Pick<FilterableTemplate, 'openSource'>): string {
  return template.openSource === false ? RUNS_ON_EXTERNAL_API : RUNS_ON_COMFYUI
}

export function filterByRunsOn<
  T extends Pick<FilterableTemplate, 'openSource'>,
>(templates: T[], runsOn: readonly string[]): T[] {
  return filterByAnySelected(templates, runsOn, (template) => [
    runsOnOf(template),
  ])
}

export function largestUsage(
  templates: readonly Pick<FilterableTemplate, 'usage'>[],
): number {
  return templates.reduce(
    (max, template) => Math.max(max, template.usage ?? 0),
    0,
  )
}

function displayTitle(template: FilterableTemplate): string {
  return (
    template.localizedTitle ||
    template.title ||
    template.name ||
    ''
  ).trim()
}

function compareAlphabetical(
  a: FilterableTemplate,
  b: FilterableTemplate,
): number {
  const titleA = displayTitle(a)
  const titleB = displayTitle(b)
  const numericA = /^\d/.test(titleA)
  const numericB = /^\d/.test(titleB)
  if (numericA !== numericB) return numericA ? 1 : -1
  return titleA.localeCompare(titleB, undefined, {
    numeric: true,
    sensitivity: 'base',
  })
}

function dateValue(template: FilterableTemplate): number {
  return new Date(template.date || '1970-01-01').getTime()
}

function sizeValue(template: FilterableTemplate): number {
  return typeof template.size === 'number'
    ? template.size
    : Number.POSITIVE_INFINITY
}

/** A sorted copy; `relevance` and `vram-low-to-high` keep the input order. */
export function sortTemplates<T extends FilterableTemplate>(
  templates: readonly T[],
  sort: TemplateSortMode,
  scoreRecommended: (template: T) => number,
): T[] {
  const sorted = [...templates]
  switch (sort) {
    case 'recommended':
      return sorted.sort((a, b) => scoreRecommended(b) - scoreRecommended(a))
    case 'popular':
      return sorted.sort((a, b) => (b.usage ?? 0) - (a.usage ?? 0))
    case 'alphabetical':
      return sorted.sort(compareAlphabetical)
    case 'newest':
      return sorted.sort((a, b) => dateValue(b) - dateValue(a))
    case 'model-size-low-to-high':
      return sorted.sort((a, b) => {
        const sizeA = sizeValue(a)
        const sizeB = sizeValue(b)
        return sizeA === sizeB ? 0 : sizeA - sizeB
      })
    default:
      return sorted
  }
}
