import { afterEach, describe, expect, it, vi } from 'vitest'

import { LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import {
  createTestRootGraph,
  createTestSubgraph,
  createTestSubgraphNode,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { app } from '@/scripts/app'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import {
  previewFitsMedia,
  setPreviewDisplay,
  setPreviewFitsMedia,
} from '@/systems/nodePreviewSystem'
import type { PreviewDisplay } from '@/systems/nodePreviewSystem'

import {
  previewDisplayChoices,
  previewFitChoice,
} from './previewDisplayChoices'

vi.mock(import('@/scripts/app'))

describe(previewDisplayChoices, () => {
  it.for<{ chosen: PreviewDisplay; choices: string[] }>([
    { chosen: 'auto', choices: [] },
    { chosen: 'shown', choices: ['previewHidden', 'previewAuto'] },
  ])(
    'offers $choices on a node without previews whose saved display is $chosen',
    ({ chosen, choices }) => {
      const rootGraph = createTestRootGraph()
      const node = new LGraphNode('SaveAnimatedWEBP', 'SaveAnimatedWEBP')
      rootGraph.add(node)
      Object.assign(app, { rootGraph })
      setPreviewDisplay(node, chosen)

      expect(previewDisplayChoices(node).map(({ id }) => id)).toEqual(choices)
    },
  )

  it('offers to reserve or hide the preview of a SaveVideo node before it runs', () => {
    addSaveVideoDef()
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

describe(previewFitChoice, () => {
  afterEach(() => {
    LiteGraph.vueNodesMode = false
  })

  it.for<{
    display: PreviewDisplay
    fits: boolean
    fitsAfterChoosing?: boolean
  }>([
    { display: 'auto', fits: false, fitsAfterChoosing: true },
    { display: 'shown', fits: true, fitsAfterChoosing: false },
    { display: 'hidden', fits: false },
    { display: 'hidden', fits: true, fitsAfterChoosing: false },
  ])(
    'on a SaveVideo node showing $display with fit $fits, the fit choice leaves fit $fitsAfterChoosing',
    ({ display, fits, fitsAfterChoosing }) => {
      LiteGraph.vueNodesMode = true
      addSaveVideoDef()
      const rootGraph = createTestRootGraph()
      const node = new LGraphNode('SaveVideo', 'SaveVideo')
      rootGraph.add(node)
      Object.assign(app, { rootGraph })
      setPreviewDisplay(node, display)
      setPreviewFitsMedia(node, { fits })

      const choice = previewFitChoice(node)
      expect(choice !== undefined).toBe(fitsAfterChoosing !== undefined)
      choice?.choose()

      expect(previewFitsMedia(node)).toBe(fitsAfterChoosing ?? fits)
    },
  )

  it('is not offered on a SaveVideo node outside Vue node mode', () => {
    addSaveVideoDef()
    const rootGraph = createTestRootGraph()
    const node = new LGraphNode('SaveVideo', 'SaveVideo')
    rootGraph.add(node)
    Object.assign(app, { rootGraph })

    expect(previewFitChoice(node)).toBeUndefined()
  })

  it.for<PreviewDisplay>(['auto', 'shown'])(
    'does not offer to start fitting a subgraph node showing %s, whose exposed previews it cannot fit',
    (display) => {
      LiteGraph.vueNodesMode = true
      const subgraph = createTestSubgraph()
      const host = createTestSubgraphNode(subgraph)
      subgraph.rootGraph.add(host)
      Object.assign(app, { rootGraph: subgraph.rootGraph })
      setPreviewDisplay(host, display)

      expect(previewFitChoice(host)).toBeUndefined()
    },
  )
})

function addSaveVideoDef() {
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
}
