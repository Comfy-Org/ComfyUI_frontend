import { describe, expect, it, vi } from 'vitest'

import { LGraphEventMode, LGraphNode } from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'

import {
  addBranch,
  addLoader,
  addSave,
  addTwoLoaderBranch,
  addWrapper,
  addWrapperInstance,
  pickBranch,
  useBranchTestRootGraph
} from './__tests__/branchGraphFixture'
import {
  dropUnpickedBranches,
  findBranchPrunedNodes,
  graphToPrompt
} from './executionUtil'

function prunedIds() {
  return findBranchPrunedNodes(rootGraph()).executionIds
}

const rootGraph = useBranchTestRootGraph()

async function queuedPrompt(drop = true) {
  const { output } = await graphToPrompt(rootGraph())
  if (drop) dropUnpickedBranches(output)
  return output
}

async function queuedModels(drop = true) {
  const output = await queuedPrompt(drop)
  return Object.values(output)
    .map((node) => node.inputs.ckpt_name)
    .filter((model): model is string => typeof model === 'string')
    .sort((x, y) => x.localeCompare(y))
}

describe('dropUnpickedBranches', () => {
  it('queues only the picked option', async () => {
    const { a, b, branch } = addTwoLoaderBranch(rootGraph(), 'B')

    const output = await queuedPrompt()

    expect(output[String(a.id)]).toBeUndefined()
    expect(output[String(branch.id)].inputs).toEqual({
      branch: 'B',
      branch_names: { __value__: ['A', 'B'] },
      'autogrow.branch1': [String(b.id), 0]
    })
    expect(prunedIds()).toEqual(new Set([String(a.id)]))
  })

  it('leaves graphToPrompt itself unchanged, as Export (API) needs', async () => {
    addTwoLoaderBranch(rootGraph(), 'B')

    expect(await queuedModels(false)).toEqual([
      'a.safetensors',
      'b.safetensors'
    ])
  })

  it('prunes nothing when branch comes from another node', async () => {
    const { branch } = addTwoLoaderBranch(rootGraph(), 'A')
    const source = new LGraphNode('PrimitiveStringNode')
    source.comfyClass = 'PrimitiveStringNode'
    source.addOutput('STRING', '*')
    rootGraph().add(source)
    expect(
      source.connect(0, branch, branch.findInputSlot('branch'))
    ).toBeTruthy()

    expect(await queuedModels()).toEqual(['a.safetensors', 'b.safetensors'])
    expect(prunedIds().size).toBe(0)
  })

  it.for([
    { mode: 'bypassed', value: LGraphEventMode.BYPASS },
    { mode: 'muted', value: LGraphEventMode.NEVER }
  ])('prunes nothing through a $mode Branch node', async ({ value }) => {
    const { branch } = addTwoLoaderBranch(rootGraph(), 'A')
    branch.mode = value

    expect(prunedIds().size).toBe(0)
    expect(await queuedModels()).toEqual(['a.safetensors', 'b.safetensors'])
  })

  it('keeps an unpicked option that an output also reads', async () => {
    const { b } = addTwoLoaderBranch(rootGraph(), 'A')
    b.connect(0, addSave(rootGraph(), 'PreviewImage'), 0)

    expect(await queuedModels()).toEqual(['a.safetensors', 'b.safetensors'])
  })

  it('follows the value picked on a wrapper subgraph', async () => {
    const wrapper = addWrapper(
      rootGraph(),
      rootGraph(),
      { Z: 'z_image.safetensors', Q: 'qwen_image.safetensors' },
      'Z'
    )
    wrapper.host.connect(0, addSave(rootGraph()), 0)
    const id = (name: 'Z' | 'Q') =>
      `${wrapper.host.id}:${wrapper.loaders[name].id}`

    expect(await queuedModels()).toEqual(['z_image.safetensors'])
    expect(prunedIds()).toEqual(new Set([id('Q')]))

    wrapper.pick('Q')

    expect(await queuedModels()).toEqual(['qwen_image.safetensors'])
    expect(prunedIds()).toEqual(new Set([id('Z')]))
  })

  it('prunes a wrapper nested in another wrapper option', async () => {
    const outer = createTestSubgraph({
      rootGraph: rootGraph(),
      outputs: [{ name: 'output', type: '*' }]
    })
    const inner = addWrapper(
      outer,
      rootGraph(),
      { W: 'wan.safetensors', L: 'ltx.safetensors' },
      'L'
    )
    const other = addLoader(outer, 'other.safetensors')
    const outerBranch = addBranch(
      outer,
      { Inner: inner.host, Other: other },
      'Inner'
    )
    outer.outputNode.slots[0].connect(outerBranch.outputs[0], outerBranch)
    const outerHost = createTestSubgraphNode(outer, {
      parentGraph: rootGraph()
    })
    rootGraph().add(outerHost)
    outerHost.connect(0, addSave(rootGraph()), 0)

    expect(await queuedModels()).toEqual(['ltx.safetensors'])
    expect(prunedIds()).toEqual(
      new Set([
        `${outerHost.id}:${other.id}`,
        `${outerHost.id}:${inner.host.id}:${inner.loaders.W.id}`
      ])
    )
  })

  it('prunes nothing when a wrapper gets its pick from another node', async () => {
    const wrapper = addWrapper(
      rootGraph(),
      rootGraph(),
      { Z: 'z_image.safetensors', Q: 'qwen_image.safetensors' },
      'Z'
    )
    wrapper.host.connect(0, addSave(rootGraph()), 0)
    const source = new LGraphNode('PrimitiveStringNode')
    source.comfyClass = 'PrimitiveStringNode'
    source.addOutput('STRING', '*')
    rootGraph().add(source)
    const slot = wrapper.host.inputs.findIndex(
      (input) => input._subgraphSlot?.name === 'branch'
    )
    expect(source.connect(0, wrapper.host, slot)).toBeTruthy()

    expect(prunedIds().size).toBe(0)
    expect(await queuedModels()).toEqual([
      'qwen_image.safetensors',
      'z_image.safetensors'
    ])
  })

  it('queues each instance of a shared wrapper with its own pick', async () => {
    const wrapper = addWrapper(
      rootGraph(),
      rootGraph(),
      { Z: 'z_image.safetensors', Q: 'qwen_image.safetensors' },
      'Z'
    )
    wrapper.host.connect(0, addSave(rootGraph()), 0)
    addWrapperInstance(wrapper, rootGraph(), 'Q').connect(
      0,
      addSave(rootGraph()),
      0
    )

    expect(await queuedModels()).toEqual([
      'qwen_image.safetensors',
      'z_image.safetensors'
    ])
  })

  it('drops by the pick the prompt was built with, not a later one', async () => {
    const { a, b, branch } = addTwoLoaderBranch(rootGraph(), 'B')
    const save = rootGraph().nodes.find(
      (node) => node.comfyClass === 'SaveImage'
    )!
    let resume: (() => void) | undefined
    const widget = save.addWidget('text', 'upload', '', () => undefined, {})
    widget.serializeValue = () =>
      new Promise((resolve) => {
        resume = () => resolve('')
      })
    const building = graphToPrompt(rootGraph())
    await vi.waitFor(() => expect(resume).not.toBe(undefined))
    pickBranch(branch, 'A')
    resume?.()
    const { output } = await building

    dropUnpickedBranches(output)

    expect(output[String(b.id)]).toBeDefined()
    expect(output[String(a.id)]).toBeUndefined()
  })

  it('keeps an unpicked option that an output inside a subgraph reads', async () => {
    const wrapper = addWrapper(
      rootGraph(),
      rootGraph(),
      { Z: 'z_image.safetensors', Q: 'qwen_image.safetensors' },
      'Z'
    )
    wrapper.host.connect(0, addSave(rootGraph()), 0)
    wrapper.loaders.Q.connect(0, addSave(wrapper.subgraph, 'PreviewImage'), 0)

    expect(prunedIds().size).toBe(0)
    expect(await queuedModels()).toEqual([
      'qwen_image.safetensors',
      'z_image.safetensors'
    ])
  })

  it('keeps what an output in the prompt reads, even if muted while building', async () => {
    const { b } = addTwoLoaderBranch(rootGraph(), 'A')
    const preview = addSave(rootGraph(), 'PreviewImage')
    b.connect(0, preview, 0)
    const save = rootGraph().nodes.find(
      (node) => node.comfyClass === 'SaveImage'
    )!
    let resume: (() => void) | undefined
    const widget = save.addWidget('text', 'upload', '', () => undefined, {})
    widget.serializeValue = () =>
      new Promise((resolve) => {
        resume = () => resolve('')
      })
    const building = graphToPrompt(rootGraph())
    await vi.waitFor(() => expect(resume).toBeDefined())
    preview.mode = LGraphEventMode.NEVER
    resume?.()
    const { output } = await building

    dropUnpickedBranches(output)

    expect(output[String(b.id)]).toBeDefined()
    expect(output[String(preview.id)].inputs.images).toEqual([String(b.id), 0])
  })
})
