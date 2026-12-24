import { describe, expect, it } from 'vitest'

import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'

import { slotDivergenceKind } from './docOpMinter'

describe('slotDivergenceKind', () => {
  function plain() {
    return new LGraphNode('Plain')
  }

  it('is unknown without a live node', () => {
    expect(slotDivergenceKind(undefined, { name: 'image' }, {})).toBe('unknown')
  })

  it('names a subgraph host before any other class', () => {
    const host = createTestSubgraphNode(createTestSubgraph())
    expect(
      slotDivergenceKind(
        host,
        { name: 'seed' },
        { declared: true, docInputs: ['*'] },
      ),
    ).toBe('subgraph_host')
  })

  it('names an any-type input an extension renamed to a concrete type', () => {
    expect(
      slotDivergenceKind(
        plain(),
        { name: 'LATENT' },
        { declared: false, docInputs: ['*'] },
      ),
    ).toBe('any_type_rename')
  })

  it('does not call the any-type slot itself a rename', () => {
    expect(
      slotDivergenceKind(
        plain(),
        { name: '*' },
        { declared: false, docInputs: ['*'] },
      ),
    ).toBe('undeclared')
  })

  it('names a declared input declared even when the doc has an any-type slot', () => {
    expect(
      slotDivergenceKind(
        plain(),
        { name: 'LATENT' },
        { declared: true, docInputs: ['*'] },
      ),
    ).toBe('declared')
  })

  it('does not call it a rename while the live node keeps its any-type slot', () => {
    expect(
      slotDivergenceKind(
        plain(),
        { name: 'image_2' },
        {
          declared: false,
          docInputs: ['image_1', '*'],
          liveInputs: ['image_1', 'image_2', '*'],
        },
      ),
    ).toBe('undeclared')
  })

  it.for([
    { declared: true, kind: 'declared' },
    { declared: false, kind: 'undeclared' },
    { declared: null, kind: 'unknown' },
  ] as const)('maps declared=$declared to $kind', ({ declared, kind }) => {
    expect(
      slotDivergenceKind(
        plain(),
        { name: 'basic_pipe' },
        { declared, docInputs: ['mask'] },
      ),
    ).toBe(kind)
  })
})
