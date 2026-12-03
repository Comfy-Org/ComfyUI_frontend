import { describe, expect, it } from 'vitest'

import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'

import type {
  BlankCanvasTarget,
  SavedWorkflowRow
} from './useBlankCanvasSearch'
import { buildResultList, sameTarget } from './useBlankCanvasSearch'

function template(name: string): TemplateInfo {
  return { name, description: '', mediaType: 'image', mediaSubtype: 'webp' }
}

function saved(name: string): SavedWorkflowRow {
  return { key: name, name, editedAt: 0, workflow: null }
}

const best = template('best')
const flow = template('flow')
const street = saved('krea-street')

function names(targets: BlankCanvasTarget[]): string[] {
  return targets.map((target) => {
    if (target.kind === 'template') return target.template.name
    if (target.kind === 'saved') return target.row.name
    return target.kind
  })
}

describe('buildResultList', () => {
  it('lists Recent, then Workflows in match order, then See all and the agent', () => {
    const list = buildResultList({
      templates: [best, flow],
      strong: true,
      saved: [street],
      canAskAgent: true
    })

    expect(names(list.targets)).toEqual([
      'krea-street',
      'best',
      'flow',
      'seeAll',
      'agent'
    ])
  })

  it('preselects a strong match in its own section, below Recent', () => {
    const list = buildResultList({
      templates: [best, flow],
      strong: true,
      saved: [street],
      canAskAgent: true
    })

    expect(names([list.enterDefault!])).toEqual(['best'])
  })

  it('keeps the agent last and Enter on the first row when no match is strong', () => {
    const list = buildResultList({
      templates: [flow, best],
      strong: false,
      saved: [],
      canAskAgent: true
    })

    expect(names(list.targets)).toEqual(['flow', 'best', 'seeAll', 'agent'])
    expect(names([list.enterDefault!])).toEqual(['flow'])
  })

  it('shows five rows in all, templates filling what Recent leaves', () => {
    const templates = ['a', 'b', 'c', 'd', 'e'].map(template)
    const withRecent = buildResultList({
      templates,
      strong: false,
      saved: [street, saved('krea-portrait')],
      canAskAgent: false
    })
    const withoutRecent = buildResultList({
      templates,
      strong: false,
      saved: [],
      canAskAgent: false
    })

    expect(names(withRecent.targets)).toEqual([
      'krea-street',
      'krea-portrait',
      'a',
      'b',
      'c',
      'seeAll'
    ])
    expect(withoutRecent.workflows).toHaveLength(5)
  })

  it('leaves out See all results when the version has none', () => {
    const list = buildResultList({
      templates: [],
      strong: false,
      saved: [],
      canAskAgent: true,
      canSeeAll: false
    })

    expect(names(list.targets)).toEqual(['agent'])
    expect(names([list.enterDefault!])).toEqual(['agent'])
  })

  it('sends Enter to the agent when nothing matches', () => {
    const list = buildResultList({
      templates: [],
      strong: false,
      saved: [],
      canAskAgent: true
    })

    expect(names(list.targets)).toEqual(['seeAll', 'agent'])
    expect(names([list.enterDefault!])).toEqual(['agent'])
  })

  it('counts a saved workflow as a result row for Enter', () => {
    const list = buildResultList({
      templates: [],
      strong: false,
      saved: [street],
      canAskAgent: true
    })

    expect(names([list.enterDefault!])).toEqual(['krea-street'])
  })

  it('falls back to See all when the agent is unavailable and nothing matches', () => {
    const list = buildResultList({
      templates: [],
      strong: false,
      saved: [],
      canAskAgent: false
    })

    expect(names(list.targets)).toEqual(['seeAll'])
    expect(names([list.enterDefault!])).toEqual(['seeAll'])
  })
})

describe('sameTarget', () => {
  it('compares templates by name, saved workflows by key, other rows by kind', () => {
    expect(
      sameTarget(
        { kind: 'template', template: best },
        { kind: 'template', template: template('best') }
      )
    ).toBe(true)
    expect(
      sameTarget(
        { kind: 'template', template: best },
        { kind: 'template', template: flow }
      )
    ).toBe(false)
    expect(
      sameTarget(
        { kind: 'saved', row: street },
        { kind: 'saved', row: saved('krea-street') }
      )
    ).toBe(true)
    expect(sameTarget(null, { kind: 'agent' })).toBe(false)
    expect(sameTarget({ kind: 'agent' }, { kind: 'agent' })).toBe(true)
    expect(sameTarget({ kind: 'seeAll' }, { kind: 'agent' })).toBe(false)
  })
})
