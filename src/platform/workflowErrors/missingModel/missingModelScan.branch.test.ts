import { describe, expect, it, vi } from 'vitest'

import { promoteValueWidgetViaSubgraphInput } from '@/core/graph/subgraph/promotionUtils'

import {
  ExecutableNodeDTO,
  LGraphEventMode,
  LGraphNode
} from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import {
  addBranch,
  addLoader,
  addModelBlock,
  addSave,
  addTwoLoaderBranch,
  addWrapper,
  addWrapperInstance,
  pickBranch,
  useBranchTestRootGraph
} from '@/utils/__tests__/branchGraphFixture'

import { useWidgetValueStore } from '@/stores/widgetValueStore'

import { scanAllModelCandidates } from './missingModelScan'

const rootGraph = useBranchTestRootGraph()

function missingNames() {
  return scanAllModelCandidates(rootGraph(), () => false)
    .filter((candidate) => candidate.isMissing === true)
    .map((candidate) => candidate.name)
    .sort()
}

describe('scanAllModelCandidates with a Branch node', () => {
  it('lists only the picked option, and the other once it is picked', () => {
    const { branch } = addTwoLoaderBranch(rootGraph(), 'A')

    expect(missingNames()).toEqual(['a.safetensors'])

    pickBranch(branch, 'B')

    expect(missingNames()).toEqual(['b.safetensors'])
  })

  it('follows the model picked on a wrapper subgraph', () => {
    const wrapper = addWrapper(
      rootGraph(),
      rootGraph(),
      { Z: 'z_image.safetensors', Q: 'qwen_image.safetensors' },
      'Z'
    )
    wrapper.host.connect(0, addSave(rootGraph()), 0)

    expect(missingNames()).toEqual(['z_image.safetensors'])

    wrapper.pick('Q')

    expect(missingNames()).toEqual(['qwen_image.safetensors'])
  })

  it('skips a promoted model widget whose block only an unpicked input uses', () => {
    const z = addModelBlock(rootGraph(), rootGraph(), 'z_image.safetensors')
    const q = addModelBlock(rootGraph(), rootGraph(), 'qwen_image.safetensors')
    const branch = addBranch(rootGraph(), { Z: z.host, Q: q.host }, 'Q')
    branch.connect(0, addSave(rootGraph()), 0)

    expect(missingNames()).toEqual(['qwen_image.safetensors'])
  })

  it('skips an unpicked loader whose other use ends at a muted output', () => {
    const { b } = addTwoLoaderBranch(rootGraph(), 'A')
    const generate = new LGraphNode('TextGenerate')
    generate.comfyClass = 'TextGenerate'
    rootGraph().add(generate)
    generate.addInput('clip', '*')
    generate.addOutput('STRING', '*')
    b.connect(0, generate, 0)
    const preview = addSave(rootGraph(), 'PreviewAny')
    generate.connect(0, preview, 0)
    preview.mode = LGraphEventMode.NEVER

    expect(missingNames()).toEqual(['a.safetensors'])
  })

  it('lists every option when branch is not one of the names', () => {
    addTwoLoaderBranch(rootGraph(), 'gone')

    expect(missingNames()).toEqual(['a.safetensors', 'b.safetensors'])
  })

  it('lists every option when the graph cannot be resolved', () => {
    addTwoLoaderBranch(rootGraph(), 'A')
    vi.spyOn(ExecutableNodeDTO.prototype, 'resolveInput').mockImplementation(
      () => {
        throw new Error('broken link')
      }
    )

    expect(missingNames()).toEqual(['a.safetensors', 'b.safetensors'])
  })

  it('lists the model another instance of a shared wrapper picks', () => {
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

    expect(new Set(missingNames())).toEqual(
      new Set(['qwen_image.safetensors', 'z_image.safetensors'])
    )
  })

  it.for([
    { inner: 'L1', picked: 'Inner', listed: ['shared.safetensors'] },
    { inner: 'L2', picked: 'Inner', listed: ['shared.safetensors'] },
    { inner: 'L1', picked: 'Other', listed: ['other.safetensors'] }
  ])(
    'lists a promoted model while any of its loaders is needed: $inner, $picked',
    ({ inner: innerPick, picked, listed }) => {
      const subgraph = createTestSubgraph({
        rootGraph: rootGraph(),
        outputs: [{ name: 'output', type: '*' }]
      })
      const first = addLoader(subgraph, 'shared.safetensors')
      const second = addLoader(subgraph, 'shared.safetensors')
      for (const loader of [first, second]) {
        loader.addInput('ckpt_name', 'COMBO').widget = { name: 'ckpt_name' }
      }
      const inner = addBranch(subgraph, { L1: first, L2: second }, innerPick)
      subgraph.outputNode.slots[0].connect(inner.outputs[0], inner)
      const host = createTestSubgraphNode(subgraph, {
        parentGraph: rootGraph()
      })
      rootGraph().add(host)
      const ckpt = first.widgets!.find((w) => w.name === 'ckpt_name')!
      expect(promoteValueWidgetViaSubgraphInput(host, first, ckpt).ok).toBe(
        true
      )
      const promoted = subgraph.inputNode.slots.find(
        (slot) => slot.name === 'ckpt_name'
      )!
      promoted.connect(second.inputs[second.findInputSlot('ckpt_name')], second)
      const other = addLoader(rootGraph(), 'other.safetensors')
      const outer = addBranch(
        rootGraph(),
        { Inner: host, Other: other },
        picked
      )
      outer.connect(0, addSave(rootGraph()), 0)

      expect(missingNames()).toEqual(listed)
    }
  )

  it('lists only the picked copy of a shared model block', () => {
    const z = addModelBlock(rootGraph(), rootGraph(), 'z_image.safetensors')
    const copy = createTestSubgraphNode(z.host.subgraph, {
      parentGraph: rootGraph()
    })
    rootGraph().add(copy)
    const copyInput = copy.inputs.find(
      (input) => input._subgraphSlot?.name === 'ckpt_name'
    )!
    useWidgetValueStore().setValue(
      copyInput.widgetId!,
      'qwen_image.safetensors'
    )
    const branch = addBranch(rootGraph(), { Z: z.host, Q: copy }, 'Z')
    branch.connect(0, addSave(rootGraph()), 0)

    expect(missingNames()).toEqual(['z_image.safetensors'])
  })

  it('lists a promoted model that another instance of its outer subgraph picks', () => {
    const outer = createTestSubgraph({
      rootGraph: rootGraph(),
      outputs: [{ name: 'output', type: '*' }]
    })
    const block = addModelBlock(outer, rootGraph(), 'h.safetensors')
    const other = addLoader(outer, 'other.safetensors')
    const branch = addBranch(outer, { H: block.host, Other: other }, 'Other')
    outer.outputNode.slots[0].connect(branch.outputs[0], branch)
    const first = createTestSubgraphNode(outer, { parentGraph: rootGraph() })
    rootGraph().add(first)
    const branchWidget = branch.widgets!.find((w) => w.name === 'branch')!
    expect(
      promoteValueWidgetViaSubgraphInput(first, branch, branchWidget).ok
    ).toBe(true)
    const second = createTestSubgraphNode(outer, { parentGraph: rootGraph() })
    rootGraph().add(second)
    const secondPick = second.inputs.find(
      (input) => input._subgraphSlot?.name === 'branch'
    )!
    useWidgetValueStore().setValue(secondPick.widgetId!, 'H')
    first.connect(0, addSave(rootGraph()), 0)
    second.connect(0, addSave(rootGraph()), 0)

    expect(new Set(missingNames())).toEqual(
      new Set(['h.safetensors', 'other.safetensors'])
    )
  })
})
