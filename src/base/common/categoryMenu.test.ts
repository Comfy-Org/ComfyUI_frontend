import { describe, expect, it } from 'vitest'

import { buildCategoryMenu } from './categoryMenu'

interface Entry {
  category?: string
  title: string
}

function menu(entries: Entry[]) {
  return buildCategoryMenu(
    entries,
    (entry) => entry.category,
    (entry) => entry.title,
  )
}

describe(buildCategoryMenu, () => {
  it('nests items by category path with categories before items, in natural order', () => {
    const result = menu([
      { category: 'img/Cat10', title: 'ten' },
      { category: 'img', title: 'b leaf' },
      { category: 'img/cat2', title: 'two' },
      { category: 'img', title: 'A leaf' },
      { title: 'root item' },
    ])

    expect(result).toMatchObject([
      {
        kind: 'category',
        label: 'img',
        path: 'img/',
        children: [
          { kind: 'category', label: 'cat2', path: 'img/cat2/' },
          { kind: 'category', label: 'Cat10', path: 'img/Cat10/' },
          { kind: 'item', label: 'A leaf' },
          { kind: 'item', label: 'b leaf' },
        ],
      },
      { kind: 'item', label: 'root item' },
    ])
  })

  it('labels a namespaced category segment by its name after "::"', () => {
    const [category] = menu([{ category: 'pack::Tools', title: 'x' }])

    expect(category).toMatchObject({ label: 'Tools', path: 'pack::Tools/' })
  })
})
