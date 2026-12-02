import { describe, expect, it } from 'vitest'

import { startScreenLoadTarget, templateTabPath } from './startScreenLoad'

function tab(isTemporary: boolean) {
  return { isTemporary, path: 'workflows/Unsaved Workflow (4).json' }
}

describe('startScreenLoadTarget', () => {
  it.for([
    {
      case: 'an empty unsaved tab',
      active: tab(true),
      empty: true,
      inPlace: true
    },
    { case: 'a saved tab', active: tab(false), empty: true, inPlace: false },
    {
      case: 'a tab with nodes',
      active: tab(true),
      empty: false,
      inPlace: false
    },
    { case: 'no active tab', active: null, empty: true, inPlace: false }
  ])(
    'loads in place only for $case: $inPlace',
    ({ active, empty, inPlace }) => {
      expect(startScreenLoadTarget(active, { isEmpty: empty })).toBe(
        inPlace ? active : undefined
      )
    }
  )
})

describe('templateTabPath', () => {
  it('names the tab after the template, like a new template tab', () => {
    expect(templateTabPath('image_z_image_turbo', () => false)).toBe(
      'workflows/image_z_image_turbo.json'
    )
  })

  it('numbers the name when other tabs already use it', () => {
    const taken = new Set([
      'workflows/image_z_image_turbo.json',
      'workflows/image_z_image_turbo (2).json'
    ])
    expect(
      templateTabPath('image_z_image_turbo', (path) => taken.has(path))
    ).toBe('workflows/image_z_image_turbo (3).json')
  })
})
