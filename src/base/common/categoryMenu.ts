/** A subcategory or a leaf item of a menu grouped by slash-separated category paths. */
export type CategoryMenuEntry<T> =
  | {
      kind: 'category'
      label: string
      path: string
      children: CategoryMenuEntry<T>[]
    }
  | { kind: 'item'; label: string; item: T }

interface Folder<T> {
  label: string
  path: string
  folders: Map<string, Folder<T>>
  items: T[]
}

function newFolder<T>(label: string, path: string): Folder<T> {
  return { label, path, folders: new Map(), items: [] }
}

function categoryLabel(segment: string): string {
  return segment.includes('::') ? segment.split('::', 2)[1] : segment
}

function compareLabels(a: { label: string }, b: { label: string }): number {
  return a.label.localeCompare(b.label, undefined, {
    numeric: true,
    sensitivity: 'base',
  })
}

/** Groups items by category path: subcategories first, then items, each in natural label order. */
export function buildCategoryMenu<T>(
  items: readonly T[],
  categoryOf: (item: T) => string | undefined,
  labelOf: (item: T) => string,
): CategoryMenuEntry<T>[] {
  const root = newFolder<T>('', '')
  for (const item of items) {
    const segments = (categoryOf(item) ?? '').split('/').filter(Boolean)
    const folder = segments.reduce((parent, segment) => {
      const existing = parent.folders.get(segment)
      if (existing) return existing
      const created = newFolder<T>(
        categoryLabel(segment),
        `${parent.path}${segment}/`,
      )
      parent.folders.set(segment, created)
      return created
    }, root)
    folder.items.push(item)
  }

  function toEntries(folder: Folder<T>): CategoryMenuEntry<T>[] {
    const categories = [...folder.folders.values()]
      .sort(compareLabels)
      .map((child): CategoryMenuEntry<T> => ({
        kind: 'category',
        label: child.label,
        path: child.path,
        children: toEntries(child),
      }))
    const leaves = folder.items
      .map((item): CategoryMenuEntry<T> => ({
        kind: 'item',
        label: labelOf(item),
        item,
      }))
      .sort(compareLabels)
    return [...categories, ...leaves]
  }

  return toEntries(root)
}
