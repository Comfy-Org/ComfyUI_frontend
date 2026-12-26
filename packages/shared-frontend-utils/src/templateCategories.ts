export interface CategorizedTemplate {
  sourceModule: string
  category?: string
  categoryGroup?: string
  isEssential?: boolean
  isPartnerNode?: boolean
}

export interface TemplateCategoryFilter {
  category: string
  categoryGroup: string
}

interface TemplateCategoryHeader {
  category?: string
  title: string
  isEssential?: boolean
}

function slug(text: string): string {
  return text.toLowerCase().replace(/\s+/g, '-')
}

/** Whether a sidebar key names a custom-node pack, whose templates always come from the local list. */
export function isExtensionCategoryKey(key: string): boolean {
  return key.startsWith('extension-')
}

/** The sidebar key of a category, for example `foundation-image`. */
export function templateCategoryKey(group: string, title: string): string {
  return `${slug(group)}-${slug(title)}`
}

/** Sidebar key to filter, for every grouped category that is not a Basics one. */
export function templateCategoryFilters(
  categories: readonly TemplateCategoryHeader[],
): Map<string, TemplateCategoryFilter> {
  const filters = new Map<string, TemplateCategoryFilter>()
  for (const { category: group, title, isEssential } of categories) {
    if (isEssential || !group) continue
    filters.set(templateCategoryKey(group, title), {
      category: title,
      categoryGroup: group,
    })
  }
  return filters
}

/** The templates a sidebar key shows; an unknown key shows every template. */
export function filterTemplatesByCategoryKey<T extends CategorizedTemplate>(
  templates: T[],
  key: string,
  filters: ReadonlyMap<string, TemplateCategoryFilter>,
): T[] {
  if (key === 'all' || key === 'popular') return templates
  if (key === 'partner-nodes') {
    return templates.filter((template) => template.isPartnerNode)
  }
  if (key.startsWith('basics-')) {
    const basicsTitle = key.replace('basics-', '')
    return templates.filter(
      (template) =>
        template.isEssential &&
        template.category !== undefined &&
        slug(template.category) === basicsTitle,
    )
  }
  if (isExtensionCategoryKey(key)) {
    const moduleName = key.replace('extension-', '')
    return templates.filter((template) => template.sourceModule === moduleName)
  }
  const filter = filters.get(key)
  if (!filter) return templates
  return templates.filter(
    (template) =>
      (!filter.category || template.category === filter.category) &&
      template.categoryGroup === filter.categoryGroup,
  )
}
