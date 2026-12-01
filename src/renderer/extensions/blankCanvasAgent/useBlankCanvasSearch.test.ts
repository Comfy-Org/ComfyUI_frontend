import { describe, expect, it } from 'vitest'

import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'

import type { BlankCanvasTarget } from './useBlankCanvasSearch'
import { buildResultList, sameTarget } from './useBlankCanvasSearch'

function template(name: string, isApp = false): TemplateInfo {
  return {
    name,
    description: '',
    mediaType: 'image',
    mediaSubtype: 'webp',
    isApp
  }
}

const best = template('best')
const flow = template('flow')
const app = template('app', true)

function names(targets: BlankCanvasTarget[]): string[] {
  return targets.map((target) =>
    target.kind === 'template' ? target.template.name : target.kind
  )
}

describe('buildResultList', () => {
  it('leads with the agent when no match is strong', () => {
    const list = buildResultList([best, app, flow], {
      strong: false,
      canAskAgent: true
    })

    expect(list.topHit).toBeNull()
    expect(list.agent).toBe('first')
    expect(names(list.targets)).toEqual([
      'agent',
      'best',
      'flow',
      'app',
      'seeAll'
    ])
  })

  it('puts a strong match on top and the agent last', () => {
    const list = buildResultList([best, app, flow], {
      strong: true,
      canAskAgent: true
    })

    expect(list.topHit?.name).toBe('best')
    expect(list.agent).toBe('last')
    expect(names(list.targets)).toEqual([
      'best',
      'flow',
      'app',
      'seeAll',
      'agent'
    ])
  })

  it('groups workflows apart from apps, without repeating the top hit', () => {
    const list = buildResultList([app, best, flow], {
      strong: true,
      canAskAgent: true
    })

    expect(list.topHit?.name).toBe('app')
    expect(list.workflows.map((t) => t.name)).toEqual(['best', 'flow'])
    expect(list.apps).toEqual([])
  })

  it('offers the agent and See all when nothing matches', () => {
    const list = buildResultList([], { strong: false, canAskAgent: true })

    expect(names(list.targets)).toEqual(['agent', 'seeAll'])
  })

  it('leaves the agent out when it is unavailable', () => {
    const list = buildResultList([best], { strong: true, canAskAgent: false })

    expect(list.agent).toBeNull()
    expect(names(list.targets)).toEqual(['best', 'seeAll'])
  })
})

describe('sameTarget', () => {
  it('compares templates by name and other rows by kind', () => {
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
    expect(sameTarget(null, { kind: 'agent' })).toBe(false)
    expect(sameTarget({ kind: 'agent' }, { kind: 'agent' })).toBe(true)
    expect(sameTarget({ kind: 'seeAll' }, { kind: 'agent' })).toBe(false)
  })
})
