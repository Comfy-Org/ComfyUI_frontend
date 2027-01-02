import type { NodeExecutionOutput } from '@comfyorg/api-client/executionTypes'
import { createNodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import { describe, expect, it, vi } from 'vitest'

import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { createTestRootGraph } from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { app } from '@/scripts/app'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'
import { setPreviewDisplay } from '@/systems/nodePreviewSystem'
import type { PreviewDisplay } from '@/systems/nodePreviewSystem'

import { previewDisplayChoices } from './previewDisplayChoices'

vi.mock(import('@/scripts/app'))

describe(previewDisplayChoices, () => {
  it.for<{
    chosen: PreviewDisplay
    outputs?: NodeExecutionOutput
    choices: string[]
  }>([
    { chosen: 'auto', choices: [] },
    { chosen: 'shown', choices: ['previewHidden', 'previewAuto'] },
    {
      chosen: 'auto',
      outputs: { video: [{ filename: 'clip.webm', type: 'output' }] },
      choices: ['previewShown', 'previewHidden'],
    },
  ])(
    'offers $choices on a node with outputs $outputs whose saved display is $chosen',
    ({ chosen, outputs = {}, choices }) => {
      const rootGraph = createTestRootGraph()
      const node = new LGraphNode('SaveAnimatedWEBP', 'SaveAnimatedWEBP')
      rootGraph.add(node)
      Object.assign(app, { rootGraph })
      useNodeOutputStore().setOutputsByLocatorId(
        createNodeLocatorId(null, node.id),
        outputs,
      )
      setPreviewDisplay(node, chosen)

      expect(previewDisplayChoices(node).map(({ id }) => id)).toEqual(choices)
    },
  )

  it('offers to reserve or hide the preview of a SaveVideo node before it runs', () => {
    useNodeDefStore().addNodeDef({
      name: 'SaveVideo',
      display_name: 'Save Video',
      category: 'video',
      python_module: 'comfy_extras.nodes_video',
      description: '',
      input: { required: { video: ['VIDEO', {}] } },
      output: ['VIDEO'],
      output_is_list: [false],
      output_name: ['video'],
      output_node: true,
    })
    const rootGraph = createTestRootGraph()
    const node = new LGraphNode('SaveVideo', 'SaveVideo')
    rootGraph.add(node)
    Object.assign(app, { rootGraph })

    expect(previewDisplayChoices(node).map(({ id }) => id)).toEqual([
      'previewShown',
      'previewHidden',
    ])
  })
})
