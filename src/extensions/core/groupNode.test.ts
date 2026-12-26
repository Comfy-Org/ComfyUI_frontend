import { zComfyWorkflow } from '@comfyorg/graph-model/workflowSchema'
import { zComfyNodeDef } from '@comfyorg/object-info-parser'
import type { InputSpec } from '@comfyorg/object-info-parser'
import { assert, describe, expect, it } from 'vitest'

import { migrateLegacyGroups } from '@/core/graph/migrateLegacyGroups'
import { useNodeDefStore } from '@/stores/nodeDefStore'

import { GroupNodeConfig } from './groupNode'
import type { GroupNodeLink } from './groupNode'

describe('legacy group schema mapping', () => {
  it.for([
    {
      type: 'COMFY_DYNAMICCOMBO_V3',
      inputName: 'choice',
      values: ['first'],
      expectedValues: { choice: 'first' },
      expectedOptions: { options: [{ key: 'first', inputs: {} }] },
    },
    {
      type: 'INT',
      inputName: 'seed',
      values: [987, 'fixed'],
      expectedValues: { seed: 987, control_after_generate: 'fixed' },
      expectedOptions: {
        options: [{ key: 'first', inputs: {} }],
        control_after_generate: 'control_after_generate',
      },
    },
  ])(
    'migrates $type store definitions without changing custom input options',
    ({ type, inputName, values, expectedValues, expectedOptions }) => {
      const store = useNodeDefStore()
      store.addNodeDef(
        zComfyNodeDef.parse({
          name: 'CustomOptions',
          display_name: 'Custom options',
          description: '',
          category: 'test',
          python_module: 'nodes',
          output_node: false,
          input: {
            required: {
              [inputName]: [type, { options: [{ key: 'first', inputs: {} }] }],
            },
          },
          output: [],
        }),
      )
      const stored =
        store.nodeDefsByName.CustomOptions.input.required?.[inputName]
      assert.exists(stored)
      const member = {
        id: 1,
        type: 'CustomOptions',
        pos: [10, 20],
        size: [200, 150],
        flags: {},
        order: 0,
        mode: 0,
        properties: {},
        inputs: [],
        outputs: [],
        widgets_values: values,
      }
      const result = migrateLegacyGroups(
        {
          version: 0.4,
          last_node_id: 1,
          last_link_id: 0,
          nodes: [
            { ...member, type: 'workflow>Custom', widgets_values: values },
          ],
          links: [],
          extra: { groupNodes: { Custom: { nodes: [member], links: [] } } },
        },
        store.nodeDefsByName,
      )
      assert(result.kind === 'converted', JSON.stringify(result))
      const definitions = zComfyWorkflow.shape.definitions
        .unwrap()
        .parse(result.workflow.definitions)
      expect(definitions.subgraphs[0].nodes[0].widgets_values_named).toEqual(
        expectedValues,
      )
      const parsed = zComfyNodeDef.parse(store.nodeDefsByName.CustomOptions)
      const config = new GroupNodeConfig(
        'Custom',
        { nodes: [{ type: 'CustomOptions' }], links: [] },
        { CustomOptions: parsed },
      )
      expect(config.build().input.required[inputName]).toEqual([
        type,
        expectedOptions,
      ])
      expect(stored[1]).toEqual({ options: [{ key: 'first', inputs: {} }] })
    },
  )

  it('indexes internal fan-out and external visibility without treating outside links as internal', () => {
    const a: GroupNodeLink = [1, 1, 2, 0, 4, 'CLIP']
    const b: GroupNodeLink = [1, 1, 3, 0, 4, 'CLIP']
    const config = new GroupNodeConfig('group', {
      nodes: [],
      links: [a, b, [null, 1, 4, 0, 4, 'CLIP']],
      external: [[1, 1, 'CLIP']],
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
          { name: 'latent_image', type: 'LATENT', link: null },
        ],
      },
      ['model', 'latent_image'],
      { 1: [1, 0, 0, 1, 2, 'MODEL'] },
      mapping,
      {},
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
        inputs: [{ name: '', type: '*', link: null }],
      },
      ['MODEL'],
      { 0: [1, 0, 0, 0, 2, 'MODEL'] },
      mapping,
      {},
    )
    expect(mapping).toEqual({})
  })

  it.for([
    [['euler', 'ddim'], { forceInput: true }],
    ['COMBO', { options: ['euler', 'ddim'], forceInput: true }],
  ] satisfies InputSpec[])(
    'keeps a forceInput combo as a socket %j',
    (spec) => {
      const config = new GroupNodeConfig('group', { nodes: [], links: [] })
      const result = config.processWidgetInputs(
        {
          sampler_name: spec,
          steps: ['INT', {}],
        },
        { index: 0 },
        ['sampler_name', 'steps'],
        {},
      )
      expect(result.slots).toEqual(['sampler_name'])
      expect(result.converted.size).toBe(0)
    },
  )

  it('orders converted widgets numerically and resolves their original slot indices', () => {
    const config = new GroupNodeConfig('group', { nodes: [], links: [] })
    const mapping = {}
    const inputs: Record<string, InputSpec> = {
      seed: ['INT', {}],
      steps: ['INT', {}],
      cfg: ['FLOAT', {}],
    }
    config.processConvertedWidgets(
      inputs,
      { index: 0 },
      new Map([
        [10, 'cfg'],
        [2, 'steps'],
        [1, 'seed'],
      ]),
      { 2: [1, 0, 0, 2, 2, 'INT'] },
      mapping,
      {},
    )
    expect(mapping).toEqual({ seed: 0, cfg: 1 })
  })
})
