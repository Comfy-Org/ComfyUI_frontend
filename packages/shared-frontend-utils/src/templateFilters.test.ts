import { describe, expect, it } from 'vitest'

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

const templates: FilterableTemplate[] = [
  {
    name: 'b_api',
    title: 'Beta',
    models: ['Flux'],
    tags: ['Video'],
    openSource: false,
    usage: 30,
    date: '2025-03-01',
    size: 5,
  },
  {
    name: 'a_local',
    title: 'alpha',
    models: ['Wan', 'Flux'],
    tags: ['Image'],
    usage: 10,
    date: '2025-06-01',
  },
  {
    name: 'c_numbered',
    title: '3D Scene',
    tags: ['3D'],
    usage: 20,
    size: 2,
  },
]

const names = (list: FilterableTemplate[]) => list.map((t) => t.name)

describe('isTemplateVisibleForDistributions', () => {
  it.for([
    { allowed: undefined, visible: true },
    { allowed: [], visible: true },
    { allowed: ['cloud'], visible: true },
    { allowed: ['local', 'desktop'], visible: false },
  ])('$allowed on cloud is visible: $visible', ({ allowed, visible }) => {
    expect(
      isTemplateVisibleForDistributions({ includeOnDistributions: allowed }, [
        'cloud',
      ]),
    ).toBe(visible)
  })
})

describe('filters', () => {
  it('keeps templates with any selected model and drops ones without models', () => {
    expect(
      names(filterByAnySelected(templates, ['Wan', 'Flux'], (t) => t.models)),
    ).toEqual(['b_api', 'a_local'])
  })

  it('keeps every template when nothing is selected', () => {
    expect(names(filterByAnySelected(templates, [], (t) => t.tags))).toEqual(
      names(templates),
    )
  })

  it.for([
    { runsOn: [RUNS_ON_COMFYUI], expected: ['a_local', 'c_numbered'] },
    { runsOn: [RUNS_ON_EXTERNAL_API], expected: ['b_api'] },
    { runsOn: ['Somewhere else'], expected: [] },
  ])('runs on $runsOn keeps $expected', ({ runsOn, expected }) => {
    expect(names(filterByRunsOn(templates, runsOn))).toEqual(expected)
  })

  it('finds the largest usage, and 0 for no templates', () => {
    expect(largestUsage(templates)).toBe(30)
    expect(largestUsage([])).toBe(0)
  })
})

describe('sortTemplates', () => {
  it.for<[TemplateSortMode, string[]]>([
    ['popular', ['b_api', 'c_numbered', 'a_local']],
    ['alphabetical', ['a_local', 'b_api', 'c_numbered']],
    ['newest', ['a_local', 'b_api', 'c_numbered']],
    ['model-size-low-to-high', ['c_numbered', 'b_api', 'a_local']],
    ['recommended', ['a_local', 'c_numbered', 'b_api']],
    ['relevance', ['b_api', 'a_local', 'c_numbered']],
    ['vram-low-to-high', ['b_api', 'a_local', 'c_numbered']],
  ])('%s gives %j', ([sort, expected]) => {
    const score = (t: FilterableTemplate) => -(t.usage ?? 0) * (t.size ?? 1)
    expect(names(sortTemplates(templates, sort, score))).toEqual(expected)
  })

  it('keeps the input order for equal keys', () => {
    const tied: FilterableTemplate[] = [
      { name: 'first', usage: 5 },
      { name: 'second', usage: 5 },
      { name: 'third', usage: 9 },
    ]
    expect(names(sortTemplates(tied, 'popular', () => 0))).toEqual([
      'third',
      'first',
      'second',
    ])
  })

  it('sorts alphabetically by the localized title first', () => {
    const localized: FilterableTemplate[] = [
      { name: 'a', title: 'Alpha', localizedTitle: 'Zeta' },
      { name: 'b', title: 'Beta' },
    ]
    expect(names(sortTemplates(localized, 'alphabetical', () => 0))).toEqual([
      'b',
      'a',
    ])
  })

  it('does not change the input order', () => {
    const input = [...templates]
    sortTemplates(input, 'popular', () => 0)
    expect(names(input)).toEqual(names(templates))
  })
})
