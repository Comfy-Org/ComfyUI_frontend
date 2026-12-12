import { describe, expect, it, vi } from 'vitest'

import type { ComfyNodeDef } from '@comfyorg/object-info-parser'
import { NodeSearchService } from '@/services/nodeSearchService'
import { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { useNodeFrequencyStore } from '@/stores/nodeFrequencyStore'
import { useNodeSearchCurationStore } from '@/stores/nodeSearchCurationStore'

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

describe('node search curation', () => {
  const createDefs = () =>
    [
      ['OpenAIGPTImageNodeV2', 'OpenAI GPT Image'],
      ['OpenAIGPTImageNodeV3', 'OpenAI GPT Image 2.6'],
      ['CheckpointLoaderSimple', 'Load Checkpoint']
    ].map(
      ([name, display_name]) =>
        new ComfyNodeDefImpl({
          name,
          display_name,
          description: '',
          python_module: 'nodes',
          category: 'test',
          output_node: false
        })
    )
  const names = (nodes: ComfyNodeDefImpl[]) => nodes.map((n) => n.name)

  it('ranks the exact match first without curation', () => {
    useNodeSearchCurationStore().setCuration({})
    const service = new NodeSearchService(createDefs())

    expect(names(service.searchNode('openai gpt image'))).toEqual([
      'OpenAIGPTImageNodeV2',
      'OpenAIGPTImageNodeV3'
    ])
  })

  it('demotes a node below a worse text match with a tier shift', () => {
    useNodeSearchCurationStore().setCuration({
      nodes: { OpenAIGPTImageNodeV2: { tierShift: 2 } }
    })
    const service = new NodeSearchService(createDefs())

    for (const query of ['openai gpt image', 'gpt image', 'OpenAI GPT']) {
      expect(names(service.searchNode(query))).toEqual([
        'OpenAIGPTImageNodeV3',
        'OpenAIGPTImageNodeV2'
      ])
    }
  })

  it('keeps frequency order for filter-only searches without a query', () => {
    useNodeSearchCurationStore().setCuration({
      nodes: { OpenAIGPTImageNodeV2: { tierShift: 2 } }
    })
    vi.spyOn(
      useNodeFrequencyStore(),
      'getNodeFrequencyByName'
    ).mockImplementation((name) => (name === 'OpenAIGPTImageNodeV2' ? 10 : 0))
    const service = new NodeSearchService(createDefs())

    expect(names(service.searchNode('')).at(0)).toBe('OpenAIGPTImageNodeV2')
  })

  it('boosts a node with a negative tier shift', () => {
    useNodeSearchCurationStore().setCuration({
      nodes: { OpenAIGPTImageNodeV3: { tierShift: -2 } }
    })
    const service = new NodeSearchService(createDefs())

    expect(names(service.searchNode('openai gpt image'))).toEqual([
      'OpenAIGPTImageNodeV3',
      'OpenAIGPTImageNodeV2'
    ])
  })

  it('pins nodes to the top for a curated query, even without a text match', () => {
    useNodeSearchCurationStore().setCuration({
      pins: [{ query: 'gpt image', nodes: ['CheckpointLoaderSimple'] }]
    })
    const service = new NodeSearchService(createDefs())

    expect(names(service.searchNode('GPT Image'))).toEqual([
      'CheckpointLoaderSimple',
      'OpenAIGPTImageNodeV2',
      'OpenAIGPTImageNodeV3'
    ])
    expect(names(service.searchNode('gpt'))).not.toContain(
      'CheckpointLoaderSimple'
    )
  })

  it('keeps a wildcard-matching pin ahead of strict matches under a limit', () => {
    useNodeSearchCurationStore().setCuration({
      pins: [{ query: 'gpt image', nodes: ['AnyOutputNode'] }]
    })
    const overridesList: Partial<ComfyNodeDef>[] = [
      { name: 'ImageNode', display_name: 'GPT Image', output: ['IMAGE'] },
      { name: 'AnyOutputNode', display_name: 'Any Output', output: ['*'] }
    ]
    const service = new NodeSearchService(
      overridesList.map(
        (overrides) =>
          new ComfyNodeDefImpl({
            name: '',
            display_name: '',
            description: '',
            python_module: 'nodes',
            category: 'test',
            output_node: false,
            ...overrides
          })
      )
    )
    const imageOutput = { filterDef: service.outputTypeFilter, value: 'IMAGE' }

    expect(
      names(service.searchNode('gpt image', [imageOutput], { limit: 1 }))
    ).toEqual(['AnyOutputNode'])
  })

  it('ignores pinned nodes that are not available', () => {
    useNodeSearchCurationStore().setCuration({
      pins: [{ query: 'gpt image', nodes: ['NotInstalled'] }]
    })
    const service = new NodeSearchService(createDefs())

    expect(names(service.searchNode('gpt image'))).toEqual([
      'OpenAIGPTImageNodeV2',
      'OpenAIGPTImageNodeV3'
    ])
  })
})
