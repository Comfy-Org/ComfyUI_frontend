import type { NodeExecutionOutput } from '@comfyorg/api-client/executionTypes'
import { createNodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import { describe, expect, it, vi } from 'vitest'

import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { createTestRootGraph } from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { app } from '@/scripts/app'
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
})
