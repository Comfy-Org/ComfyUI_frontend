import { describe, expect, it } from 'vitest'

import type { ComfyNodeDef } from '@comfyorg/object-info-parser'
import {
  NodeSearchService,
  placeSupersededBelowReplacements
} from '@/services/nodeSearchService'
import { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'

const EXAMPLE_NODE_DEFS: ComfyNodeDefImpl[] = (
  [
    {
      input: {
        required: {
          ckpt_name: [['model1.safetensors', 'model2.ckpt'], {}]
        }
      },
      output: ['MODEL', 'CLIP', 'VAE'],
      output_is_list: [false, false, false],
      output_name: ['MODEL', 'CLIP', 'VAE'],
      name: 'CheckpointLoaderSimple',
      display_name: 'Load Checkpoint',
      description: '',
      python_module: 'nodes',
      category: 'loaders',
      output_node: false
    },
    {
      input: {
        required: {
          samples: ['LATENT'],
          batch_index: [
            'INT',
            {
              default: 0,
              min: 0,
              max: 63
            }
          ],
          length: [
            'INT',
            {
              default: 1,
              min: 1,
              max: 64
            }
          ]
        }
      },
      output: ['LATENT'],
      output_is_list: [false],
      output_name: ['LATENT'],
      name: 'LatentFromBatch',
      display_name: 'Latent From Batch',
      description: '',
      python_module: 'nodes',
      category: 'latent/batch',
      output_node: false
    }
  ] as ComfyNodeDef[]
).map((nodeDef: ComfyNodeDef) => {
  const def = new ComfyNodeDefImpl(nodeDef)
  def['postProcessSearchScores'] = (s) => s
  return def
})

const NODE_DEFS_WITH_SEARCH_ALIASES: ComfyNodeDefImpl[] = (
  [
    {
      input: { required: {} },
      output: ['MODEL'],
      output_is_list: [false],
      output_name: ['MODEL'],
      name: 'CheckpointLoaderSimple',
      display_name: 'Load Checkpoint',
      description: '',
      python_module: 'nodes',
      category: 'loaders',
      output_node: false,
      search_aliases: ['ckpt', 'model loader', 'checkpoint']
    },
    {
      input: { required: {} },
      output: ['IMAGE'],
      output_is_list: [false],
      output_name: ['IMAGE'],
      name: 'LoadImage',
      display_name: 'Load Image',
      description: '',
      python_module: 'nodes',
      category: 'loaders',
      output_node: false,
      search_aliases: ['img', 'picture']
    },
    {
      input: { required: {} },
      output: ['LATENT'],
      output_is_list: [false],
      output_name: ['LATENT'],
      name: 'VAEEncode',
      display_name: 'VAE Encode',
      description: '',
      python_module: 'nodes',
      category: 'latent',
      output_node: false
      // No search_aliases
    }
  ] as ComfyNodeDef[]
).map((nodeDef: ComfyNodeDef) => {
  const def = new ComfyNodeDefImpl(nodeDef)
  def['postProcessSearchScores'] = (s) => s
  return def
})

describe('nodeSearchService', () => {
  it('searches with input filter', () => {
    const service = new NodeSearchService(EXAMPLE_NODE_DEFS)
    const inputFilter = service.inputTypeFilter
    expect(
      service.searchNode('L', [{ filterDef: inputFilter, value: 'LATENT' }])
    ).toHaveLength(1)
    // Wildcard should match all.
    expect(
      service.searchNode('L', [{ filterDef: inputFilter, value: '*' }])
    ).toHaveLength(2)
    expect(service.searchNode('L')).toHaveLength(2)
  })

  describe('search_aliases', () => {
    it('finds nodes by search_aliases', () => {
      const service = new NodeSearchService(NODE_DEFS_WITH_SEARCH_ALIASES)
      // Search by alias
      const ckptResults = service.searchNode('ckpt')
      expect(ckptResults).toHaveLength(1)
      expect(ckptResults[0].name).toBe('CheckpointLoaderSimple')
    })

    it('finds nodes by partial alias match', () => {
      const service = new NodeSearchService(NODE_DEFS_WITH_SEARCH_ALIASES)
      // Search by partial alias "model" should match "model loader" alias
      const modelResults = service.searchNode('model')
      expect(modelResults.length).toBeGreaterThanOrEqual(1)
      expect(
        modelResults.some((r) => r.name === 'CheckpointLoaderSimple')
      ).toBe(true)
    })

    it('finds nodes by display_name when no alias matches', () => {
      const service = new NodeSearchService(NODE_DEFS_WITH_SEARCH_ALIASES)
      // "VAE" should match by display_name since there are no aliases
      const vaeResults = service.searchNode('VAE')
      expect(vaeResults).toHaveLength(1)
      expect(vaeResults[0].name).toBe('VAEEncode')
    })

    it('finds nodes by both alias and display_name', () => {
      const service = new NodeSearchService(NODE_DEFS_WITH_SEARCH_ALIASES)
      // "img" should match LoadImage by alias
      const imgResults = service.searchNode('img')
      expect(imgResults).toHaveLength(1)
      expect(imgResults[0].name).toBe('LoadImage')

      // "Load" should match both checkpoint and image loaders by display_name
      const loadResults = service.searchNode('Load')
      expect(loadResults.length).toBeGreaterThanOrEqual(2)
    })

    it('handles nodes without search_aliases', () => {
      const service = new NodeSearchService(NODE_DEFS_WITH_SEARCH_ALIASES)
      // Ensure nodes without aliases are still searchable by name/display_name
      const encodeResults = service.searchNode('Encode')
      expect(encodeResults).toHaveLength(1)
      expect(encodeResults[0].name).toBe('VAEEncode')
    })
  })
})

const DYNAMIC_COMBO_NODE_DEFS: ComfyNodeDefImpl[] = (
  [
    {
      name: 'NodeWithDynamicCombo',
      display_name: 'Node With Dynamic Combo',
      category: 'api node/image',
      python_module: 'comfy_api_nodes.nodes_dynamic',
      description: '',
      api_node: true,
      input: {
        required: {
          combo: [
            'COMFY_DYNAMICCOMBO_V3',
            {
              options: [
                {
                  key: 'option1',
                  inputs: { required: { suboption: [['1x'], {}] } }
                },
                {
                  key: 'option3',
                  inputs: { required: { image: ['IMAGE', {}] } }
                },
                {
                  key: 'option4',
                  inputs: {
                    required: {
                      subcombo: [
                        'COMFY_DYNAMICCOMBO_V3',
                        {
                          options: [
                            {
                              key: 'opt2',
                              inputs: { optional: { mask1: ['MASK', {}] } }
                            }
                          ]
                        }
                      ]
                    }
                  }
                }
              ]
            }
          ]
        }
      },
      output: ['IMAGE'],
      output_is_list: [false],
      output_name: ['IMAGE'],
      output_node: false
    }
  ] as ComfyNodeDef[]
).map((nodeDef: ComfyNodeDef) => {
  const def = new ComfyNodeDefImpl(nodeDef)
  def['postProcessSearchScores'] = (s) => s
  return def
})

describe('input filtering for nested dynamic inputs', () => {
  const search = (value: string) => {
    const service = new NodeSearchService(DYNAMIC_COMBO_NODE_DEFS)
    return service.searchNode('Dynamic', [
      { filterDef: service.inputTypeFilter, value }
    ])
  }

  it('surfaces a node whose IMAGE input is nested in a DynamicCombo option', () => {
    expect(search('IMAGE')).toHaveLength(1)
  })

  it('surfaces a node whose MASK input is three levels deep', () => {
    expect(search('MASK')).toHaveLength(1)
  })

  it('does not match a type absent from every option', () => {
    expect(search('LATENT')).toHaveLength(0)
  })

  it('never offers a dynamic control wrapper as a filter value', () => {
    const [def] = DYNAMIC_COMBO_NODE_DEFS
    expect(def.inputTypes.length).toBeGreaterThan(0)
    expect(def.inputTypes.filter((t) => /^COMFY_.*_V3$/.test(t))).toEqual([])
    expect(def.outputTypes.filter((t) => /^COMFY_.*_V3$/.test(t))).toEqual([])
  })
})

describe('placeSupersededBelowReplacements', () => {
  const node = (name: string, superseded_by?: string) => ({
    name,
    superseded_by
  })
  const names = (nodes: { name: string }[]) => nodes.map((n) => n.name)

  it('moves a superseded node directly below its replacement', () => {
    expect(
      names(
        placeSupersededBelowReplacements([
          node('Legacy', 'Current'),
          node('Other'),
          node('Current'),
          node('Last')
        ])
      )
    ).toEqual(['Other', 'Current', 'Legacy', 'Last'])
  })

  it('pulls a superseded node up to sit directly below its replacement', () => {
    expect(
      names(
        placeSupersededBelowReplacements([
          node('Current'),
          node('Other'),
          node('Legacy', 'Current')
        ])
      )
    ).toEqual(['Current', 'Legacy', 'Other'])
  })

  it('keeps order when the replacement is not among the results', () => {
    expect(
      names(
        placeSupersededBelowReplacements([
          node('Legacy', 'Current'),
          node('Other')
        ])
      )
    ).toEqual(['Legacy', 'Other'])
  })

  it('follows replacement chains', () => {
    expect(
      names(
        placeSupersededBelowReplacements([
          node('V1', 'V2'),
          node('V2', 'V3'),
          node('V3')
        ])
      )
    ).toEqual(['V3', 'V2', 'V1'])
  })

  it('leaves nodes in place when replacements form a cycle', () => {
    expect(
      names(
        placeSupersededBelowReplacements([
          node('A', 'B'),
          node('B', 'A'),
          node('X', 'A'),
          node('C'),
          node('Self', 'Self')
        ])
      )
    ).toEqual(['A', 'B', 'X', 'C', 'Self'])
  })

  it('ranks the superseded GPT Image node below GPT Image 2.6 in search', () => {
    const defs = [
      {
        name: 'OpenAIGPTImageNodeV2',
        display_name: 'OpenAI GPT Image',
        superseded_by: 'OpenAIGPTImageNodeV3',
        sunset_date: '2027-02-10'
      },
      { name: 'OpenAIGPTImageNodeV3', display_name: 'OpenAI GPT Image 2.6' }
    ].map((overrides) => {
      const def = new ComfyNodeDefImpl({
        description: '',
        python_module: 'comfy_api_nodes.nodes_openai',
        category: 'partner/image/OpenAI',
        output_node: false,
        ...overrides
      })
      def['postProcessSearchScores'] = (s) => s
      return def
    })
    const service = new NodeSearchService(defs)

    for (const query of ['openai gpt image', 'gpt image', 'OpenAI GPT']) {
      expect(names(service.searchNode(query))).toEqual([
        'OpenAIGPTImageNodeV3',
        'OpenAIGPTImageNodeV2'
      ])
    }
  })

  it('places a superseded exact match below its wildcard-matching replacement', () => {
    const overridesList: Partial<ComfyNodeDef>[] = [
      {
        name: 'LegacyNode',
        display_name: 'Legacy Node',
        input: { required: { image: ['IMAGE'] } },
        superseded_by: 'CurrentNode'
      },
      {
        name: 'CurrentNode',
        display_name: 'Legacy Node Current',
        input: { required: { anything: ['*'] } }
      }
    ]
    const defs = overridesList.map((overrides) => {
      const def = new ComfyNodeDefImpl({
        name: '',
        display_name: '',
        description: '',
        python_module: 'nodes',
        category: 'test',
        output_node: false,
        ...overrides
      })
      def['postProcessSearchScores'] = (s) => s
      return def
    })
    const service = new NodeSearchService(defs)
    const imageFilter = { filterDef: service.inputTypeFilter, value: 'IMAGE' }

    expect(names(service.searchNode('legacy node', [imageFilter]))).toEqual([
      'CurrentNode',
      'LegacyNode'
    ])
  })

  it('does not push a superseded node past the limit when its replacement is cut', () => {
    const defs = [
      {
        name: 'LegacyNode',
        display_name: 'Legacy Node',
        superseded_by: 'CurrentNode'
      },
      { name: 'LegacyNodeHelper', display_name: 'Legacy Node Helper' },
      { name: 'CurrentNode', display_name: 'Legacy Node Current Version' }
    ].map((overrides) => {
      const def = new ComfyNodeDefImpl({
        description: '',
        python_module: 'nodes',
        category: 'test',
        output_node: false,
        ...overrides
      })
      def['postProcessSearchScores'] = (s) => s
      return def
    })
    const service = new NodeSearchService(defs)

    expect(names(service.searchNode('legacy node', [], { limit: 2 }))).toEqual([
      'LegacyNode',
      'LegacyNodeHelper'
    ])
    expect(names(service.searchNode('legacy node'))).toEqual([
      'LegacyNodeHelper',
      'CurrentNode',
      'LegacyNode'
    ])
  })

  it('does not demote a superseded node when filters remove its replacement', () => {
    const defs = [
      {
        name: 'LegacyNode',
        display_name: 'Legacy Node',
        category: 'keep',
        superseded_by: 'CurrentNode'
      },
      {
        name: 'LegacyNodeHelper',
        display_name: 'Legacy Node Helper',
        category: 'keep'
      },
      {
        name: 'CurrentNode',
        display_name: 'Legacy Node Current',
        category: 'drop'
      }
    ].map((overrides) => {
      const def = new ComfyNodeDefImpl({
        description: '',
        python_module: 'nodes',
        output_node: false,
        ...overrides
      })
      def['postProcessSearchScores'] = (s) => s
      return def
    })
    const service = new NodeSearchService(defs)
    const categoryFilter = {
      filterDef: service.nodeCategoryFilter,
      value: 'keep'
    }

    expect(
      names(
        service.searchNode('legacy node', [categoryFilter], undefined, {
          matchWildcards: false
        })
      )
    ).toEqual(['LegacyNode', 'LegacyNodeHelper'])
  })

  it('does not demote a superseded node when the include predicate removes its replacement', () => {
    const defs = [
      {
        name: 'LegacyNode',
        display_name: 'Legacy Node',
        category: 'keep',
        superseded_by: 'CurrentNode'
      },
      {
        name: 'LegacyNodeHelper',
        display_name: 'Legacy Node Helper',
        category: 'keep'
      },
      {
        name: 'CurrentNode',
        display_name: 'Legacy Node Current',
        category: 'drop'
      }
    ].map((overrides) => {
      const def = new ComfyNodeDefImpl({
        description: '',
        python_module: 'nodes',
        output_node: false,
        ...overrides
      })
      def['postProcessSearchScores'] = (s) => s
      return def
    })
    const service = new NodeSearchService(defs)

    expect(
      names(
        service.searchNode('legacy node', [], undefined, {
          include: (node) => node.category === 'keep'
        })
      )
    ).toEqual(['LegacyNode', 'LegacyNodeHelper'])
  })
})
