import { describe, expect, it } from 'vitest'

import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'

import { orderTargets, sameTarget, stepAcross } from './useBlankCanvasSearch'

function template(name: string): TemplateInfo {
  return { name, description: '', mediaType: 'image', mediaSubtype: 'webp' }
}

const best = template('best')
const other = template('other')

function kinds(targets: ReturnType<typeof orderTargets>): string[] {
  return targets.map((target) =>
    target.kind === 'agent' ? 'agent' : target.template.name
  )
}

describe('orderTargets', () => {
  it('puts the agent first when no match is strong', () => {
    expect(
      kinds(orderTargets([best, other], { strong: false, canAskAgent: true }))
    ).toEqual(['agent', 'best', 'other'])
  })

  it('puts a strong match first and the agent right after it', () => {
    expect(
      kinds(orderTargets([best, other], { strong: true, canAskAgent: true }))
    ).toEqual(['best', 'agent', 'other'])
  })

  it('offers only the agent when nothing matches', () => {
    expect(
      kinds(orderTargets([], { strong: false, canAskAgent: true }))
    ).toEqual(['agent'])
  })

  it('leaves the agent out when it is unavailable', () => {
    expect(
      kinds(orderTargets([best], { strong: false, canAskAgent: false }))
    ).toEqual(['best'])
  })
})

describe('sameTarget', () => {
  it('compares templates by name', () => {
    expect(
      sameTarget(
        { kind: 'template', template: best },
        { kind: 'template', template: template('best') }
      )
    ).toBe(true)
    expect(
      sameTarget(
        { kind: 'template', template: best },
        { kind: 'template', template: other }
      )
    ).toBe(false)
    expect(sameTarget(null, { kind: 'agent' })).toBe(false)
    expect(sameTarget({ kind: 'agent' }, { kind: 'agent' })).toBe(true)
  })
})

describe('stepAcross', () => {
  const targets = orderTargets([best, other, template('third')], {
    strong: true,
    canAskAgent: true
  })
  // best, agent, other, third

  it('skips the agent row between cards', () => {
    expect(stepAcross(targets, 0, 1)).toBe(2)
    expect(stepAcross(targets, 2, -1)).toBe(0)
  })

  it('stays put at either end', () => {
    expect(stepAcross(targets, 3, 1)).toBe(3)
    expect(stepAcross(targets, 0, -1)).toBe(0)
  })

  it('leaves the text cursor alone until a card is picked', () => {
    expect(stepAcross(targets, null, 1)).toBeNull()
    expect(stepAcross(targets, 1, 1)).toBeNull()
  })
})
