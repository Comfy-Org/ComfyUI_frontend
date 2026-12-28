import fs from 'fs'

import type { ISerialisedNode } from '@comfyorg/graph-model/serialisation'
import {
  validateComfyWorkflow,
  zClipboardItems,
  zComfyNode,
} from '@comfyorg/graph-model/workflowSchema'
import { describe, expect, it } from 'vitest'

import { createTestSubgraphData } from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { defaultGraph } from '@/scripts/defaultGraph'

const WORKFLOW_DIR = 'src/platform/workflow/validation/schemas/__fixtures__'

describe('parseComfyWorkflow', () => {
  it.for([
    { mode: ' 004 ', expected: { success: true, data: { mode: 4 } } },
    { mode: 5, expected: { success: true, data: { mode: 5 } } },
    { mode: '2e0', expected: { success: false } },
    { mode: '5', expected: { success: false } },
  ])(
    'preserves numeric modes and recovers known digit modes: "$mode" (case %#)',
    ({ mode, expected }) => {
      expect(
        zComfyNode.safeParse({ ...defaultGraph.nodes[0], mode }),
      ).toMatchObject(expected)
    },
  )

  it('normalizes saved subgraph instance digit modes in workflows', async () => {
    const workflow = {
      ...defaultGraph,
      subgraphs: [
        {
          id: 100,
          type: '00000000-0000-4000-8000-000000000001',
          pos: [0, 0],
          size: [100, 100],
          flags: {},
          order: 0,
          mode: ' 004 ',
        },
      ],
    }

    await expect(validateComfyWorkflow(workflow)).resolves.toMatchObject({
      subgraphs: [{ id: 100, mode: 4 }],
    })
  })

  it('parses valid workflow', async () => {
    for await (const file of fs.readdirSync(WORKFLOW_DIR)) {
      if (file.endsWith('.json')) {
        const data = fs.readFileSync(`${WORKFLOW_DIR}/${file}`, 'utf-8')
        await expect(
          validateComfyWorkflow(JSON.parse(data)),
        ).resolves.not.toBeNull()
      }
    }
  })

  it('workflow.nodes', async () => {
    const workflow = JSON.parse(JSON.stringify(defaultGraph))
    workflow.nodes = undefined
    await expect(validateComfyWorkflow(workflow)).resolves.toBeNull()

    workflow.nodes = null
    await expect(validateComfyWorkflow(workflow)).resolves.toBeNull()

    workflow.nodes = []
    await expect(validateComfyWorkflow(workflow)).resolves.not.toBeNull()
  })

  it('workflow.version', async () => {
    const workflow = JSON.parse(JSON.stringify(defaultGraph))
    workflow.version = undefined
    await expect(validateComfyWorkflow(workflow)).resolves.toBeNull()

    workflow.version = '1.0.1' // Invalid format (string)
    await expect(validateComfyWorkflow(workflow)).resolves.toBeNull()

    // 2018-2024 schema: 0.4
    workflow.version = 0.4
    await expect(validateComfyWorkflow(workflow)).resolves.not.toBeNull()
  })

  it('workflow.extra', async () => {
    const workflow = JSON.parse(JSON.stringify(defaultGraph))
    workflow.extra = undefined
    await expect(validateComfyWorkflow(workflow)).resolves.not.toBeNull()

    workflow.extra = null
    await expect(validateComfyWorkflow(workflow)).resolves.not.toBeNull()

    workflow.extra = {}
    await expect(validateComfyWorkflow(workflow)).resolves.not.toBeNull()

    workflow.extra = { foo: 'bar' } // Should accept extra fields.
    await expect(validateComfyWorkflow(workflow)).resolves.not.toBeNull()
  })

  describe('linearData.inputs schema', () => {
    it('validates 2-tuple format (legacy)', async () => {
      const workflow = JSON.parse(JSON.stringify(defaultGraph))
      workflow.extra = {
        linearData: { inputs: [[1, 'prompt']], outputs: [1] },
      }
      const result = await validateComfyWorkflow(workflow)
      expect(result).not.toBeNull()
      expect(result!.extra!.linearData!.inputs).toEqual([[1, 'prompt']])
    })

    it('validates 3-tuple format with config', async () => {
      const workflow = JSON.parse(JSON.stringify(defaultGraph))
      workflow.extra = {
        linearData: { inputs: [[1, 'prompt', { height: 200 }]], outputs: [] },
      }
      const result = await validateComfyWorkflow(workflow)
      expect(result).not.toBeNull()
      expect(result!.extra!.linearData!.inputs![0]).toEqual([
        1,
        'prompt',
        { height: 200 },
      ])
    })

    it('validates 3-tuple format with empty config', async () => {
      const workflow = JSON.parse(JSON.stringify(defaultGraph))
      workflow.extra = {
        linearData: { inputs: [[1, 'prompt', {}]], outputs: [] },
      }
      const result = await validateComfyWorkflow(workflow)
      expect(result).not.toBeNull()
    })

    it('validates mixed 2-tuple and 3-tuple entries', async () => {
      const workflow = JSON.parse(JSON.stringify(defaultGraph))
      workflow.extra = {
        linearData: {
          inputs: [
            [1, 'prompt'],
            [2, 'seed', { height: 100 }],
          ],
          outputs: [],
        },
      }
      const result = await validateComfyWorkflow(workflow)
      expect(result).not.toBeNull()
      expect(result!.extra!.linearData!.inputs).toEqual([
        [1, 'prompt'],
        [2, 'seed', { height: 100 }],
      ])
    })

    it('rejects invalid config shape', async () => {
      const workflow = JSON.parse(JSON.stringify(defaultGraph))
      workflow.extra = {
        linearData: { inputs: [[1, 'prompt', 'invalid']], outputs: [] },
      }
      const result = await validateComfyWorkflow(workflow)
      expect(result).toBeNull()
    })

    it('accepts mixed int/string node ids and preserves linearMode', async () => {
      const workflow = JSON.parse(JSON.stringify(defaultGraph))
      workflow.extra = {
        linearMode: true,
        linearData: {
          inputs: [
            [3, 'file'],
            [5, 'upscaler_model'],
            [5, 'upscaler_resolution'],
            ['5', 'upscaler_creativity'],
          ],
          outputs: [4],
        },
      }
      const result = await validateComfyWorkflow(workflow)
      expect(result).not.toBeNull()
      expect(result!.extra!.linearMode).toBe(true)
      expect(result!.extra!.linearData!.inputs).toEqual([
        [3, 'file'],
        [5, 'upscaler_model'],
        [5, 'upscaler_resolution'],
        ['5', 'upscaler_creativity'],
      ])
    })
  })

  it('workflow.nodes.pos', async () => {
    const workflow = JSON.parse(JSON.stringify(defaultGraph))
    workflow.nodes[0].pos = [1, 2, 3]
    await expect(validateComfyWorkflow(workflow)).resolves.toBeNull()

    workflow.nodes[0].pos = [1, 2]
    await expect(validateComfyWorkflow(workflow)).resolves.not.toBeNull()

    // Should automatically transform the legacy format object to array.
    workflow.nodes[0].pos = { '0': 3, '1': 4 }
    let validatedWorkflow = await validateComfyWorkflow(workflow)
    expect(validatedWorkflow).not.toBeNull()
    expect(validatedWorkflow!.nodes[0].pos).toEqual([3, 4])

    workflow.nodes[0].pos = { 0: 3, 1: 4 }
    validatedWorkflow = await validateComfyWorkflow(workflow)
    expect(validatedWorkflow).not.toBeNull()
    expect(validatedWorkflow!.nodes[0].pos).toEqual([3, 4])

    // Should accept the legacy bugged format object.
    // https://github.com/Comfy-Org/ComfyUI_frontend/issues/710
    workflow.nodes[0].pos = {
      '0': 600,
      '1': 340,
      '2': 0,
      '3': 0,
      '4': 0,
      '5': 0,
      '6': 0,
      '7': 0,
      '8': 0,
      '9': 0,
    }
    validatedWorkflow = await validateComfyWorkflow(workflow)
    expect(validatedWorkflow).not.toBeNull()
    expect(validatedWorkflow!.nodes[0].pos).toEqual([600, 340])
  })

  it('workflow.nodes.widget_values', async () => {
    const workflow = JSON.parse(JSON.stringify(defaultGraph))
    workflow.nodes[0].widgets_values = ['foo', 'bar']
    await expect(validateComfyWorkflow(workflow)).resolves.not.toBeNull()

    workflow.nodes[0].widgets_values = 'foo'
    await expect(validateComfyWorkflow(workflow)).resolves.toBeNull()

    workflow.nodes[0].widgets_values = undefined
    await expect(validateComfyWorkflow(workflow)).resolves.not.toBeNull()

    // The object format of widgets_values is used by VHS nodes to perform
    // dynamic widgets display.
    workflow.nodes[0].widgets_values = { foo: 'bar' }
    const validatedWorkflow = await validateComfyWorkflow(workflow)
    expect(validatedWorkflow).not.toBeNull()
    expect(validatedWorkflow!.nodes[0].widgets_values).toEqual({ foo: 'bar' })
  })

  it('workflow.nodes.widgets_values preserves null entries', async () => {
    // LGraphNode.serialize writes `val ?? null`, so null reaches the schema on
    // ordinary saves. Validation must let it through unchanged, in both the
    // array and the object form.
    const workflow = JSON.parse(JSON.stringify(defaultGraph))

    workflow.nodes[0].widgets_values = ['foo', null]
    const arrayForm = await validateComfyWorkflow(workflow)
    expect(arrayForm).not.toBeNull()
    expect(arrayForm!.nodes[0].widgets_values).toEqual(['foo', null])

    workflow.nodes[0].widgets_values = { foo: null }
    const objectForm = await validateComfyWorkflow(workflow)
    expect(objectForm).not.toBeNull()
    expect(objectForm!.nodes[0].widgets_values).toEqual({ foo: null })
  })

  it('workflow.links', async () => {
    const workflow = JSON.parse(JSON.stringify(defaultGraph))

    workflow.links = [
      [
        1, // Link id
        '100:1', // Node id of source node
        '12', // Output slot# of source node
        '100:2', // Node id of destination node
        15, // Input slot# of destination node
        'INT', // Data type
      ],
    ]
    await expect(validateComfyWorkflow(workflow)).resolves.not.toBeNull()
  })

  it('validates 0.4 link presentation without a reroute', async () => {
    const workflow = JSON.parse(JSON.stringify(defaultGraph))
    workflow.extra = {
      ...workflow.extra,
      linkPresentation: {
        '1': { hidden: true, label: 'Preview' },
      },
    }

    const validated = await validateComfyWorkflow(workflow)

    expect(validated?.extra?.linkPresentation).toEqual({
      '1': { hidden: true, label: 'Preview' },
    })
  })

  it.for(['01', '1e0', '1.5', 'NaN', '9007199254740992'])(
    'rejects noncanonical link presentation key %s',
    async (linkId) => {
      const workflow = {
        ...structuredClone(defaultGraph),
        extra: { linkPresentation: { [linkId]: { hidden: true } } },
      }

      await expect(validateComfyWorkflow(workflow)).resolves.toBeNull()
    },
  )

  it.for(['0', '9007199254740991', '-3'])(
    'accepts canonical link presentation key %s',
    async (linkId) => {
      const workflow = {
        ...structuredClone(defaultGraph),
        extra: { linkPresentation: { [linkId]: { hidden: true } } },
      }

      await expect(validateComfyWorkflow(workflow)).resolves.not.toBeNull()
    },
  )

  it.for([
    { slot: '7', valid: true },
    { slot: ' 3', valid: true },
    { slot: '\v3', valid: true },
    { slot: '\u00a03', valid: true },
    { slot: '\ufeff3', valid: true },
    { slot: '0x', valid: false },
    { slot: '\u20283', valid: false },
    { slot: '+2', valid: true },
    { slot: '0x1F', valid: true },
    { slot: '12abc', valid: true },
    { slot: 'abc', valid: false },
    { slot: '', valid: false },
    { slot: '-', valid: false },
  ])('text slot_index $slot is valid: $valid', async ({ slot, valid }) => {
    const workflow = JSON.parse(JSON.stringify(defaultGraph))
    workflow.nodes[0].outputs = [
      { name: 'OUT', type: 'INT', links: [], slot_index: slot },
    ]

    const validated = await validateComfyWorkflow(workflow, () => {})

    expect(validated !== null).toBe(valid)
  })

  function schema1WorkflowWithLink(fields: Record<string, unknown>) {
    return {
      version: 1,
      state: {
        lastGroupId: 0,
        lastNodeId: 2,
        lastLinkId: 1,
        lastRerouteId: 0,
      },
      nodes: [],
      groups: [],
      links: [
        {
          id: 1,
          origin_id: 1,
          origin_slot: 0,
          target_id: 2,
          target_slot: 0,
          type: 'MODEL',
          ...fields,
        },
      ],
    }
  }

  it('validates visibility fields on schema 1 link objects', async () => {
    const workflow = schema1WorkflowWithLink({ hidden: true, label: 'Preview' })

    const validated = await validateComfyWorkflow(workflow)

    expect(validated?.links?.[0]).toMatchObject({
      hidden: true,
      label: 'Preview',
    })
  })

  it('rejects non-boolean hidden in the 0.4 presentation sidecar', async () => {
    const workflow = JSON.parse(JSON.stringify(defaultGraph))
    workflow.extra = {
      ...workflow.extra,
      linkPresentation: { '1': { hidden: 'yes' } },
    }

    await expect(validateComfyWorkflow(workflow)).resolves.toBeNull()
  })

  it('rejects a non-string label on schema 1 link objects', async () => {
    const workflow = schema1WorkflowWithLink({ label: 42 })

    await expect(validateComfyWorkflow(workflow)).resolves.toBeNull()
  })

  describe('workflow.nodes.properties.aux_id', () => {
    const validAuxIds = [
      'valid/valid',
      'valid-username-with-dash/valid_github-repo-name-with-underscore',
    ]
    it.for(validAuxIds)('valid aux_id: %s', async (aux_id) => {
      const workflow = JSON.parse(JSON.stringify(defaultGraph))
      workflow.nodes[0].properties.aux_id = aux_id
      await expect(validateComfyWorkflow(workflow)).resolves.not.toBeNull()
    })
    const invalidAuxIds = [
      'invalid spaces in username/repo',
      'invalid-chars-name-$/repo',
      'github-name/invalid spaces in repo',
      'not-both-names-with-slash',
    ]
    it.for(invalidAuxIds)('invalid aux_id: %s', async (aux_id) => {
      const workflow = JSON.parse(JSON.stringify(defaultGraph))
      workflow.nodes[0].properties.aux_id = aux_id
      await expect(validateComfyWorkflow(workflow)).resolves.toBeNull()
    })
  })

  describe('workflow.nodes.properties.cnr_id', () => {
    const validCnrIds = ['valid', 'valid-with-dash', 'valid_with_underscores']
    it.for(validCnrIds)('valid cnr_id: %s', async (cnr_id) => {
      const workflow = JSON.parse(JSON.stringify(defaultGraph))
      workflow.nodes[0].properties.cnr_id = cnr_id
      await expect(validateComfyWorkflow(workflow)).resolves.not.toBeNull()
    })

    const invalidCnrIds = ['invalid cnr-id', 'invalid^cnr-id', 'invalid cnr id']
    it.for(invalidCnrIds)('invalid cnr_id: %s', async (cnr_id) => {
      const workflow = JSON.parse(JSON.stringify(defaultGraph))
      workflow.nodes[0].properties.cnr_id = cnr_id
      await expect(validateComfyWorkflow(workflow)).resolves.toBeNull()
    })
  })

  describe('workflow.nodes.properties.ver', () => {
    const validVersionStrings = [
      // Semver
      '0.1.0',
      '0.1.0-alpha',
      '0.1.0-alpha.1',
      '1.3.321',
      // Git hash
      '080e6d4af809a46852d1c4b7ed85f06e8a3a72be',
      // Special case
      'unknown',
      // Git describe
      'v0.3.9-7-g1419dee',
      'v0.3.9-7-g1419dee-dirty',
    ]
    it.for(validVersionStrings)('valid version: %s', async (ver) => {
      const workflow = JSON.parse(JSON.stringify(defaultGraph))
      workflow.nodes[0].properties.ver = ver
      await expect(validateComfyWorkflow(workflow)).resolves.not.toBeNull()
    })

    const invalidVersionStrings = [
      // Semver
      '0.1-alpha',
      '0. 1.0',
      '0.0.0.0',
      // Git hash
      '080e6d4af809a46852d1c4b7ed85f06e8a3a72be-invalid',
    ]
    it.for(invalidVersionStrings)('invalid version: %s', async (ver) => {
      const workflow = JSON.parse(JSON.stringify(defaultGraph))
      workflow.nodes[0].properties.ver = ver
      await expect(validateComfyWorkflow(workflow)).resolves.toBeNull()
    })
  })
})

describe('zClipboardItems', () => {
  it('accepts custom serializers that omit properties at every graph depth', () => {
    const node = {
      id: 1,
      type: 'Extension/Custom',
      pos: [30, 50],
      size: [140, 80],
      flags: {},
      order: 0,
      mode: 0,
    } satisfies ISerialisedNode
    const nested = createTestSubgraphData({ nodes: [node] })
    const subgraph = createTestSubgraphData({
      nodes: [node, { ...node, id: 99, properties: { retained: 7 } }],
      definitions: { subgraphs: [nested] },
    })

    const items = zClipboardItems.parse({
      nodes: [node],
      subgraphs: [subgraph],
    })

    expect(items.nodes?.[0].properties).toEqual({})
    expect(items.subgraphs?.[0].nodes?.map((node) => node.properties)).toEqual([
      {},
      { retained: 7 },
    ])
    expect(
      items.subgraphs?.[0].definitions?.subgraphs?.[0].nodes?.[0].properties,
    ).toEqual({})
    expect(node).not.toHaveProperty('properties')
  })

  it('normalizes array-like widget values and preserves array slot types', () => {
    const node = {
      ...structuredClone(defaultGraph.nodes[0]),
      inputs: [{ name: 'input', type: ['IMAGE', 'MASK'] }],
      widgets_values: { 0: 'first', 1: 2, length: 2 },
    }

    const result = zClipboardItems.safeParse({ nodes: [node] })

    expect(result.success).toBe(true)
    if (!result.success) throw result.error
    expect(result.data.nodes?.[0].inputs?.[0].type).toEqual(['IMAGE', 'MASK'])
    expect(result.data.nodes?.[0].widgets_values).toEqual(['first', 2])
  })

  it('preserves indices when normalizing sparse widget values', () => {
    const node = {
      ...structuredClone(defaultGraph.nodes[0]),
      widgets_values: { 0: 'first', 2: 'third', length: 3 },
    }

    const result = zClipboardItems.safeParse({ nodes: [node] })

    expect(result.success).toBe(true)
    if (!result.success) throw result.error
    const values = result.data.nodes?.[0].widgets_values
    expect(values).toHaveLength(3)
    expect(values?.[0]).toBe('first')
    expect(1 in (values ?? [])).toBe(false)
    expect(values?.[2]).toBe('third')
  })

  test.for([
    { length: 10_000, accepted: true },
    { length: 10_001, accepted: false },
  ])(
    'accepts sparse widget lengths through the exact limit: $length',
    ({ length, accepted }) => {
      const node = {
        ...structuredClone(defaultGraph.nodes[0]),
        widgets_values: { 0: 'first', length },
      }

      expect(zClipboardItems.safeParse({ nodes: [node] }).success).toBe(
        accepted,
      )
    },
  )

  it('keeps named-record widget values for custom nodes that read them back', () => {
    const node = {
      ...structuredClone(defaultGraph.nodes[0]),
      widgets_values: { seed: 42, steps: 20 },
    }

    const result = zClipboardItems.safeParse({ nodes: [node] })

    expect(result.success).toBe(true)
    if (!result.success) throw result.error
    expect(result.data.nodes?.[0].widgets_values).toEqual({
      seed: 42,
      steps: 20,
    })
    expect(result.data.nodes?.[0].widgets_values_named).toEqual({
      seed: 42,
      steps: 20,
    })
  })

  it('defaults omitted legacy group and reroute fields', () => {
    const result = zClipboardItems.safeParse({
      groups: [{ title: 'Legacy group', bounding: [0, 0, 100, 100] }],
      reroutes: [{ id: 4, pos: [10, 20] }],
    })

    expect(result.success).toBe(true)
    if (!result.success) throw result.error
    expect(result.data.groups?.[0].id).toBe(-1)
    expect(result.data.reroutes?.[0].linkIds).toEqual([])
  })
})
