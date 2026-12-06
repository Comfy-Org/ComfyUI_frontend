import { describe, expect, it } from 'vitest'
import type { InputSpec } from '@comfyorg/object-info-parser'

import { GroupNodeConfig } from './groupNode'
import type { GroupNodeLink } from './groupNode'

describe('legacy group schema mapping', () => {
  it('indexes internal fan-out and external visibility without treating outside links as internal', () => {
    const a: GroupNodeLink = [1, 1, 2, 0, 4, 'CLIP']
    const b: GroupNodeLink = [1, 1, 3, 0, 4, 'CLIP']
    const config = new GroupNodeConfig('group', {
      nodes: [],
      links: [a, b, [null, 1, 4, 0, 4, 'CLIP']],
      external: [[1, 1, 'CLIP']]
    })
    expect(config.linksFrom).toEqual({ 1: { 1: [a, b] } })
    expect(config.linksTo).toEqual({ 2: { 0: a }, 3: { 0: b } })
    expect(config.externalFrom).toEqual({ 1: { 1: 'CLIP' } })
  })

  it('matches internal sockets using serialized names rather than filtered definition positions', () => {
    const config = new GroupNodeConfig('group', { nodes: [], links: [] })
    const mapping = {}
    config.processInputSlots(
      { model: ['MODEL', {}], latent_image: ['LATENT', {}] },
      {
        index: 0,
        inputs: [
          { name: 'seed', type: 'INT', link: null },
          { name: 'model', type: 'MODEL', link: null },
          { name: 'latent_image', type: 'LATENT', link: null }
        ]
      },
      ['model', 'latent_image'],
      { 1: [1, 0, 0, 1, 2, 'MODEL'] },
      mapping,
      {}
    )
    expect(mapping).toEqual({ latent_image: 0 })
  })

  it('matches synthesized reroute sockets by position when their names differ', () => {
    const config = new GroupNodeConfig('group', { nodes: [], links: [] })
    const mapping = {}
    config.processInputSlots(
      { MODEL: ['MODEL', {}] },
      {
        index: 0,
        type: 'Reroute',
        inputs: [{ name: '', type: '*', link: null }]
      },
      ['MODEL'],
      { 0: [1, 0, 0, 0, 2, 'MODEL'] },
      mapping,
      {}
    )
    expect(mapping).toEqual({})
  })

  it.for([
    [['euler', 'ddim'], { forceInput: true }],
    ['COMBO', { options: ['euler', 'ddim'], forceInput: true }]
  ] satisfies InputSpec[])(
    'keeps a forceInput combo as a socket %j',
    (spec) => {
      const config = new GroupNodeConfig('group', { nodes: [], links: [] })
      const result = config.processWidgetInputs(
        {
          sampler_name: spec,
          steps: ['INT', {}]
        },
        { index: 0 },
        ['sampler_name', 'steps'],
        {}
      )
      expect(result.slots).toEqual(['sampler_name'])
      expect(result.converted.size).toBe(0)
    }
  )

  it('orders converted widgets numerically and resolves their original slot indices', () => {
    const config = new GroupNodeConfig('group', { nodes: [], links: [] })
    const mapping = {}
    const inputs: Record<string, InputSpec> = {
      seed: ['INT', {}],
      steps: ['INT', {}],
      cfg: ['FLOAT', {}]
    }
    config.processConvertedWidgets(
      inputs,
      { index: 0 },
      new Map([
        [10, 'cfg'],
        [2, 'steps'],
        [1, 'seed']
      ]),
      { 2: [1, 0, 0, 2, 2, 'INT'] },
      mapping,
      {}
    )
    expect(mapping).toEqual({ seed: 0, cfg: 1 })
  })
})
