import { describe, expect, it } from 'vitest'

import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'

import type { RecentRow } from './useRecentWorkflows'
import type { StartScreenTarget } from './startScreenResults'
import { groupStartScreenResults, sameTarget } from './startScreenResults'

function template(name: string): TemplateInfo {
  return { name, description: '', mediaType: 'image', mediaSubtype: 'webp' }
}

function recent(name: string): RecentRow {
  return {
    key: name,
    name,
    path: `workflows/${name}.json`,
    editedAt: 0,
    open: false,
    unsaved: false,
    workflow: {} as RecentRow['workflow']
  }
}

function names(targets: StartScreenTarget[]): string[] {
  return targets.map((target) => {
    if (target.kind === 'template') return target.template.name
    if (target.kind === 'recent') return target.row.name
    return target.kind
  })
}

describe('groupStartScreenResults', () => {
  it('lists Recent, then Templates, then the agent', () => {
    const results = groupStartScreenResults({
      recent: [recent('street')],
      templates: [template('flux'), template('wan')],
      canAskAgent: true
    })

    expect(names(results.targets)).toEqual(['street', 'flux', 'wan', 'agent'])
  })

  it('shows five rows in all, with at most two from Recent', () => {
    const results = groupStartScreenResults({
      recent: ['a', 'b', 'c'].map(recent),
      templates: ['1', '2', '3', '4', '5'].map(template),
      canAskAgent: false
    })

    expect(names(results.targets)).toEqual(['a', 'b', '1', '2', '3'])
  })

  it('lets templates fill all five rows when nothing recent matches', () => {
    const results = groupStartScreenResults({
      recent: [],
      templates: ['1', '2', '3', '4', '5', '6'].map(template),
      canAskAgent: false
    })

    expect(results.templates).toHaveLength(5)
  })

  it('leaves the agent out when it is not available', () => {
    const results = groupStartScreenResults({
      recent: [],
      templates: [template('flux')],
      canAskAgent: false
    })

    expect(names(results.targets)).toEqual(['flux'])
  })
})

describe('sameTarget', () => {
  it('compares templates by name and recent rows by key', () => {
    expect(
      sameTarget(
        { kind: 'template', template: template('flux') },
        { kind: 'template', template: template('flux') }
      )
    ).toBe(true)
    expect(
      sameTarget(
        { kind: 'recent', row: recent('a') },
        { kind: 'recent', row: recent('b') }
      )
    ).toBe(false)
    expect(sameTarget(null, { kind: 'agent' })).toBe(false)
  })
})
