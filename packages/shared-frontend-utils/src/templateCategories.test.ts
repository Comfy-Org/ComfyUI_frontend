import { describe, expect, it } from 'vitest'

import {
  filterTemplatesByCategoryKey,
  templateCategoryFilters,
  templateCategoryKey,
} from './templateCategories'

const categories = [
  { category: 'Foundation', title: 'Image' },
  { category: 'Foundation', title: 'Video Tools' },
  { category: 'Applied', title: 'Product & Ads', isEssential: true },
  { title: 'Ungrouped' },
]

const templates = [
  {
    name: 'image',
    sourceModule: 'default',
    category: 'Image',
    categoryGroup: 'Foundation',
  },
  {
    name: 'video_tool',
    sourceModule: 'default',
    category: 'Video Tools',
    categoryGroup: 'Foundation',
    isPartnerNode: true,
  },
  {
    name: 'ads',
    sourceModule: 'default',
    category: 'Product & Ads',
    categoryGroup: 'Applied',
    isEssential: true,
  },
  { name: 'custom', sourceModule: 'my-pack', category: 'Extensions' },
]

describe('templateCategoryKey', () => {
  it.for([
    ['Generation', 'Image', 'generation-image'],
    ['API Nodes', 'Open Source', 'api-nodes-open-source'],
    ['GENERATION', 'VIDEO', 'generation-video'],
    ['basics', 'Product & Ads', 'basics-product-&-ads'],
  ])('keys %s / %s as %s', ([group, title, key]) => {
    expect(templateCategoryKey(group, title)).toBe(key)
  })
})

describe('filterTemplatesByCategoryKey', () => {
  const filters = templateCategoryFilters(categories)

  it('maps only grouped categories outside Basics', () => {
    expect([...filters.keys()]).toEqual([
      'foundation-image',
      'foundation-video-tools',
    ])
  })

  it.for([
    { key: 'all', names: ['image', 'video_tool', 'ads', 'custom'] },
    { key: 'popular', names: ['image', 'video_tool', 'ads', 'custom'] },
    { key: 'foundation-video-tools', names: ['video_tool'] },
    { key: 'basics-product-&-ads', names: ['ads'] },
    { key: 'partner-nodes', names: ['video_tool'] },
    { key: 'extension-my-pack', names: ['custom'] },
    { key: 'unknown-key', names: ['image', 'video_tool', 'ads', 'custom'] },
  ])('shows $names for $key', ({ key, names }) => {
    expect(
      filterTemplatesByCategoryKey(templates, key, filters).map((t) => t.name),
    ).toEqual(names)
  })
})
