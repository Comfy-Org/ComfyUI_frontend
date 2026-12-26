import type { WorkflowJSON } from '@comfyorg/comfy-multi-player'
import { seedAsComfyWorkflow } from '@e2e/fixtures/utils/seedWorkflow'
import { describe, expect, it } from 'vitest'

// The seed loader keeps a custom node's nameless slots, as app.loadGraphData
// does, without masking unrelated seed faults.
// Source: https://github.com/Comfy-Org/ComfyUI_frontend/pull/26085#discussion_r5059431170

function seed(
  inputs: unknown[],
  links: unknown[] = [[1, 1, 0, 2, 1, 'LATENT']],
): WorkflowJSON {
  return {
    nodes: [
      {
        id: 1,
        type: 'EmptyLatentImage',
        pos: [0, 0],
        size: [315, 106],
        inputs: [],
        outputs: [{ name: 'LATENT', type: 'LATENT', links: [1] }],
        widgets_values: [512, 512, 1],
      },
      {
        id: 2,
        type: 'SyntheticGrowingInputs',
        pos: [450, 0],
        size: [240, 80],
        inputs,
        outputs: [],
        widgets_values: [],
      },
    ],
    links,
  }
}

function subgraphDefinition(inner: WorkflowJSON) {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    version: 1,
    revision: 0,
    state: { lastNodeId: 2, lastLinkId: 1, lastGroupId: 0, lastRerouteId: 0 },
    config: {},
    name: 'Inner',
    inputNode: { id: -10, bounding: [0, 0, 10, 10] },
    outputNode: { id: -20, bounding: [0, 0, 10, 10] },
    inputs: [],
    outputs: [],
    widgets: [],
    nodes: inner.nodes.map((node, order) => ({
      flags: {},
      order,
      mode: 0,
      properties: {},
      ...node,
    })),
    links: [
      {
        id: 1,
        origin_id: 1,
        origin_slot: 0,
        target_id: 2,
        target_slot: 1,
        type: 'LATENT',
      },
    ],
    groups: [],
  }
}

describe('seedAsComfyWorkflow', () => {
  it('keeps a nameless input and an empty-named one as seeded', () => {
    const inputs = [{ link: null }, { name: '', type: '*', link: 1 }]
    expect(seedAsComfyWorkflow(seed(inputs)).nodes[1].inputs).toEqual(inputs)
  })

  it('keeps nameless inputs whose type is null', () => {
    const inputs = [
      { type: null, link: null },
      { type: null, link: 1 },
    ]
    expect(seedAsComfyWorkflow(seed(inputs)).nodes[1].inputs).toEqual(inputs)
  })

  it('keeps a nameless input inside a subgraph definition', () => {
    const inner = seed([{ link: null }, { name: '', type: '*', link: 1 }])
    const workflow = {
      ...seed([]),
      definitions: { subgraphs: [subgraphDefinition(inner)] },
    } as unknown as WorkflowJSON
    const loaded = seedAsComfyWorkflow(workflow) as unknown as {
      definitions: { subgraphs: { nodes: { inputs: unknown }[] }[] }
    }
    expect(loaded.definitions.subgraphs[0].nodes[1].inputs).toEqual(
      inner.nodes[1].inputs,
    )
  })

  it('still fails a named input inside a subgraph definition whose type is wrong', () => {
    const inner = seed([{ name: 'a', type: null, link: 1 }])
    const workflow = {
      ...seed([]),
      definitions: { subgraphs: [subgraphDefinition(inner)] },
    } as unknown as WorkflowJSON
    expect(() => seedAsComfyWorkflow(workflow)).toThrow()
  })

  it('still fails a malformed link tuple', () => {
    expect(() =>
      seedAsComfyWorkflow(
        seed([{ name: 'a', type: '*', link: 1 }], [[1, 1, 0]]),
      ),
    ).toThrow()
  })

  it('still fails a nameless seed that also has a malformed link tuple', () => {
    expect(() =>
      seedAsComfyWorkflow(seed([{ link: null }], [[1, 1, 0]])),
    ).toThrow()
  })

  it('still fails a named input whose type is wrong', () => {
    expect(() =>
      seedAsComfyWorkflow(seed([{ name: 'a', type: null, link: 1 }])),
    ).toThrow()
  })
})
