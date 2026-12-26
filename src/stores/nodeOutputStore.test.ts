import type { ExecutedWsMessage } from '@comfyorg/api-client/executionTypes'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import {
  createNodeExecutionId,
  createNodeLocatorId,
} from '@comfyorg/graph-model/nodeIdentification'
import { reportError } from '@comfyorg/telemetry/reportError'
import { fromAny } from '@total-typescript/shoehorn'
import {
  afterEach,
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'

import { LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { createTestSubgraph } from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { runImageOutput } from '@/platform/telemetry/runImageOutput'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { app } from '@/scripts/app'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'
import * as graphTraversalUtil from '@/utils/graphTraversalUtil'
import * as litegraphUtil from '@/utils/litegraphUtil'
import { resultItemPreviewUrl } from '@/utils/resultItemUrl'

vi.mock<unknown>(import('@/utils/litegraphUtil'), () => ({
  isAnimatedOutput: vi.fn(),
  isVideoNode: vi.fn(),
  resolveNode: vi.fn(),
}))

vi.mock(import('@/scripts/app'))

const createMockNode = ({
  id = 1,
  ...fields
}: { id?: number } & Partial<
  Pick<LGraphNode, 'comfyClass' | 'images'>
> = {}): LGraphNode =>
  Object.assign(new LGraphNode('TestNode', 'TestNode'), {
    id: toNodeId(id),
    ...fields,
  })

const createMockOutputs = (
  images?: ExecutedWsMessage['output']['images'],
): ExecutedWsMessage['output'] => ({ images })

vi.mock<unknown>(import('@/utils/graphTraversalUtil'), () => ({
  executionIdToNodeLocatorId: vi.fn((_rootGraph: unknown, id: string) => id),
  getNodeByLocatorId: vi.fn(() => ({})),
}))

describe('nodeOutputStore setNodeOutputsByExecutionId with merge', () => {
  beforeEach(() => {
    app.nodeOutputs = {}
    app.nodePreviewImages = {}
  })

  it('keeps execution-keyed outputs distinct from locator-keyed outputs', () => {
    const store = useNodeOutputStore()
    const firstOutput = createMockOutputs([{ filename: 'first.png' }])
    const secondOutput = createMockOutputs([{ filename: 'second.png' }])

    store.setNodeOutputsByExecutionId(
      createNodeExecutionId([toNodeId(11), toNodeId(20), toNodeId(10)]),
      firstOutput,
    )
    store.setNodeOutputsByExecutionId(
      createNodeExecutionId([toNodeId(12), toNodeId(20), toNodeId(10)]),
      secondOutput,
    )

    expect(
      store.getNodeOutputByExecutionId(
        createNodeExecutionId([toNodeId(11), toNodeId(20), toNodeId(10)]),
      ),
    ).toEqual(firstOutput)
    expect(
      store.getNodeOutputByExecutionId(
        createNodeExecutionId([toNodeId(12), toNodeId(20), toNodeId(10)]),
      ),
    ).toEqual(secondOutput)
  })

  it('merges execution-keyed outputs when merge is true', () => {
    const store = useNodeOutputStore()
    const initialOutput = createMockOutputs([{ filename: 'first.png' }])
    const nextOutput = createMockOutputs([{ filename: 'second.png' }])

    store.setNodeOutputsByExecutionId(
      createNodeExecutionId([toNodeId(11), toNodeId(20), toNodeId(10)]),
      initialOutput,
    )
    store.setNodeOutputsByExecutionId(
      createNodeExecutionId([toNodeId(11), toNodeId(20), toNodeId(10)]),
      nextOutput,
      {
        merge: true,
      },
    )

    expect(
      store.getNodeOutputByExecutionId(
        createNodeExecutionId([toNodeId(11), toNodeId(20), toNodeId(10)]),
      )?.images,
    ).toEqual([{ filename: 'first.png' }, { filename: 'second.png' }])
  })

  it('keeps execution-keyed previews distinct from locator-keyed previews', () => {
    const store = useNodeOutputStore()

    store.setNodePreviewsByExecutionId(
      createNodeExecutionId([toNodeId(11), toNodeId(20), toNodeId(10)]),
      ['blob:first'],
    )
    store.setNodePreviewsByExecutionId(
      createNodeExecutionId([toNodeId(12), toNodeId(20), toNodeId(10)]),
      ['blob:second'],
    )

    expect(
      store.getNodePreviewImagesByExecutionId(
        createNodeExecutionId([toNodeId(11), toNodeId(20), toNodeId(10)]),
      ),
    ).toEqual(['blob:first'])
    expect(
      store.getNodePreviewImagesByExecutionId(
        createNodeExecutionId([toNodeId(12), toNodeId(20), toNodeId(10)]),
      ),
    ).toEqual(['blob:second'])
  })

  it('clears one subgraph live preview without clearing its sibling', () => {
    const store = useNodeOutputStore()
    const first = createNodeExecutionId([toNodeId(11), toNodeId(10)])
    const second = createNodeExecutionId([toNodeId(12), toNodeId(10)])

    store.setInstanceLivePreview(first, 'blob:first')
    store.setInstanceLivePreview(second, 'blob:second')
    expect(store.getNodePreviewImagesByExecutionId(first)).toEqual([
      'blob:first',
    ])

    store.setInstanceLivePreview(first)
    expect(store.getNodePreviewImagesByExecutionId(first)).toBeUndefined()
    expect(store.getNodePreviewImagesByExecutionId(second)).toEqual([
      'blob:second',
    ])
  })

  it('projects execution output into canonical state and view URLs', () => {
    const store = useNodeOutputStore()
    const node = createMockNode({ id: 1 })
    const executionId = createNodeExecutionId([node.id])
    const output = createMockOutputs([
      {
        filename: 'execution-result.png',
        subfolder: 'daily outputs',
        type: 'output',
      },
    ])

    store.setNodeOutputsByExecutionId(executionId, output)

    expect(store.nodeOutputs[String(node.id)]).toEqual(output)
    expect(app.nodeOutputs[String(node.id)]).toEqual(output)

    const [url] = store.getNodeImageUrlsByExecutionId(executionId, node) ?? []
    const previewUrl = new URL(url, window.location.origin)
    expect(previewUrl.pathname).toBe('/api/view')
    expect(previewUrl.searchParams.get('filename')).toBe('execution-result.png')
    expect(previewUrl.searchParams.get('subfolder')).toBe('daily outputs')
    expect(previewUrl.searchParams.get('type')).toBe('output')
  })

  it('skips null image entries when building view URLs', () => {
    const store = useNodeOutputStore()
    const node = createMockNode({ id: 1 })
    store.setNodeOutputsByExecutionId(
      createNodeExecutionId([node.id]),
      createMockOutputs(
        fromAny([null, { filename: 'kept.png', type: 'output' }, null]),
      ),
    )

    const urls = store.getNodeImageUrls(node) ?? []

    expect(urls).toHaveLength(1)
    const viewUrl = new URL(urls[0], window.location.origin)
    expect(viewUrl.searchParams.get('filename')).toBe('kept.png')
  })

  it('returns no view URLs when every image entry is null', () => {
    const store = useNodeOutputStore()
    const node = createMockNode({ id: 1 })
    const executionId = createNodeExecutionId([node.id])
    store.setNodeOutputsByExecutionId(
      executionId,
      createMockOutputs(fromAny([null])),
    )

    expect(store.getNodeImageUrls(node)).toEqual([])
    expect(store.getNodeImageUrlsByExecutionId(executionId, node)).toEqual([])
  })

  it('carries preview_id on the view URL', () => {
    const store = useNodeOutputStore()
    const node = createMockNode({ id: 1 })

    store.setNodeOutputsByExecutionId(
      createNodeExecutionId([node.id]),
      createMockOutputs([{ filename: 'render.exr', preview_id: 'preview-1' }]),
    )

    const [url] = store.getNodeImageUrls(node) ?? []
    const viewUrl = new URL(url, window.location.origin)
    expect(viewUrl.pathname).toBe('/api/view')
    expect(viewUrl.searchParams.get('preview_id')).toBe('preview-1')
  })

  it('leaves object-valued output fields off the view URL', () => {
    const store = useNodeOutputStore()
    const node = createMockNode({ id: 1 })

    store.setNodeOutputsByExecutionId(
      createNodeExecutionId([node.id]),
      createMockOutputs(
        fromAny([
          {
            filename: 'render.png',
            subfolder: '',
            type: 'output',
            metadata: { kind: 'image', width: 512, height: 512 },
          },
        ]),
      ),
    )

    const [url] = store.getNodeImageUrls(node) ?? []
    const viewUrl = new URL(url, window.location.origin)
    expect(viewUrl.searchParams.get('filename')).toBe('render.png')
    expect(viewUrl.searchParams.has('metadata')).toBe(false)
    expect(url).not.toContain('object')
  })

  it('owns preview arrays after setting them', () => {
    const store = useNodeOutputStore()
    const executionId = createNodeExecutionId([toNodeId(11)])
    const previews = ['blob:first']

    store.setNodePreviewsByExecutionId(executionId, previews)
    previews.push('blob:caller-mutation')

    expect(store.getNodePreviewImagesByExecutionId(executionId)).toEqual([
      'blob:first',
    ])
    expect(store.latestPreview).toEqual(['blob:first'])
  })

  it('should update reactive nodeOutputs.value when merging outputs', () => {
    const store = useNodeOutputStore()
    const executionId = createNodeExecutionId([toNodeId(1)])

    const initialOutput = createMockOutputs([{ filename: 'a.png' }])
    store.setNodeOutputsByExecutionId(executionId, initialOutput)

    expect(app.nodeOutputs[executionId]?.images).toHaveLength(1)
    expect(store.nodeOutputs[executionId]?.images).toHaveLength(1)

    const newOutput = createMockOutputs([{ filename: 'b.png' }])
    store.setNodeOutputsByExecutionId(executionId, newOutput, { merge: true })

    expect(app.nodeOutputs[executionId]?.images).toHaveLength(2)
    expect(store.nodeOutputs[executionId]?.images).toHaveLength(2)
  })

  it('should assign to reactive ref after merge for Vue reactivity', () => {
    const store = useNodeOutputStore()
    const executionId = createNodeExecutionId([toNodeId(1)])

    const initialOutput = createMockOutputs([{ filename: 'a.png' }])
    store.setNodeOutputsByExecutionId(executionId, initialOutput)

    const newOutput = createMockOutputs([{ filename: 'b.png' }])

    store.setNodeOutputsByExecutionId(executionId, newOutput, { merge: true })

    expect(store.nodeOutputs[executionId]).toStrictEqual(
      app.nodeOutputs[executionId],
    )
    expect(store.nodeOutputs[executionId]?.images).toHaveLength(2)
  })

  it('should create a new object reference on merge so Vue detects the change', () => {
    const store = useNodeOutputStore()
    const executionId = createNodeExecutionId([toNodeId(1)])

    const initialOutput = createMockOutputs([{ filename: 'a.png' }])
    store.setNodeOutputsByExecutionId(executionId, initialOutput)

    const refBefore = store.nodeOutputs[executionId]

    const newOutput = createMockOutputs([{ filename: 'b.png' }])
    store.setNodeOutputsByExecutionId(executionId, newOutput, { merge: true })

    const refAfter = store.nodeOutputs[executionId]

    expect(refAfter).not.toBe(refBefore)
    expect(refAfter?.images).toHaveLength(2)
  })

  it('replaces outputs written through the legacy map', () => {
    const store = useNodeOutputStore()
    const node = createMockNode({ id: 5 })

    store.setNodeOutputs(node, 'canonical.png')
    const legacyOutput = createMockOutputs([{ filename: 'legacy.png' }])
    store.replaceOutputsFromLegacy({ '5': legacyOutput })

    expect(store.getNodeOutputs(node)).toEqual(legacyOutput)
  })

  it('projects previews without reading legacy map mutations back', () => {
    const store = useNodeOutputStore()
    const node = createMockNode({ id: 5 })

    store.setNodePreviewsByLocatorId(createNodeLocatorId(null, node.id), [
      'blob:canonical',
    ])
    app.nodePreviewImages['5'] = ['blob:legacy']

    expect(store.getNodePreviews(node)).toEqual(['blob:canonical'])
  })
})

describe('nodeOutputStore preview stash replacement', () => {
  beforeEach(() => {
    app.nodeOutputs = {}
    app.nodePreviewImages = {}
    Object.assign(useWorkflowStore(), {
      openWorkflows: [{ path: 'workflows/preview.json' }],
    })
  })

  it('preserves previews and their URLs across repeated empty stashes', () => {
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL')
    const store = useNodeOutputStore()
    const node = createMockNode({ id: 5 })
    store.setNodePreviewsByNodeId(node.id, ['blob:repeated-empty-stash'])

    store.stashPreviewsForWorkflow('workflows/preview.json')
    store.stashPreviewsForWorkflow('workflows/preview.json')
    store.stashPreviewsForWorkflow('workflows/preview.json')
    store.resetAllOutputsAndPreviews()
    store.restorePreviewsForWorkflow('workflows/preview.json')

    expect(store.getNodePreviews(node)).toEqual(['blob:repeated-empty-stash'])
    expect(app.nodePreviewImages['5']).toEqual(['blob:repeated-empty-stash'])
    expect(revokeObjectURL).not.toHaveBeenCalled()

    store.resetAllOutputsAndPreviews()
    expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith(
      'blob:repeated-empty-stash',
    )
  })

  it('releases the previous URLs when replacing a nonempty stash', () => {
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL')
    const store = useNodeOutputStore()
    const node = createMockNode({ id: 5 })
    store.setNodePreviewsByNodeId(node.id, ['blob:replaced-stash'])
    store.stashPreviewsForWorkflow('workflows/preview.json')

    store.setNodePreviewsByNodeId(node.id, ['blob:replacement-stash'])
    store.stashPreviewsForWorkflow('workflows/preview.json')
    store.restorePreviewsForWorkflow('workflows/preview.json')

    expect(store.getNodePreviews(node)).toEqual(['blob:replacement-stash'])
    expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith(
      'blob:replaced-stash',
    )

    store.resetAllOutputsAndPreviews()
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:replacement-stash')
  })
})

describe('nodeOutputStore setNodeOutputsByExecutionId with an unresolved execution id', () => {
  beforeEach(() => {
    app.nodeOutputs = {}
  })

  it('reports the execution id and output filenames instead of dropping the output silently', () => {
    vi.mocked(
      graphTraversalUtil.executionIdToNodeLocatorId,
    ).mockReturnValueOnce(undefined)
    const store = useNodeOutputStore()
    const executionId = createNodeExecutionId([toNodeId(63)])
    const outputs = createMockOutputs([
      { filename: 'contact_sheet_00001_.png' },
    ])

    store.setNodeOutputsByExecutionId(executionId, outputs)

    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'No live node resolves the executed output',
      }),
      expect.objectContaining({
        surface: 'graph',
        errorType: 'failure_resolving_node_output_execution_id',
        level: 'warning',
        sentryMode: 'never',
        tags: { executionId },
        context: { filenames: ['contact_sheet_00001_.png'] },
      }),
    )
  })

  it('omits filenames when the output carries none', () => {
    vi.mocked(
      graphTraversalUtil.executionIdToNodeLocatorId,
    ).mockReturnValueOnce(undefined)
    const store = useNodeOutputStore()
    const executionId = createNodeExecutionId([toNodeId(63)])

    store.setNodeOutputsByExecutionId(executionId, createMockOutputs())

    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        tags: { executionId },
        context: { filenames: undefined },
      }),
    )
  })

  it('omits filenames when the output carries an empty image list', () => {
    vi.mocked(
      graphTraversalUtil.executionIdToNodeLocatorId,
    ).mockReturnValueOnce(undefined)
    const store = useNodeOutputStore()
    const executionId = createNodeExecutionId([toNodeId(63)])

    store.setNodeOutputsByExecutionId(executionId, createMockOutputs([]))

    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        tags: { executionId },
        context: { filenames: undefined },
      }),
    )
  })

  it('reports a top-level execution id whose node was deleted', () => {
    vi.mocked(graphTraversalUtil.getNodeByLocatorId).mockReturnValueOnce(null)
    const store = useNodeOutputStore()
    const executionId = createNodeExecutionId([toNodeId(63)])

    store.setNodeOutputsByExecutionId(
      executionId,
      createMockOutputs([{ filename: 'deleted-node.png' }]),
    )

    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        tags: { executionId },
        context: { filenames: ['deleted-node.png'] },
      }),
    )
    expect(store.nodeOutputs[executionId]).toBeUndefined()
  })

  it('stores top-level output while the root graph is being initialized', () => {
    vi.spyOn(app, 'rootGraphOrUndefined', 'get').mockReturnValueOnce(undefined)
    const store = useNodeOutputStore()
    const executionId = createNodeExecutionId([toNodeId(63)])
    const outputs = createMockOutputs([{ filename: 'restored.png' }])

    store.setNodeOutputsByExecutionId(executionId, outputs)

    expect(reportError).not.toHaveBeenCalled()
    expect(store.nodeOutputs[executionId]).toEqual(outputs)
  })

  it('does not report when the execution id resolves to a node', () => {
    const store = useNodeOutputStore()
    const executionId = createNodeExecutionId([toNodeId(63)])

    store.setNodeOutputsByExecutionId(
      executionId,
      createMockOutputs([{ filename: 'resolved.png' }]),
    )

    expect(reportError).not.toHaveBeenCalled()
  })
})

describe('nodeOutputStore outputs of two hosts of one definition', () => {
  const first = createNodeExecutionId([toNodeId(1), toNodeId(5)])
  const second = createNodeExecutionId([toNodeId(2), toNodeId(5)])
  const locator = createNodeLocatorId(
    '4b2f1a9e-7c3d-4e5f-8a6b-1c2d3e4f5a6b',
    toNodeId(5),
  )
  const image = (filename: string) => createMockOutputs([{ filename }])
  const filenamesOf = (output: ExecutedWsMessage['output'] | undefined) =>
    output?.images?.map((item) => item.filename)

  beforeEach(() => {
    app.nodeOutputs = {}
    useNodeOutputStore().resetAllOutputsAndPreviews()
    vi.mocked(graphTraversalUtil.executionIdToNodeLocatorId).mockImplementation(
      (_rootGraph, id) =>
        id === first || id === second ? locator : fromAny(String(id)),
    )
  })

  afterEach(() => {
    vi.mocked(graphTraversalUtil.executionIdToNodeLocatorId).mockImplementation(
      (_rootGraph, id) => fromAny(String(id)),
    )
  })

  it('keeps each host’s output while the shared entry holds the latest', () => {
    const store = useNodeOutputStore()
    store.setNodeOutputsByExecutionId(first, image('first.png'))
    store.setNodeOutputsByExecutionId(second, image('second.png'))

    expect(filenamesOf(store.getNodeOutputByExecutionId(first))).toEqual([
      'first.png',
    ])
    expect(filenamesOf(store.getNodeOutputByExecutionId(second))).toEqual([
      'second.png',
    ])
    expect(filenamesOf(store.nodeOutputs[locator])).toEqual(['second.png'])
  })

  it('merges into the host’s own output rather than its sibling’s', () => {
    const store = useNodeOutputStore()
    store.setNodeOutputsByExecutionId(first, image('a.png'))
    store.setNodeOutputsByExecutionId(second, image('b.png'))
    store.setNodeOutputsByExecutionId(first, image('c.png'), { merge: true })

    expect(filenamesOf(store.getNodeOutputByExecutionId(first))).toEqual([
      'a.png',
      'c.png',
    ])
  })

  it('serves the definition’s output to every host after a write without a host', () => {
    const store = useNodeOutputStore()
    store.setNodeOutputsByExecutionId(first, image('first.png'))
    store.setNodeOutputsByExecutionId(second, image('second.png'))
    store.setOutputFromLegacy(locator, image('picked.png'))

    expect(filenamesOf(store.getNodeOutputByExecutionId(first))).toEqual([
      'picked.png',
    ])
    expect(filenamesOf(store.getNodeOutputByExecutionId(second))).toEqual([
      'picked.png',
    ])
  })

  it('builds image URLs from the host’s own output for a node inside a subgraph', () => {
    const subgraph = createTestSubgraph()
    const node = new LGraphNode('Inner')
    subgraph.add(node)
    const nodeLocator = createNodeLocatorId(subgraph.id, node.id)
    const [firstHost, secondHost] = [1, 2].map((hostId) =>
      createNodeExecutionId([toNodeId(hostId), node.id]),
    )
    vi.mocked(graphTraversalUtil.executionIdToNodeLocatorId).mockImplementation(
      (_rootGraph, id) =>
        id === firstHost || id === secondHost ? nodeLocator : undefined,
    )
    const store = useNodeOutputStore()
    store.setNodeOutputsByExecutionId(firstHost, image('first.png'))
    store.setNodeOutputsByExecutionId(secondHost, image('second.png'))

    expect(store.getNodeImageUrls(node, firstHost)).toEqual([
      expect.stringContaining('filename=first.png'),
    ])
    expect(store.getNodeImageUrls(node)).toEqual([
      expect.stringContaining('filename=second.png'),
    ])
  })

  it('keeps each host’s output when node definitions refresh', () => {
    const subgraph = createTestSubgraph()
    const node = new LGraphNode('Inner')
    subgraph.add(node)
    const nodeLocator = createNodeLocatorId(subgraph.id, node.id)
    const [firstHost, secondHost] = [1, 2].map((hostId) =>
      createNodeExecutionId([toNodeId(hostId), node.id]),
    )
    vi.mocked(graphTraversalUtil.executionIdToNodeLocatorId).mockImplementation(
      (_rootGraph, id) =>
        id === firstHost || id === secondHost ? nodeLocator : undefined,
    )
    const store = useNodeOutputStore()
    store.setNodeOutputsByExecutionId(firstHost, image('first.png'))
    store.setNodeOutputsByExecutionId(secondHost, image('second.png'))

    store.refreshNodeOutputs(node)

    expect(store.getNodeImageUrls(node, firstHost)).toEqual([
      expect.stringContaining('filename=first.png'),
    ])
  })

  it('keeps each host’s image when one entry of the shared output is removed', () => {
    const subgraph = createTestSubgraph()
    const node = new LGraphNode('Inner')
    subgraph.add(node)
    const nodeLocator = createNodeLocatorId(subgraph.id, node.id)
    const [firstHost, secondHost] = [1, 2].map((hostId) =>
      createNodeExecutionId([toNodeId(hostId), node.id]),
    )
    vi.mocked(graphTraversalUtil.executionIdToNodeLocatorId).mockImplementation(
      (_rootGraph, id) =>
        id === firstHost || id === secondHost ? nodeLocator : undefined,
    )
    const store = useNodeOutputStore()
    store.setNodeOutputsByExecutionId(firstHost, image('first.png'))
    store.setNodeOutputsByExecutionId(secondHost, {
      ...image('second.png'),
      input_images: [{ filename: 'input.png' }],
    })

    store.removeNodeOutputEntry(node, 'input_images')

    expect(store.getNodeOutputs(node)).toEqual(image('second.png'))
    expect(app.nodeOutputs[nodeLocator]).toEqual(image('second.png'))
    expect(store.getNodeImageUrls(node, firstHost)).toEqual([
      expect.stringContaining('filename=first.png'),
    ])
  })

  it('does not revive a host’s output from before a write without a host', () => {
    const store = useNodeOutputStore()
    store.setNodeOutputsByExecutionId(first, image('stale.png'))
    store.setOutputFromLegacy(locator, image('picked.png'))
    store.setNodeOutputsByExecutionId(second, image('second.png'))

    expect(filenamesOf(store.getNodeOutputByExecutionId(first))).toEqual([
      'second.png',
    ])
  })
})

describe('nodeOutputStore legacy entry synchronization', () => {
  beforeEach(() => {
    app.nodeOutputs = {}
  })

  it('updates one mapped output without replacing unrelated records', () => {
    const store = useNodeOutputStore()
    const untouched = createMockOutputs([{ filename: 'untouched.png' }])
    store.replaceOutputsFromLegacy({ untouched })
    const untouchedRecord = store.nodeOutputs.untouched

    store.setOutputFromLegacy(
      'changed',
      createMockOutputs([{ filename: 'changed.png' }]),
    )

    expect(store.nodeOutputs.untouched).toBe(untouchedRecord)
    expect(store.nodeOutputs.changed?.images?.[0]?.filename).toBe('changed.png')

    store.removeOutputFromLegacy('changed')

    expect(store.nodeOutputs.changed).toBeUndefined()
    expect(store.nodeOutputs.untouched).toBe(untouchedRecord)
  })
})

describe('nodeOutputStore replaceNodeOutputImages', () => {
  beforeEach(() => {
    app.nodeOutputs = {}
    app.nodePreviewImages = {}
  })

  it('drops the previous output metadata when replacing the images', () => {
    const store = useNodeOutputStore()
    const node = createMockNode({ id: 7 })
    store.setOutputFromLegacy('7', {
      images: [{ filename: 'previous.webp' }],
      animated: [true],
      video: [{ filename: 'previous.mp4' }],
    })

    const images = [
      {
        filename: 'painted.png',
        subfolder: 'clipspace',
        type: 'input' as const,
      },
    ]
    store.replaceNodeOutputImages(node, images)

    expect(store.nodeOutputs['7']?.animated).toBeUndefined()
    expect(store.nodeOutputs['7']?.video).toBeUndefined()
    expect(store.nodeOutputs['7']?.images).toEqual(images)
  })

  it('ignores an empty replacement', () => {
    const store = useNodeOutputStore()
    const images = [{ filename: 'previous.png', type: 'input' as const }]
    const node = createMockNode({ id: 7, images })
    store.setOutputFromLegacy('7', { images })

    store.replaceNodeOutputImages(node, [])

    expect(store.nodeOutputs['7']?.images).toEqual(images)
    expect(node.images).toEqual(images)
  })

  it('removes stale previews when replacing the images', () => {
    const store = useNodeOutputStore()
    const node = createMockNode({ id: 7 })
    store.setNodePreviewsByLocatorId(createNodeLocatorId(null, node.id), [
      'preview:stale',
    ])

    store.replaceNodeOutputImages(node, [
      { filename: 'painted.png', type: 'input' },
    ])

    expect(store.getNodePreviews(node)).toBeUndefined()
    expect(app.nodePreviewImages['7']).toBeUndefined()
  })
})

describe('nodeOutputStore restoreOutputs', () => {
  beforeEach(() => {
    app.nodeOutputs = {}
    app.nodePreviewImages = {}
  })

  it('should keep reactivity after restoreOutputs followed by setNodeOutputsByExecutionId', () => {
    const store = useNodeOutputStore()

    // Simulate execution: set outputs for node "4" (e.g., PreviewImage)
    const executionOutput = createMockOutputs([
      { filename: 'ComfyUI_00001.png', subfolder: '', type: 'temp' },
    ])
    const savedOutputs: Record<string, ExecutedWsMessage['output']> = {
      '4': executionOutput,
    }

    // Simulate undo: restoreOutputs makes app.nodeOutputs and the ref
    // share the same underlying object if not handled correctly.
    store.restoreOutputs(savedOutputs)

    expect(store.nodeOutputs['4']).toStrictEqual(executionOutput)
    expect(store.nodeOutputs['3']).toBeUndefined()

    // Simulate widget callback setting outputs for node "3" (e.g., LoadImage)
    const widgetOutput = createMockOutputs([
      { filename: 'example.png', subfolder: '', type: 'input' },
    ])
    store.setNodeOutputsByExecutionId(
      createNodeExecutionId([toNodeId(3)]),
      widgetOutput,
    )

    // The reactive store must reflect the new output.
    // Before the fix, the raw write to app.nodeOutputs would mutate the
    // proxy's target before the proxy write, causing Vue to skip the
    // reactivity update.
    expect(store.nodeOutputs['3']).toStrictEqual(widgetOutput)
    expect(app.nodeOutputs['3']).toStrictEqual(widgetOutput)
  })
})

describe('nodeOutputStore input preview preservation', () => {
  beforeEach(() => {
    app.nodeOutputs = {}
    app.nodePreviewImages = {}
  })

  it('should preserve input preview when execution sends empty output', () => {
    const store = useNodeOutputStore()
    const executionId = createNodeExecutionId([toNodeId(3)])

    const inputPreview = createMockOutputs([
      { filename: 'example.png', subfolder: '', type: 'input' },
    ])
    store.setNodeOutputsByExecutionId(executionId, inputPreview)

    expect(store.nodeOutputs[executionId]?.images).toHaveLength(1)

    const emptyExecutionOutput = createMockOutputs()
    store.setNodeOutputsByExecutionId(executionId, emptyExecutionOutput)

    expect(store.nodeOutputs[executionId]?.images).toHaveLength(1)
    expect(store.nodeOutputs[executionId]?.images?.[0].filename).toBe(
      'example.png',
    )
  })

  it('should preserve input preview when execution sends output with empty images array', () => {
    const store = useNodeOutputStore()
    const executionId = createNodeExecutionId([toNodeId(3)])

    const inputPreview = createMockOutputs([
      { filename: 'example.png', subfolder: '', type: 'input' },
    ])
    store.setNodeOutputsByExecutionId(executionId, inputPreview)

    const emptyImagesOutput = createMockOutputs([])
    store.setNodeOutputsByExecutionId(executionId, emptyImagesOutput)

    expect(store.nodeOutputs[executionId]?.images).toHaveLength(1)
    expect(store.nodeOutputs[executionId]?.images?.[0].type).toBe('input')
  })

  it('should allow execution output with images to overwrite input preview', () => {
    const store = useNodeOutputStore()
    const executionId = createNodeExecutionId([toNodeId(3)])

    const inputPreview = createMockOutputs([
      { filename: 'example.png', subfolder: '', type: 'input' },
    ])
    store.setNodeOutputsByExecutionId(executionId, inputPreview)

    const executionOutput = createMockOutputs([
      { filename: 'output.png', subfolder: '', type: 'output' },
    ])
    store.setNodeOutputsByExecutionId(executionId, executionOutput)

    expect(store.nodeOutputs[executionId]?.images).toHaveLength(1)
    expect(store.nodeOutputs[executionId]?.images?.[0].filename).toBe(
      'output.png',
    )
  })

  it('should not preserve non-input outputs from being overwritten', () => {
    const store = useNodeOutputStore()
    const executionId = createNodeExecutionId([toNodeId(4)])

    const tempOutput = createMockOutputs([
      { filename: 'temp.png', subfolder: '', type: 'temp' },
    ])
    store.setNodeOutputsByExecutionId(executionId, tempOutput)

    const emptyOutput = createMockOutputs()
    store.setNodeOutputsByExecutionId(executionId, emptyOutput)

    expect(store.nodeOutputs[executionId]?.images).toBeUndefined()
  })

  it('should pass through non-image fields while preserving input preview images', () => {
    const store = useNodeOutputStore()
    const executionId = createNodeExecutionId([toNodeId(5)])

    const inputPreview = createMockOutputs([
      { filename: 'example.png', subfolder: '', type: 'input' },
    ])
    store.setNodeOutputsByExecutionId(executionId, inputPreview)

    const videoOutput: ExecutedWsMessage['output'] = {
      video: [{ filename: 'output.mp4', subfolder: '', type: 'output' }],
    }
    store.setNodeOutputsByExecutionId(executionId, videoOutput)

    expect(store.nodeOutputs[executionId]?.images).toHaveLength(1)
    expect(store.nodeOutputs[executionId]?.images?.[0].filename).toBe(
      'example.png',
    )
    expect(store.nodeOutputs[executionId]?.video).toHaveLength(1)
    expect(store.nodeOutputs[executionId]?.video?.[0].filename).toBe(
      'output.mp4',
    )
  })
})

describe('nodeOutputStore getPreviewParam', () => {
  beforeEach(() => {
    vi.mocked(app.getPreviewFormatParam).mockReturnValue('&format=test_webp')
    vi.mocked(litegraphUtil.isAnimatedOutput).mockReturnValue(false)
    vi.mocked(litegraphUtil.isVideoNode).mockReturnValue(false)
  })

  it('should return empty string if output is animated', () => {
    const store = useNodeOutputStore()
    vi.mocked(litegraphUtil.isAnimatedOutput).mockReturnValue(true)
    const node = createMockNode()
    const outputs = createMockOutputs([{ filename: 'img.png' }])
    expect(store.getPreviewParam(node, outputs)).toBe('')
    expect(app.getPreviewFormatParam).not.toHaveBeenCalled()
  })

  it('should return empty string if isVideoNode returns true', () => {
    const store = useNodeOutputStore()
    vi.mocked(litegraphUtil.isVideoNode).mockReturnValue(true)
    const node = createMockNode()
    const outputs = createMockOutputs([{ filename: 'img.png' }])
    expect(store.getPreviewParam(node, outputs)).toBe('')
    expect(app.getPreviewFormatParam).not.toHaveBeenCalled()
  })

  it('should return empty string if outputs.images is undefined', () => {
    const store = useNodeOutputStore()
    const node = createMockNode()
    const outputs: ExecutedWsMessage['output'] = {}
    expect(store.getPreviewParam(node, outputs)).toBe('')
    expect(app.getPreviewFormatParam).not.toHaveBeenCalled()
  })

  it('should return empty string if outputs.images is empty', () => {
    const store = useNodeOutputStore()
    const node = createMockNode()
    const outputs = createMockOutputs([])
    expect(store.getPreviewParam(node, outputs)).toBe('')
    expect(app.getPreviewFormatParam).not.toHaveBeenCalled()
  })

  it('should return empty string if outputs.images only contains null entries', () => {
    const store = useNodeOutputStore()
    const node = createMockNode()
    const outputs = createMockOutputs(fromAny([null]))
    expect(store.getPreviewParam(node, outputs)).toBe('')
    expect(app.getPreviewFormatParam).not.toHaveBeenCalled()
  })

  it('should return empty string if outputs.images contains SVG images', () => {
    const store = useNodeOutputStore()
    const node = createMockNode()
    const outputs = createMockOutputs([{ filename: 'img.svg' }])
    expect(store.getPreviewParam(node, outputs)).toBe('')
    expect(app.getPreviewFormatParam).not.toHaveBeenCalled()
  })

  it('should return format param for standard image outputs', () => {
    const store = useNodeOutputStore()
    const node = createMockNode()
    const outputs = createMockOutputs([{ filename: 'img.png' }])
    expect(store.getPreviewParam(node, outputs)).toBe('&format=test_webp')
    expect(app.getPreviewFormatParam).toHaveBeenCalledTimes(1)
  })

  it('should return format param for multiple standard images', () => {
    const store = useNodeOutputStore()
    const node = createMockNode()
    const outputs = createMockOutputs([
      { filename: 'img1.png' },
      { filename: 'img2.jpg' },
    ])
    expect(store.getPreviewParam(node, outputs)).toBe('&format=test_webp')
    expect(app.getPreviewFormatParam).toHaveBeenCalledTimes(1)
  })
})

describe('nodeOutputStore snapshotOutputs / restoreOutputs', () => {
  beforeEach(() => {
    app.nodeOutputs = {}
    app.nodePreviewImages = {}
  })

  it('should round-trip outputs through snapshot and restore', () => {
    const store = useNodeOutputStore()

    // Set input previews via execution path
    const inputOutput = createMockOutputs([
      { filename: 'example.png', subfolder: '', type: 'input' },
    ])
    store.setNodeOutputsByExecutionId(
      createNodeExecutionId([toNodeId(3)]),
      inputOutput,
    )

    const execOutput = createMockOutputs([
      { filename: 'ComfyUI_00001.png', subfolder: '', type: 'temp' },
    ])
    store.setNodeOutputsByExecutionId(
      createNodeExecutionId([toNodeId(4)]),
      execOutput,
    )

    // Snapshot
    const snapshot = store.snapshotOutputs()

    // Clear everything
    store.resetAllOutputsAndPreviews()
    expect(Object.keys(app.nodeOutputs)).toHaveLength(0)
    expect(Object.keys(store.nodeOutputs)).toHaveLength(0)

    // Restore from snapshot
    store.restoreOutputs(snapshot)

    expect(app.nodeOutputs['3']).toStrictEqual(inputOutput)
    expect(app.nodeOutputs['4']).toStrictEqual(execOutput)
    expect(store.nodeOutputs['3']).toStrictEqual(inputOutput)
    expect(store.nodeOutputs['4']).toStrictEqual(execOutput)
  })

  it('should preserve outputs across a simulated tab switch cycle', () => {
    const store = useNodeOutputStore()

    // Tab A: execution produces outputs for two nodes
    const outputA1 = createMockOutputs([
      { filename: 'ComfyUI_00001.png', subfolder: '', type: 'temp' },
    ])
    const outputA2 = createMockOutputs([
      { filename: 'example.png', subfolder: '', type: 'input' },
    ])
    store.setNodeOutputsByExecutionId(
      createNodeExecutionId([toNodeId(1)]),
      outputA1,
    )
    store.setNodeOutputsByExecutionId(
      createNodeExecutionId([toNodeId(3)]),
      outputA2,
    )

    // --- Switch away: store() then clean ---
    const tabASnapshot = store.snapshotOutputs()
    store.resetAllOutputsAndPreviews()

    expect(Object.keys(store.nodeOutputs)).toHaveLength(0)
    expect(Object.keys(app.nodeOutputs)).toHaveLength(0)

    // Tab B: fresh empty workflow (no outputs)
    const tabBSnapshot = store.snapshotOutputs()
    expect(Object.keys(tabBSnapshot)).toHaveLength(0)

    // --- Switch back to Tab A: store Tab B then restore Tab A ---
    store.resetAllOutputsAndPreviews()
    store.restoreOutputs(tabASnapshot)

    // Tab A's outputs should be fully restored
    expect(store.nodeOutputs['1']).toStrictEqual(outputA1)
    expect(store.nodeOutputs['3']).toStrictEqual(outputA2)
    expect(app.nodeOutputs['1']).toStrictEqual(outputA1)
    expect(app.nodeOutputs['3']).toStrictEqual(outputA2)

    // New execution should still work after restore
    const newOutput = createMockOutputs([{ filename: 'new.png' }])
    store.setNodeOutputsByExecutionId(
      createNodeExecutionId([toNodeId(5)]),
      newOutput,
    )
    expect(store.nodeOutputs['5']).toStrictEqual(newOutput)
  })

  it('should keep tab outputs independent across multiple switches', () => {
    const store = useNodeOutputStore()

    // Tab A: execute
    const outputA = createMockOutputs([{ filename: 'tab_a.png' }])
    store.setNodeOutputsByExecutionId(
      createNodeExecutionId([toNodeId(1)]),
      outputA,
    )
    const snapshotA = store.snapshotOutputs()

    // Switch to Tab B
    store.resetAllOutputsAndPreviews()
    const outputB = createMockOutputs([{ filename: 'tab_b.png' }])
    store.setNodeOutputsByExecutionId(
      createNodeExecutionId([toNodeId(1)]),
      outputB,
    )
    const snapshotB = store.snapshotOutputs()

    // Switch back to Tab A
    store.resetAllOutputsAndPreviews()
    store.restoreOutputs(snapshotA)

    expect(store.nodeOutputs['1']?.images?.[0]?.filename).toBe('tab_a.png')

    // Switch back to Tab B
    const snapshotA2 = store.snapshotOutputs()
    store.resetAllOutputsAndPreviews()
    store.restoreOutputs(snapshotB)

    expect(store.nodeOutputs['1']?.images?.[0]?.filename).toBe('tab_b.png')

    // And back to Tab A again - still correct
    store.resetAllOutputsAndPreviews()
    store.restoreOutputs(snapshotA2)

    expect(store.nodeOutputs['1']?.images?.[0]?.filename).toBe('tab_a.png')
  })

  it('measures a finished Run image exposed after switching back to its tab', () => {
    const store = useNodeOutputStore()
    const emit = vi.fn()
    const promptId = 'snapshot-run'
    const attempt = runImageOutput.start('cloud', emit)
    onTestFinished(() => runImageOutput.observeFailure(promptId, 'cancelled'))
    const output = createMockOutputs([
      { filename: 'saved.png', subfolder: '', type: 'output' },
    ])
    const node = createMockNode({ id: 5, comfyClass: 'SaveImage' })
    attempt.beginSubmission(['5'])
    attempt.accept(promptId)
    runImageOutput.recordCachedNodes(promptId, [])
    runImageOutput.recordOutput(promptId, 5, output)
    store.setNodeOutputsByExecutionId(createNodeExecutionId([node.id]), output)
    runImageOutput.observeExecutionCompleted(promptId)

    const snapshot = store.snapshotOutputs()
    store.resetAllOutputsAndPreviews()
    const unrelated = createMockOutputs([
      { filename: 'saved.png', subfolder: '', type: 'output' },
    ])
    store.setNodeOutputsByExecutionId(
      createNodeExecutionId([node.id]),
      unrelated,
    )
    const otherTabImage = store.getNodeOutputItems(node).at(0)
    assert.isDefined(otherTabImage)
    runImageOutput.observeVisibleImage(otherTabImage)
    expect(emit).not.toHaveBeenCalled()

    store.resetAllOutputsAndPreviews()
    store.restoreOutputs(snapshot)
    const restoredImage = store.getNodeOutputItems(node).at(0)
    const mirroredImage = app.nodeOutputs['5']?.images?.at(0)
    assert.isDefined(restoredImage)
    assert.isDefined(mirroredImage)
    expect(runImageOutput.hasTrackedImage(mirroredImage)).toBe(true)
    runImageOutput.observeVisibleImage(restoredImage)

    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({ outcome: 'visible' }),
    )
  })

  it('should return a deep clone from snapshotOutputs', () => {
    const store = useNodeOutputStore()

    const output = createMockOutputs([{ filename: 'a.png' }])
    store.setNodeOutputsByExecutionId(
      createNodeExecutionId([toNodeId(1)]),
      output,
    )

    const snapshot = store.snapshotOutputs()

    // Mutate the snapshot
    snapshot['1'].images![0].filename = 'mutated.png'
    snapshot['99'] = createMockOutputs([{ filename: 'new.png' }])

    // Store should be unchanged
    expect(store.nodeOutputs['1']?.images?.[0]?.filename).toBe('a.png')
    expect(app.nodeOutputs['1']?.images?.[0]?.filename).toBe('a.png')
    expect(store.nodeOutputs['99']).toBeUndefined()
  })
})

describe('nodeOutputStore resetAllOutputsAndPreviews', () => {
  beforeEach(() => {
    app.nodeOutputs = {}
    app.nodePreviewImages = {}
  })

  it('should clear all outputs and previews for multiple nodes', () => {
    const store = useNodeOutputStore()

    store.setNodeOutputsByExecutionId(
      createNodeExecutionId([toNodeId(1)]),
      createMockOutputs([{ filename: 'a.png' }]),
    )
    store.setNodeOutputsByExecutionId(
      createNodeExecutionId([toNodeId(2)]),
      createMockOutputs([{ filename: 'b.png' }]),
    )
    store.setNodeOutputsByExecutionId(
      createNodeExecutionId([toNodeId(3)]),
      createMockOutputs([{ filename: 'c.png', type: 'input' }]),
    )

    expect(Object.keys(store.nodeOutputs)).toHaveLength(3)
    expect(Object.keys(app.nodeOutputs)).toHaveLength(3)

    store.resetAllOutputsAndPreviews()

    expect(Object.keys(store.nodeOutputs)).toHaveLength(0)
    expect(Object.keys(app.nodeOutputs)).toHaveLength(0)
    expect(Object.keys(app.nodePreviewImages)).toHaveLength(0)
  })
})

describe('nodeOutputStore restoreOutputs + execution interaction', () => {
  beforeEach(() => {
    app.nodeOutputs = {}
    app.nodePreviewImages = {}
  })

  it('should allow execution to update outputs after restore', () => {
    const store = useNodeOutputStore()

    // Simulate tab restore with existing input preview
    const inputOutput = createMockOutputs([
      { filename: 'uploaded.png', subfolder: '', type: 'input' },
    ])
    const savedOutputs: Record<string, ExecutedWsMessage['output']> = {
      '3': inputOutput,
    }
    store.restoreOutputs(savedOutputs)

    expect(store.nodeOutputs['3']).toStrictEqual(inputOutput)

    // Simulate execution sending new output for a different node
    const execOutput = createMockOutputs([
      { filename: 'ComfyUI_00001.png', subfolder: '', type: 'temp' },
    ])
    store.setNodeOutputsByExecutionId(
      createNodeExecutionId([toNodeId(4)]),
      execOutput,
    )

    // Both should be present
    expect(store.nodeOutputs['3']).toStrictEqual(inputOutput)
    expect(store.nodeOutputs['4']).toStrictEqual(execOutput)
    expect(app.nodeOutputs['3']).toStrictEqual(inputOutput)
    expect(app.nodeOutputs['4']).toStrictEqual(execOutput)
  })

  it('should replace a restored input preview when execution sends images for the same node', () => {
    const store = useNodeOutputStore()

    const inputOutput = createMockOutputs([
      { filename: 'uploaded.png', subfolder: '', type: 'input' },
    ])
    store.restoreOutputs({ '3': inputOutput })

    const execOutput = createMockOutputs([
      { filename: 'result.png', subfolder: '', type: 'temp' },
    ])
    store.setNodeOutputsByExecutionId(
      createNodeExecutionId([toNodeId(3)]),
      execOutput,
    )

    expect(store.nodeOutputs['3']).toStrictEqual(execOutput)
    expect(app.nodeOutputs['3']).toStrictEqual(execOutput)
  })
})

describe('nodeOutputStore merge mode interactions', () => {
  beforeEach(() => {
    app.nodeOutputs = {}
    app.nodePreviewImages = {}
  })

  it('should merge new images with existing input preview images', () => {
    const store = useNodeOutputStore()

    // Set initial input preview
    const inputOutput = createMockOutputs([
      { filename: 'uploaded.png', subfolder: '', type: 'input' },
    ])
    store.setNodeOutputsByExecutionId(
      createNodeExecutionId([toNodeId(3)]),
      inputOutput,
    )

    // Merge new execution images
    const execOutput = createMockOutputs([
      { filename: 'result.png', subfolder: '', type: 'temp' },
    ])
    store.setNodeOutputsByExecutionId(
      createNodeExecutionId([toNodeId(3)]),
      execOutput,
      {
        merge: true,
      },
    )

    // Should have both images concatenated
    expect(store.nodeOutputs['3']?.images).toHaveLength(2)
    expect(app.nodeOutputs['3']?.images).toHaveLength(2)
    expect(store.nodeOutputs['3']?.images?.[0]?.filename).toBe('uploaded.png')
    expect(store.nodeOutputs['3']?.images?.[1]?.filename).toBe('result.png')
  })

  it('should not duplicate when merge is called with empty images array', () => {
    const store = useNodeOutputStore()

    // Set initial input preview
    const inputOutput = createMockOutputs([
      { filename: 'uploaded.png', subfolder: '', type: 'input' },
    ])
    store.setNodeOutputsByExecutionId(
      createNodeExecutionId([toNodeId(3)]),
      inputOutput,
    )

    // Merge with empty images — the input-preview guard (lines 166-177)
    // copies existing input images into the incoming outputs before the
    // merge concat runs, resulting in duplication.
    const emptyOutput = createMockOutputs([])
    store.setNodeOutputsByExecutionId(
      createNodeExecutionId([toNodeId(3)]),
      emptyOutput,
      {
        merge: true,
      },
    )

    expect(store.nodeOutputs['3']?.images).toHaveLength(2)
    expect(store.nodeOutputs['3']?.images?.[0]?.filename).toBe('uploaded.png')
    expect(store.nodeOutputs['3']?.images?.[1]?.filename).toBe('uploaded.png')
  })
})

describe('nodeOutputStore image url cache busting', () => {
  beforeEach(() => {
    app.nodeOutputs = {}
    app.nodePreviewImages = {}
    let calls = 0
    vi.mocked(app.getRandParam).mockImplementation(() => `&rand=${calls++}`)
  })

  it.for(['blob:original-image', 'https://example.com/original.png'])(
    'preserves explicit original and preview URLs for %s',
    (url) => {
      const store = useNodeOutputStore()
      const node = createMockNode({ id: 7 })
      const image = {
        filename: 'original.png',
        url,
        previewUrl: 'blob:preview-image',
      }
      store.nodeOutputs['7'] = { images: [image] }

      expect(store.getNodeOutputItems(node)).toEqual([
        expect.objectContaining({ url, previewUrl: 'blob:preview-image' }),
      ])
    },
  )

  it.for([
    { bucket: 'video', filename: 'movie.webm', url: 'blob:movie' },
    {
      bucket: 'audio',
      filename: 'sound.flac',
      url: 'https://example.com/sound.flac',
    },
  ])(
    'uses an explicit $bucket URL without a separate preview',
    ({ bucket, filename, url }) => {
      const store = useNodeOutputStore()
      const node = createMockNode({ id: 7 })
      store.nodeOutputs['7'] = { [bucket]: [{ filename, url }] }

      expect(store.getNodeOutputItems(node)).toEqual([
        expect.objectContaining({ url, previewUrl: url }),
      ])
    },
  )

  it('reuses one url for the same outputs and a fresh one for new outputs', () => {
    const store = useNodeOutputStore()
    const node = createMockNode({ id: 7 })

    store.setNodeOutputs(node, 'same-name.png')
    const first = store.getNodeImageUrls(node)
    const firstItems = store.getNodeOutputItems(node)
    const again = store.getNodeImageUrls(node)
    const againItems = store.getNodeOutputItems(node)
    store.setNodeOutputs(node, 'same-name.png')
    const afterReload = store.getNodeImageUrls(node)
    const afterItems = store.getNodeOutputItems(node)

    expect(again).toEqual(first)
    expect(afterReload).not.toEqual(first)
    expect(againItems).toEqual(firstItems)
    expect(
      firstItems.map((item) =>
        new URL(
          resultItemPreviewUrl(item),
          window.location.origin,
        ).searchParams.get('rand'),
      ),
    ).toEqual(['0'])
    expect(
      afterItems.map((item) =>
        new URL(
          resultItemPreviewUrl(item),
          window.location.origin,
        ).searchParams.get('rand'),
      ),
    ).toEqual(['1'])
    expect(
      afterItems.map((item) => resultItemPreviewUrl(item, { fullRes: true })),
    ).not.toEqual(
      firstItems.map((item) => resultItemPreviewUrl(item, { fullRes: true })),
    )
  })
})

describe('nodeOutputStore setNodeOutputs (widget path)', () => {
  beforeEach(() => {
    app.nodeOutputs = {}
    app.nodePreviewImages = {}
  })

  it('should return early for empty string filename', () => {
    const store = useNodeOutputStore()
    const node = createMockNode({ id: 5 })

    store.setNodeOutputs(node, '')

    expect(store.nodeOutputs['5']).toBeUndefined()
    expect(app.nodeOutputs['5']).toBeUndefined()
  })

  it('should return early for null node', () => {
    const store = useNodeOutputStore()

    store.setNodeOutputs(fromAny<LGraphNode, unknown>(null), 'test.png')

    expect(Object.keys(store.nodeOutputs)).toHaveLength(0)
  })

  it('should set outputs for valid string filename', () => {
    const store = useNodeOutputStore()
    const node = createMockNode({ id: 5 })

    store.setNodeOutputs(node, 'test.png')

    expect(store.nodeOutputs['5']).toBeDefined()
    expect(store.nodeOutputs['5']?.images).toHaveLength(1)
    expect(store.nodeOutputs['5']?.images?.[0]?.filename).toBe('test.png')
    expect(store.nodeOutputs['5']?.images?.[0]?.type).toBe('input')
  })

  it('previews an annotated widget value from its own directory', () => {
    const store = useNodeOutputStore()
    const node = createMockNode({ id: 5, comfyClass: 'LoadImage' })

    store.setNodeOutputs(node, 'nested/preview.png [temp]', {
      isAnimated: true,
    })

    expect(store.nodeOutputs['5']?.images?.[0]).toMatchObject({
      filename: 'preview.png [temp]',
      subfolder: 'nested',
      type: 'input',
    })
    const previewUrl = new URL(
      store.getNodeImageUrls(node)?.[0] ?? '',
      window.location.origin,
    )
    expect(store.nodeOutputs['5']?.animated).toEqual([true])
    expect(previewUrl.searchParams.get('filename')).toBe('preview.png')
    expect(previewUrl.searchParams.get('subfolder')).toBe('nested')
    expect(previewUrl.searchParams.get('type')).toBe('temp')
  })

  it('leaves node images unchanged for preview change detection', () => {
    const store = useNodeOutputStore()
    const images = [{ filename: 'previous.png' }]
    const node = createMockNode({ id: 5, images })

    store.setNodeOutputs(node, 'test.png')

    expect(node.images).toBe(images)
    expect(node.images).not.toBe(store.nodeOutputs['5']?.images)
  })

  it.for([
    {
      value: 'sky.exr',
      preview: { filename: 'sky.exr', subfolder: '', type: 'input' as const },
    },
    {
      value: 'renders/sky.exr [output]',
      preview: {
        filename: 'sky.exr',
        subfolder: 'renders',
        type: 'output' as const,
      },
    },
  ])(
    'keeps the resolved preview of $value when the widget path writes it again',
    ({ value, preview }) => {
      const store = useNodeOutputStore()
      const node = createMockNode({ id: 5 })
      const resolved = { ...preview, preview_id: 'preview-1' }
      store.nodeOutputs['5'] = { images: [resolved] }

      store.setNodeOutputs(node, value)

      expect(store.nodeOutputs['5']?.images).toEqual([resolved])
      expect(app.nodeOutputs['5']?.images).toEqual([resolved])
    },
  )

  it('replaces a resolved preview when the widget path writes another value', () => {
    const store = useNodeOutputStore()
    const node = createMockNode({ id: 5 })
    store.nodeOutputs['5'] = {
      images: [
        { filename: 'sky.exr', subfolder: '', type: 'output', preview_id: 'p' },
      ],
    }

    store.setNodeOutputs(node, 'other.exr [output]')

    const previewUrl = new URL(
      store.getNodeImageUrls(node)?.[0] ?? '',
      window.location.origin,
    )
    expect(store.nodeOutputs['5']?.images).toHaveLength(1)
    expect(store.nodeOutputs['5']?.images?.[0]?.preview_id).toBeUndefined()
    expect(previewUrl.searchParams.get('filename')).toBe('other.exr')
    expect(previewUrl.searchParams.get('type')).toBe('output')
  })

  it('should skip empty array of filenames after createOutputs', () => {
    const store = useNodeOutputStore()
    const node = createMockNode({ id: 5 })

    store.setNodeOutputs(node, [])

    expect(store.nodeOutputs['5']).toBeUndefined()
    expect(app.nodeOutputs['5']).toBeUndefined()
  })
})

describe('nodeOutputStore syncLegacyNodeImgs', () => {
  beforeEach(() => {
    LiteGraph.vueNodesMode = false
  })

  it('should not sync when vueNodesMode is disabled', () => {
    const store = useNodeOutputStore()
    const mockNode = createMockNode({ id: 1 })
    const mockImg = document.createElement('img')

    vi.mocked(litegraphUtil.resolveNode).mockReturnValue(mockNode)

    store.syncLegacyNodeImgs(toNodeId(1), mockImg, 0)

    expect(mockNode.imgs).toBeUndefined()
    expect(mockNode.imageIndex).toBeUndefined()
  })

  it('should sync node.imgs when vueNodesMode is enabled', () => {
    LiteGraph.vueNodesMode = true
    const store = useNodeOutputStore()
    const mockNode = createMockNode({ id: 1 })
    const mockImg = document.createElement('img')

    vi.mocked(litegraphUtil.resolveNode).mockReturnValue(mockNode)

    store.syncLegacyNodeImgs(toNodeId(1), mockImg, 0)

    expect(mockNode.imgs).toEqual([mockImg])
    expect(mockNode.imageIndex).toBe(0)
  })

  it('should sync with correct activeIndex', () => {
    LiteGraph.vueNodesMode = true
    const store = useNodeOutputStore()
    const mockNode = createMockNode({ id: 42 })
    const mockImg = document.createElement('img')

    vi.mocked(litegraphUtil.resolveNode).mockReturnValue(mockNode)

    store.syncLegacyNodeImgs(toNodeId(42), mockImg, 3)

    expect(mockNode.imgs).toEqual([mockImg])
    expect(mockNode.imageIndex).toBe(3)
  })

  it('should handle string nodeId', () => {
    LiteGraph.vueNodesMode = true
    const store = useNodeOutputStore()
    const mockNode = createMockNode({ id: 123 })
    const mockImg = document.createElement('img')

    vi.mocked(litegraphUtil.resolveNode).mockReturnValue(mockNode)

    store.syncLegacyNodeImgs(toNodeId('123'), mockImg, 0)

    expect(litegraphUtil.resolveNode).toHaveBeenCalledWith('123')
    expect(mockNode.imgs).toEqual([mockImg])
  })

  it('should not throw when node is not found', () => {
    LiteGraph.vueNodesMode = true
    const store = useNodeOutputStore()
    const mockImg = document.createElement('img')

    vi.mocked(litegraphUtil.resolveNode).mockReturnValue(undefined)

    expect(() =>
      store.syncLegacyNodeImgs(toNodeId(999), mockImg, 0),
    ).not.toThrow()
  })

  it('should default activeIndex to 0', () => {
    LiteGraph.vueNodesMode = true
    const store = useNodeOutputStore()
    const mockNode = createMockNode({ id: 1 })
    const mockImg = document.createElement('img')

    vi.mocked(litegraphUtil.resolveNode).mockReturnValue(mockNode)

    store.syncLegacyNodeImgs(toNodeId(1), mockImg)

    expect(mockNode.imageIndex).toBe(0)
  })

  it('should sync node.imgs when node is inside a subgraph', () => {
    LiteGraph.vueNodesMode = true
    const store = useNodeOutputStore()
    const mockNode = createMockNode({ id: 5 })
    const mockImg = document.createElement('img')

    vi.mocked(litegraphUtil.resolveNode).mockReturnValue(mockNode)

    store.syncLegacyNodeImgs(toNodeId(5), mockImg, 0)

    expect(mockNode.imgs).toEqual([mockImg])
    expect(mockNode.imageIndex).toBe(0)
  })
})
