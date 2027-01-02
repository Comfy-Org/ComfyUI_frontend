import type { NodeExecutionOutput } from '@comfyorg/api-client/executionTypes'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import {
  createNodeExecutionId,
  createNodeLocatorId,
  tryNormalizeNodeExecutionId,
} from '@comfyorg/graph-model/nodeIdentification'
import { assert, describe, expect, it, vi } from 'vitest'

import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import {
  createTestRootGraph,
  createTestSubgraph,
  createTestSubgraphNode,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { app } from '@/scripts/app'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'
import { createMockCanvas } from '@/utils/__tests__/canvasTestUtils'
import { executionIdToNodeLocatorId } from '@/utils/graphTraversalUtil'
import { writeExecutedOutput } from '@/utils/nodeOutputLayers'

vi.mock(import('@/scripts/app'))

function arrangeTwoInstances() {
  const rootGraph = createTestRootGraph()
  const definition = createTestSubgraph({ rootGraph })
  rootGraph.subgraphs.set(definition.id, definition)
  const interior = new LGraphNode('SaveImage')
  interior.id = toNodeId(10)
  definition.add(interior)
  const [first, second] = [5, 6].map((id) => {
    const host = createTestSubgraphNode(definition, { id })
    rootGraph.add(host)
    return host
  })
  Object.assign(app, { rootGraph })

  return {
    rootGraph,
    interior,
    first,
    second,
    locator: createNodeLocatorId(definition.id, interior.id),
    firstRun: createNodeExecutionId([first.id, interior.id]),
    secondRun: createNodeExecutionId([second.id, interior.id]),
  }
}

function images(...filenames: string[]): NodeExecutionOutput {
  return { images: filenames.map((filename) => ({ filename })) }
}

function filenames(output: NodeExecutionOutput | undefined) {
  return output?.images?.map((image) => image.filename)
}

describe('nodeOutputStore with two instances of one subgraph definition', () => {
  it('keeps each instance its own executed output', () => {
    const { firstRun, secondRun } = arrangeTwoInstances()
    const store = useNodeOutputStore()

    store.setNodeOutputsByExecutionId(firstRun, images('hostA.png'))
    store.setNodeOutputsByExecutionId(secondRun, images('hostB.png'))

    expect(filenames(store.getNodeOutputByExecutionId(firstRun))).toEqual([
      'hostA.png',
    ])
    expect(filenames(store.getNodeOutputByExecutionId(secondRun))).toEqual([
      'hostB.png',
    ])
  })

  it('merges an output only into the instance that produced it', () => {
    const { firstRun, secondRun } = arrangeTwoInstances()
    const store = useNodeOutputStore()

    store.setNodeOutputsByExecutionId(firstRun, images('hostA.png'))
    store.setNodeOutputsByExecutionId(secondRun, images('hostB.png'), {
      merge: true,
    })

    expect(filenames(store.getNodeOutputByExecutionId(secondRun))).toEqual([
      'hostB.png',
    ])
  })

  it('shows nothing for an instance that has not run while another has', () => {
    const { firstRun, secondRun } = arrangeTwoInstances()
    const store = useNodeOutputStore()

    store.setNodeOutputsByExecutionId(firstRun, images('hostA.png'))
    store.setNodePreviewsByExecutionId(firstRun, ['blob:hostA'])

    expect(store.getNodeOutputByExecutionId(secondRun)).toBeUndefined()
    expect(store.getNodePreviewImagesByExecutionId(secondRun)).toBeUndefined()
  })

  it('removes only selected video items while preserving other media and live frames', () => {
    const { interior, firstRun, secondRun } = arrangeTwoInstances()
    const store = useNodeOutputStore()
    const output = {
      images: [{ filename: 'still.png' }, { filename: 'clip.mp4' }],
      animated: [false, true],
      audio: [{ filename: 'sound.wav' }],
      text: ['caption'],
    }
    store.setNodeOutputsByExecutionId(firstRun, images('sibling.mp4'))
    store.setNodeOutputsByExecutionId(secondRun, output)
    store.setNodePreviewsByExecutionId(secondRun, ['blob:mixed-frame'])
    const items = store
      .getNodeOutputItems(interior, output)
      .filter((item) => item.filename === 'clip.mp4')

    store.removeNodeOutputItems(interior.id, items)

    expect(store.getNodeOutputByExecutionId(secondRun)).toEqual({
      ...output,
      images: [{ filename: 'still.png' }],
      animated: [false],
    })
    expect(filenames(store.getNodeOutputByExecutionId(firstRun))).toEqual([
      'sibling.mp4',
    ])
    expect(store.getNodePreviewImagesByExecutionId(secondRun)).toEqual([
      'blob:mixed-frame',
    ])
  })

  it('removes a video from the execution that supplied it but not from a sibling with the same file', () => {
    const { interior, firstRun, secondRun } = arrangeTwoInstances()
    const store = useNodeOutputStore()
    store.setNodeOutputsByExecutionId(firstRun, images('clip.mp4'))
    store.setNodeOutputsByExecutionId(secondRun, images('clip.mp4', 'b.png'))
    const items = store
      .getNodeOutputItems(interior, store.getNodeOutputByExecutionId(secondRun))
      .filter((item) => item.filename === 'clip.mp4')

    store.removeExecutionOutputItems(secondRun, items)

    expect(filenames(store.getNodeOutputByExecutionId(secondRun))).toEqual([
      'b.png',
    ])
    expect(filenames(store.getNodeOutputByExecutionId(firstRun))).toEqual([
      'clip.mp4',
    ])
  })

  it('does not bring back a removed uploaded video on a host added later', () => {
    const { rootGraph, interior, first, firstRun } = arrangeTwoInstances()
    const store = useNodeOutputStore()
    store.setNodeOutputs(interior, 'upload.mp4')
    store.setNodeOutputsByExecutionId(firstRun, { text: ['done'] })
    const items = store
      .getNodeOutputItems(interior, store.getNodeOutputByExecutionId(firstRun))
      .filter((item) => item.filename === 'upload.mp4')

    store.removeNodeOutputItems(interior.id, items)
    const later = createTestSubgraphNode(first.subgraph, { id: 7 })
    rootGraph.add(later)

    expect(
      store.getNodeOutputByExecutionId(
        createNodeExecutionId([later.id, interior.id]),
      ),
    ).toBeUndefined()
  })

  it('retains the uploaded input through snapshot restore for a host added later', () => {
    const { rootGraph, interior, first, firstRun } = arrangeTwoInstances()
    const store = useNodeOutputStore()
    store.setNodeOutputs(interior, 'definition-upload.png')
    store.setNodeOutputsByExecutionId(firstRun, images('generated.png'))
    const snapshot = store.snapshotOutputs()
    store.resetAllOutputsAndPreviews()
    store.restoreOutputs(snapshot)
    const later = createTestSubgraphNode(first.subgraph, { id: 7 })
    rootGraph.add(later)
    const laterRun = createNodeExecutionId([later.id, interior.id])

    expect(filenames(store.getNodeOutputByExecutionId(laterRun))).toEqual([
      'definition-upload.png',
    ])
    store.removeNodeOutputEntry(interior, 'images')
    expect(store.getNodeOutputByExecutionId(laterRun)?.images).toBeUndefined()
  })

  it('does not reinterpret snapshot locator keys through the legacy setter', () => {
    const { rootGraph, first, firstRun } = arrangeTwoInstances()
    const other = createTestSubgraph({ rootGraph })
    rootGraph.subgraphs.set(other.id, other)
    const otherInterior = new LGraphNode('SaveImage')
    other.add(otherInterior)
    const collision = createTestSubgraphNode(other)
    collision.id = toNodeId(first.subgraph.id)
    rootGraph.add(collision)
    const staleLocator = createNodeLocatorId(
      first.subgraph.id,
      otherInterior.id,
    )
    expect(executionIdToNodeLocatorId(rootGraph, staleLocator)).toBe(
      createNodeLocatorId(other.id, otherInterior.id),
    )
    const store = useNodeOutputStore()
    store.setNodeOutputsByExecutionId(firstRun, images('snapshot.png'))
    const snapshot = store.snapshotOutputs()
    snapshot.shared[staleLocator] = images('earlier-definition-output.png')
    snapshot.instances[staleLocator] = {}
    vi.spyOn(app, 'nodeOutputs', 'set').mockImplementation((outputs) => {
      store.replaceOutputsFromLegacy(outputs)
    })

    store.restoreOutputs(snapshot)

    expect(filenames(store.getNodeOutputByExecutionId(firstRun))).toEqual([
      'snapshot.png',
    ])
    expect(store.snapshotOutputs()).toEqual(snapshot)
  })

  it('shows an output set from the shared widget on every instance', () => {
    const { interior, firstRun, secondRun } = arrangeTwoInstances()
    const store = useNodeOutputStore()
    store.setNodeOutputsByExecutionId(firstRun, images('hostA.png'))
    store.setNodeOutputsByExecutionId(secondRun, images('hostB.png'))

    store.setNodeOutputs(interior, 'upload.png')

    expect(filenames(store.getNodeOutputByExecutionId(firstRun))).toEqual([
      'upload.png',
    ])
    expect(filenames(store.getNodeOutputByExecutionId(secondRun))).toEqual([
      'upload.png',
    ])
  })

  it('shows a preview set from the shared widget on every instance', () => {
    const { locator, firstRun, secondRun } = arrangeTwoInstances()
    const store = useNodeOutputStore()
    store.setNodePreviewsByExecutionId(firstRun, ['blob:hostA'])
    store.setNodePreviewsByExecutionId(secondRun, ['blob:hostB'])

    store.setNodePreviewsByLocatorId(locator, ['blob:glsl'])

    expect(store.getNodePreviewImagesByExecutionId(firstRun)).toEqual([
      'blob:glsl',
    ])
    expect(store.getNodePreviewImagesByExecutionId(secondRun)).toEqual([
      'blob:glsl',
    ])
  })

  it.for([{ merge: false }, { merge: true }])(
    'keeps the shared input preview once when an instance first runs without images (%o)',
    (options) => {
      const { interior, firstRun } = arrangeTwoInstances()
      const store = useNodeOutputStore()
      store.setNodeOutputs(interior, 'upload.png')

      store.setNodeOutputsByExecutionId(firstRun, { text: ['done'] }, options)

      expect(store.getNodeOutputByExecutionId(firstRun)).toMatchObject({
        text: ['done'],
        images: [expect.objectContaining({ filename: 'upload.png' })],
      })
    },
  )

  it('keeps one instance live preview when the other instance starts', () => {
    const { firstRun, secondRun } = arrangeTwoInstances()
    const store = useNodeOutputStore()
    store.setNodePreviewsByExecutionId(firstRun, ['blob:hostA'])
    store.setNodePreviewsByExecutionId(secondRun, ['blob:hostB'])

    store.revokePreviewsByExecutionId(secondRun)
    vi.runAllTimers()

    expect(store.getNodePreviewImagesByExecutionId(firstRun)).toEqual([
      'blob:hostA',
    ])
    expect(store.getNodePreviewImagesByExecutionId(secondRun)).toBeUndefined()
  })

  it('keeps the newer frame of another instance when an instance starts', () => {
    const { locator, firstRun, secondRun } = arrangeTwoInstances()
    const store = useNodeOutputStore()
    store.setNodePreviewsByExecutionId(firstRun, ['blob:hostA'])
    store.setNodePreviewsByExecutionId(secondRun, ['blob:hostB'])

    store.revokePreviewsByExecutionId(firstRun)
    vi.runAllTimers()

    expect(store.nodePreviewImages[locator]).toEqual(['blob:hostB'])
    expect(app.nodePreviewImages[locator]).toEqual(['blob:hostB'])
    expect(store.getNodePreviewImagesByExecutionId(secondRun)).toEqual([
      'blob:hostB',
    ])
    expect(store.getNodePreviewImagesByExecutionId(firstRun)).toBeUndefined()
  })

  it('keeps each instance live preview across a workflow tab round trip', () => {
    const { firstRun, secondRun } = arrangeTwoInstances()
    Object.assign(useWorkflowStore(), { openWorkflows: [{ path: 'a.json' }] })
    const store = useNodeOutputStore()
    store.setNodePreviewsByExecutionId(firstRun, ['blob:roundTripA'])
    store.setNodePreviewsByExecutionId(secondRun, ['blob:roundTripB'])

    store.stashPreviewsForWorkflow('a.json')
    store.restorePreviewsForWorkflow('a.json')

    expect(store.getNodePreviewImagesByExecutionId(firstRun)).toEqual([
      'blob:roundTripA',
    ])
    expect(store.getNodePreviewImagesByExecutionId(secondRun)).toEqual([
      'blob:roundTripB',
    ])
  })

  it('keeps the restored workflow instance preview when a revoke scheduled before the switch fires', () => {
    const { firstRun } = arrangeTwoInstances()
    Object.assign(useWorkflowStore(), {
      openWorkflows: [{ path: 'a.json' }, { path: 'b.json' }],
    })
    const store = useNodeOutputStore()
    store.setNodePreviewsByExecutionId(firstRun, ['blob:workflowB'])
    store.stashPreviewsForWorkflow('b.json')
    store.setNodePreviewsByExecutionId(firstRun, ['blob:workflowA'])

    store.revokePreviewsByExecutionId(firstRun)
    store.stashPreviewsForWorkflow('a.json')
    store.restorePreviewsForWorkflow('b.json')
    vi.runAllTimers()

    expect(store.getNodePreviewImagesByExecutionId(firstRun)).toEqual([
      'blob:workflowB',
    ])
  })

  it('keeps instances apart across a snapshot and restore', () => {
    const { locator, firstRun, secondRun } = arrangeTwoInstances()
    const store = useNodeOutputStore()
    store.setNodeOutputsByExecutionId(firstRun, images('hostA.png'))
    store.setNodeOutputsByExecutionId(secondRun, images('hostB.png'))

    const snapshot = store.snapshotOutputs()
    store.resetAllOutputsAndPreviews()
    store.restoreOutputs(snapshot)

    expect(filenames(store.getNodeOutputByExecutionId(firstRun))).toEqual([
      'hostA.png',
    ])
    expect(filenames(store.getNodeOutputByExecutionId(secondRun))).toEqual([
      'hostB.png',
    ])
    expect(Object.keys(app.nodeOutputs)).toEqual([locator])
  })

  it('shows nothing for the remaining instance after a snapshot of a removed instance output', () => {
    const { rootGraph, first, firstRun, secondRun } = arrangeTwoInstances()
    const store = useNodeOutputStore()
    store.setNodeOutputsByExecutionId(firstRun, images('hostA.png'))
    rootGraph.remove(first)

    const snapshot = store.snapshotOutputs()
    store.resetAllOutputsAndPreviews()
    store.restoreOutputs(snapshot)

    expect(store.getNodeOutputByExecutionId(secondRun)).toBeUndefined()
  })

  it('restores per-instance outputs from a job loaded from history', () => {
    const { firstRun, secondRun } = arrangeTwoInstances()
    const store = useNodeOutputStore()

    store.restoreJobOutputs({
      [firstRun]: images('hostA.png'),
      [secondRun]: images('hostB.png'),
    })

    expect(filenames(store.getNodeOutputByExecutionId(firstRun))).toEqual([
      'hostA.png',
    ])
    expect(filenames(store.getNodeOutputByExecutionId(secondRun))).toEqual([
      'hostB.png',
    ])
  })

  it('restores a run recorded after the snapshot over the run the snapshot holds', () => {
    const { locator, firstRun } = arrangeTwoInstances()
    const store = useNodeOutputStore()
    store.setNodeOutputsByExecutionId(firstRun, images('run1.png'))
    const snapshot = store.snapshotOutputs()

    writeExecutedOutput(
      snapshot,
      locator,
      firstRun,
      images('run2.png'),
      {},
      () => [],
    )
    store.resetAllOutputsAndPreviews()
    store.restoreOutputs(snapshot)

    expect({
      instance: filenames(store.getNodeOutputByExecutionId(firstRun)),
      shared: filenames(store.nodeOutputs[locator]),
      app: filenames(app.nodeOutputs[locator]),
    }).toEqual({
      instance: ['run2.png'],
      shared: ['run2.png'],
      app: ['run2.png'],
    })
  })

  it('exposes the latest output of any instance under the locator on app.nodeOutputs', () => {
    const { locator, firstRun, secondRun } = arrangeTwoInstances()
    const store = useNodeOutputStore()

    store.setNodeOutputsByExecutionId(firstRun, images('hostA.png'))
    store.setNodeOutputsByExecutionId(secondRun, images('hostB.png'))

    expect(Object.keys(app.nodeOutputs)).toEqual([locator])
    expect(filenames(app.nodeOutputs[locator])).toEqual(['hostB.png'])
  })

  it('prunes the entries of a subgraph node removed from the root graph', () => {
    const { rootGraph, second, locator, firstRun, secondRun } =
      arrangeTwoInstances()
    const store = useNodeOutputStore()
    store.setNodeOutputsByExecutionId(firstRun, images('hostA.png'))
    store.setNodeOutputsByExecutionId(secondRun, images('hostB.png'))

    rootGraph.remove(second)

    const snapshot = store.snapshotOutputs()
    assert.exists(snapshot.instances[locator]?.[firstRun])
    expect(snapshot.instances[locator]?.[secondRun]).toBeUndefined()
  })

  it('shows no live preview on a removed instance brought back', () => {
    const { rootGraph, second, secondRun } = arrangeTwoInstances()
    const store = useNodeOutputStore()
    store.setNodePreviewsByExecutionId(secondRun, ['blob:removedB'])

    rootGraph.remove(second)
    rootGraph.add(second)

    expect(store.getNodePreviewImagesByExecutionId(secondRun)).toBeUndefined()
  })

  it('releases a removed instance frame without releasing its sibling', () => {
    const { rootGraph, first, firstRun, secondRun } = arrangeTwoInstances()
    const store = useNodeOutputStore()
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    store.setNodePreviewsByExecutionId(firstRun, ['blob:removed-instance'])
    store.setNodePreviewsByExecutionId(secondRun, ['blob:kept-instance'])

    rootGraph.remove(first)

    expect(revoke).toHaveBeenCalledWith('blob:removed-instance')
    expect(revoke).not.toHaveBeenCalledWith('blob:kept-instance')
    expect(store.getNodePreviewImagesByExecutionId(secondRun)).toEqual([
      'blob:kept-instance',
    ])
  })

  it('prunes saved outputs and stashed frames from an inactive workflow at removal', () => {
    const { rootGraph, first, firstRun, secondRun } = arrangeTwoInstances()
    const store = useNodeOutputStore()
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    store.setNodeOutputsByExecutionId(firstRun, images('inactive-first.png'))
    store.setNodeOutputsByExecutionId(secondRun, images('inactive-second.png'))
    store.setNodePreviewsByExecutionId(firstRun, ['blob:inactive-first'])
    store.setNodePreviewsByExecutionId(secondRun, ['blob:inactive-second'])
    const snapshot = store.snapshotOutputs()
    Object.assign(useWorkflowStore(), {
      openWorkflows: [
        {
          path: 'inactive.json',
          graph: rootGraph,
          changeTracker: { nodeOutputs: snapshot },
        },
      ],
    })
    store.stashPreviewsForWorkflow('inactive.json')
    const foreground = createTestRootGraph()
    Object.assign(app, { rootGraph: foreground })
    store.resetAllOutputsAndPreviews()

    rootGraph.remove(first)
    rootGraph.add(first)
    Object.assign(app, { rootGraph })
    store.restoreOutputs(snapshot)
    store.restorePreviewsForWorkflow('inactive.json')

    expect(store.getNodeOutputByExecutionId(firstRun)).toBeUndefined()
    expect(store.getNodePreviewImagesByExecutionId(firstRun)).toBeUndefined()
    expect(filenames(store.getNodeOutputByExecutionId(secondRun))).toEqual([
      'inactive-second.png',
    ])
    expect(store.getNodePreviewImagesByExecutionId(secondRun)).toEqual([
      'blob:inactive-second',
    ])
    expect(revoke).toHaveBeenCalledWith('blob:inactive-first')
    expect(revoke).not.toHaveBeenCalledWith('blob:inactive-second')
  })

  it('prunes the entries of a subgraph node removed inside a definition', () => {
    const rootGraph = createTestRootGraph()
    const innerDefinition = createTestSubgraph({ rootGraph })
    const outerDefinition = createTestSubgraph({ rootGraph })
    rootGraph.subgraphs.set(innerDefinition.id, innerDefinition)
    rootGraph.subgraphs.set(outerDefinition.id, outerDefinition)
    const leaf = new LGraphNode('SaveImage')
    leaf.id = toNodeId(10)
    innerDefinition.add(leaf)
    const innerHost = createTestSubgraphNode(innerDefinition, {
      id: 20,
      parentGraph: outerDefinition,
    })
    outerDefinition.add(innerHost)
    const outerHost = createTestSubgraphNode(outerDefinition, { id: 5 })
    rootGraph.add(outerHost)
    Object.assign(app, { rootGraph })
    const leafRun = createNodeExecutionId([outerHost.id, innerHost.id, leaf.id])
    const store = useNodeOutputStore()
    store.setNodeOutputsByExecutionId(leafRun, images('nested.png'))

    outerDefinition.remove(innerHost)

    const locator = createNodeLocatorId(innerDefinition.id, leaf.id)
    expect(
      store.snapshotOutputs().instances[locator]?.[leafRun],
    ).toBeUndefined()
  })

  it('shows no live preview on an instance removed while its previews were stashed and then brought back', () => {
    const { rootGraph, second, secondRun } = arrangeTwoInstances()
    Object.assign(useWorkflowStore(), { openWorkflows: [{ path: 'a.json' }] })
    const store = useNodeOutputStore()
    store.setNodeOutputsByExecutionId(secondRun, images('hostB.png'))
    store.setNodePreviewsByExecutionId(secondRun, ['blob:stashedB'])

    const snapshot = store.snapshotOutputs()
    store.stashPreviewsForWorkflow('a.json')
    rootGraph.remove(second)
    store.restoreOutputs(snapshot)
    store.restorePreviewsForWorkflow('a.json')
    rootGraph.add(second)

    expect(store.getNodePreviewImagesByExecutionId(secondRun)).toBeUndefined()
  })

  it('shows a preview set from the shared widget while the workflow was off the canvas on every instance', () => {
    const { locator, firstRun, secondRun } = arrangeTwoInstances()
    Object.assign(useWorkflowStore(), { openWorkflows: [{ path: 'a.json' }] })
    const store = useNodeOutputStore()
    store.setNodePreviewsByExecutionId(firstRun, ['blob:stashedA'])

    store.stashPreviewsForWorkflow('a.json')
    store.setNodePreviewsByLocatorId(locator, ['blob:glsl'])
    store.restorePreviewsForWorkflow('a.json')

    expect({
      first: store.getNodePreviewImagesByExecutionId(firstRun),
      second: store.getNodePreviewImagesByExecutionId(secondRun),
    }).toEqual({ first: ['blob:glsl'], second: ['blob:glsl'] })
  })

  it('shows a preview set from the shared widget and added to the stash on every instance', () => {
    const { locator, firstRun, secondRun } = arrangeTwoInstances()
    Object.assign(useWorkflowStore(), { openWorkflows: [{ path: 'a.json' }] })
    const store = useNodeOutputStore()
    store.setNodePreviewsByExecutionId(firstRun, ['blob:stashedA'])

    store.stashPreviewsForWorkflow('a.json')
    store.setNodePreviewsByLocatorId(locator, ['blob:glsl'])
    store.addLivePreviewsToStash('a.json')
    store.restorePreviewsForWorkflow('a.json')

    expect({
      first: store.getNodePreviewImagesByExecutionId(firstRun),
      second: store.getNodePreviewImagesByExecutionId(secondRun),
    }).toEqual({ first: ['blob:glsl'], second: ['blob:glsl'] })
  })

  it('redraws the canvas when a released live frame is gone', () => {
    const { firstRun, secondRun } = arrangeTwoInstances()
    const canvas = createMockCanvas()
    useCanvasStore().canvas = canvas
    const store = useNodeOutputStore()
    store.setNodePreviewsByExecutionId(firstRun, ['blob:a'])
    store.setNodePreviewsByExecutionId(secondRun, ['blob:b'])

    store.revokePreviewsByExecutionId(firstRun)
    vi.runAllTimers()

    expect({
      frame: store.getNodePreviewImagesByExecutionId(firstRun),
      redrawRequested: vi.mocked(canvas.setDirty).mock.calls.length > 0,
    }).toEqual({ frame: undefined, redrawRequested: true })
  })

  it('keeps the uploaded input preview on an idle copy whose host ID contains colons', () => {
    const rootGraph = createTestRootGraph()
    const definition = createTestSubgraph({ rootGraph })
    rootGraph.subgraphs.set(definition.id, definition)
    const interior = new LGraphNode('SaveImage')
    interior.id = toNodeId(10)
    definition.add(interior)
    rootGraph.add(createTestSubgraphNode(definition, { id: toNodeId(5) }))
    rootGraph.add(
      createTestSubgraphNode(definition, {
        id: toNodeId('insert:op:root:node:6'),
      }),
    )
    Object.assign(app, { rootGraph })
    const idleRun = tryNormalizeNodeExecutionId('insert:op:root:node:6:10')
    assert(idleRun)
    const store = useNodeOutputStore()
    store.setNodeOutputs(interior, 'upload.png')

    store.setNodeOutputsByExecutionId(
      createNodeExecutionId([toNodeId(5), interior.id]),
      images('result.png'),
    )

    expect(filenames(store.getNodeOutputByExecutionId(idleRun))).toEqual([
      'upload.png',
    ])
  })

  it.for([
    { ran: 'text', output: { text: ['done'] } },
    { ran: 'an image', output: images('result.png') },
  ])(
    'keeps the uploaded input preview on an instance that has not run after another instance outputs $ran',
    ({ output }) => {
      const { interior, firstRun, secondRun } = arrangeTwoInstances()
      const store = useNodeOutputStore()
      store.setNodeOutputs(interior, 'upload.png')

      store.setNodeOutputsByExecutionId(firstRun, output)

      expect(filenames(store.getNodeOutputByExecutionId(secondRun))).toEqual([
        'upload.png',
      ])
    },
  )
})
