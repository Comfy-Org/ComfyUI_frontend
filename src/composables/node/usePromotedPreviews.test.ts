import { toNodeId } from '@comfyorg/graph-model/nodeId'
import {
  createNodeExecutionId,
  createNodeLocatorId,
  tryNormalizeNodeExecutionId,
} from '@comfyorg/graph-model/nodeIdentification'
import { assert, describe, expect, it, vi } from 'vitest'

import { CANVAS_IMAGE_PREVIEW_WIDGET } from '@/core/graph/subgraph/preview/mediaPreviewName'
import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import {
  createTestRootGraph,
  createTestSubgraph,
  createTestSubgraphNode,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { app } from '@/scripts/app'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'
import {
  getPreviewExposureHostLocator,
  usePreviewExposureStore,
} from '@/stores/previewExposureStore'
import { setPreviewDisplay } from '@/systems/nodePreviewSystem'
import type { PreviewDisplay } from '@/systems/nodePreviewSystem'

import { usePromotedPreviews } from './usePromotedPreviews'

vi.mock(import('@/scripts/app'))

function createSetup() {
  const subgraph = createTestSubgraph()
  const subgraphNode = createTestSubgraphNode(subgraph)
  return { subgraph, subgraphNode }
}

function addInteriorNode(
  setup: ReturnType<typeof createSetup>,
  options: {
    id: number
    previewMediaType?: 'image' | 'video' | 'audio' | 'model'
  } = { id: 10 },
): LGraphNode {
  const node = new LGraphNode('test')
  node.id = toNodeId(options.id)
  if (options.previewMediaType) {
    node.previewMediaType = options.previewMediaType
  }
  setup.subgraph.add(node)
  return node
}

function seedOutputs(
  subgraphId: string,
  nodeIds: Array<number | string>,
  filename = 'output.png',
) {
  const store = useNodeOutputStore()
  for (const nodeId of nodeIds) {
    const locatorId = createNodeLocatorId(subgraphId, toNodeId(nodeId))
    store.setOutputsByLocatorId(locatorId, {
      images: [{ filename }],
    })
  }
}

function outputItems(...filenames: string[]) {
  return filenames.map((filename) => expect.objectContaining({ filename }))
}

function seedPreviewImages(
  subgraphId: string,
  entries: Array<{ nodeId: number | string; urls: string[] }>,
) {
  const store = useNodeOutputStore()
  for (const { nodeId, urls } of entries) {
    const locatorId = createNodeLocatorId(subgraphId, toNodeId(nodeId))
    store.setNodePreviewsByLocatorId(locatorId, urls)
  }
}

function exposePreview(
  setup: ReturnType<typeof createSetup>,
  sourceNodeId: string,
  sourcePreviewName = CANVAS_IMAGE_PREVIEW_WIDGET,
) {
  const hostLocator = getPreviewExposureHostLocator(setup.subgraphNode)
  expect(hostLocator).not.toBeNull()
  if (!hostLocator) return
  usePreviewExposureStore().addExposure(
    setup.subgraphNode.rootGraph.id,
    hostLocator,
    { sourceNodeId, sourcePreviewName },
  )
}

interface ArrangeOptions {
  id?: number
  previewMediaType?: 'image' | 'video' | 'audio' | 'model'
  filename?: string
}

function arrangePromotedPreview(options: ArrangeOptions = {}) {
  const { id = 10, previewMediaType, filename = 'output.png' } = options
  const setup = createSetup()
  addInteriorNode(setup, { id, previewMediaType })
  exposePreview(setup, String(id))
  seedOutputs(setup.subgraph.id, [id], filename)
  return { setup, items: outputItems(filename) }
}

describe(usePromotedPreviews, () => {
  it('returns empty array for non-SubgraphNode', () => {
    const node = new LGraphNode('test')
    const { promotedPreviews } = usePromotedPreviews(() => node)
    expect(promotedPreviews.value).toEqual([])
  })

  it('returns empty array for null node', () => {
    const { promotedPreviews } = usePromotedPreviews(() => null)
    expect(promotedPreviews.value).toEqual([])
  })

  it('returns empty array (does not throw) when SubgraphNode is detached', () => {
    const setup = createSetup()
    const parentGraph = setup.subgraphNode.graph!
    parentGraph.add(setup.subgraphNode)
    parentGraph.remove(setup.subgraphNode)

    expect(setup.subgraphNode.graph).toBeNull()
    const { promotedPreviews } = usePromotedPreviews(() => setup.subgraphNode)
    expect(() => promotedPreviews.value).not.toThrow()
    expect(promotedPreviews.value).toEqual([])
  })

  it('returns empty array when no $$ promotions exist', () => {
    const setup = createSetup()
    addInteriorNode(setup, { id: 10 })

    const { promotedPreviews } = usePromotedPreviews(() => setup.subgraphNode)
    expect(promotedPreviews.value).toEqual([])
  })

  it('returns image preview for promoted $$ widget with outputs', () => {
    const { setup, items } = arrangePromotedPreview({
      previewMediaType: 'image',
    })

    const { promotedPreviews } = usePromotedPreviews(() => setup.subgraphNode)
    expect(promotedPreviews.value).toEqual([
      {
        name: CANVAS_IMAGE_PREVIEW_WIDGET,
        sourceNodeId: '10',
        sourceExecutionId: '1:10',
        sourceWidgetName: CANVAS_IMAGE_PREVIEW_WIDGET,
        parts: [{ kind: 'media', type: 'image', items }],
      },
    ])
  })

  it('reads the instance preview of an inserted interior node with a colon-bearing ID', () => {
    const rootGraph = createTestRootGraph()
    const subgraph = createTestSubgraph({ rootGraph })
    const host = createTestSubgraphNode(subgraph, { id: 11 })
    rootGraph.add(host)
    const interior = new LGraphNode('test')
    interior.id = toNodeId('insert:op:root:node:10')
    subgraph.add(interior)
    exposePreview({ subgraph, subgraphNode: host }, interior.id)
    Object.assign(app, { rootGraph })
    const executionId = tryNormalizeNodeExecutionId('11:insert:op:root:node:10')
    assert.exists(executionId)
    useNodeOutputStore().setNodePreviewsByExecutionId(executionId, [
      'blob:inserted',
    ])

    expect(usePromotedPreviews(() => host).promotedPreviews.value).toEqual([
      {
        name: CANVAS_IMAGE_PREVIEW_WIDGET,
        sourceNodeId: 'insert:op:root:node:10',
        sourceExecutionId: '11:insert:op:root:node:10',
        sourceWidgetName: CANVAS_IMAGE_PREVIEW_WIDGET,
        parts: [
          {
            kind: 'live',
            source: '11:insert:op:root:node:10',
            url: 'blob:inserted',
          },
        ],
      },
    ])
  })

  it.for<{ chosen: PreviewDisplay; previews: number }>([
    { chosen: 'auto', previews: 1 },
    { chosen: 'shown', previews: 1 },
    { chosen: 'hidden', previews: 0 },
  ])(
    'shows $previews previews on a host whose extension hides output images when the user chose $chosen',
    ({ chosen, previews }) => {
      const { setup } = arrangePromotedPreview()
      setup.subgraphNode.hideOutputImages = true
      setPreviewDisplay(setup.subgraphNode, chosen)

      const { promotedPreviews } = usePromotedPreviews(() => setup.subgraphNode)
      expect(promotedPreviews.value).toHaveLength(previews)
    },
  )

  it('returns video type when interior node has video previewMediaType', () => {
    const { setup } = arrangePromotedPreview({
      previewMediaType: 'video',
      filename: 'output.webm',
    })

    const { promotedPreviews } = usePromotedPreviews(() => setup.subgraphNode)
    expect(promotedPreviews.value[0].parts).toEqual([
      expect.objectContaining({ kind: 'media', type: 'video' }),
    ])
  })

  it.for([
    { bucket: 'video', filename: 'output.webm', expected: 'video' },
    { bucket: 'audio', filename: 'output.flac', expected: 'audio' },
  ])(
    'infers promoted $expected output without a node media hint',
    ({ bucket, filename, expected }) => {
      const setup = createSetup()
      addInteriorNode(setup)
      exposePreview(setup, '10')
      useNodeOutputStore().setOutputsByLocatorId(
        createNodeLocatorId(setup.subgraph.id, toNodeId(10)),
        { [bucket]: [{ filename }] },
      )

      const { promotedPreviews } = usePromotedPreviews(() => setup.subgraphNode)

      expect(promotedPreviews.value).toEqual([
        expect.objectContaining({
          parts: [
            { kind: 'media', type: expected, items: outputItems(filename) },
          ],
        }),
      ])
    },
  )

  it('defaults preview type to image when previewMediaType is unset', () => {
    const { setup, items } = arrangePromotedPreview()

    const { promotedPreviews } = usePromotedPreviews(() => setup.subgraphNode)
    expect(promotedPreviews.value).toEqual([
      expect.objectContaining({
        parts: [{ kind: 'media', type: 'image', items }],
      }),
    ])
  })

  it('names each promoted preview by its exposure, not its shared leaf name', () => {
    const setup = createSetup()
    addInteriorNode(setup, { id: 10, previewMediaType: 'image' })
    addInteriorNode(setup, { id: 20, previewMediaType: 'image' })
    exposePreview(setup, '10')
    exposePreview(setup, '20')

    seedOutputs(setup.subgraph.id, [10], 'a.png')
    seedOutputs(setup.subgraph.id, [20], 'b.png')

    const { promotedPreviews } = usePromotedPreviews(() => setup.subgraphNode)
    expect(promotedPreviews.value).toEqual([
      expect.objectContaining({
        name: CANVAS_IMAGE_PREVIEW_WIDGET,
        sourceWidgetName: CANVAS_IMAGE_PREVIEW_WIDGET,
        parts: [{ kind: 'media', type: 'image', items: outputItems('a.png') }],
      }),
      expect.objectContaining({
        name: `${CANVAS_IMAGE_PREVIEW_WIDGET}_1`,
        sourceWidgetName: CANVAS_IMAGE_PREVIEW_WIDGET,
        parts: [{ kind: 'media', type: 'image', items: outputItems('b.png') }],
      }),
    ])
  })

  it('returns preview when only nodePreviewImages exist (e.g. GLSL live preview)', () => {
    const setup = createSetup()
    addInteriorNode(setup, { id: 10, previewMediaType: 'image' })
    exposePreview(setup, '10')

    const blobUrl = 'blob:http://localhost/glsl-preview'
    seedPreviewImages(setup.subgraph.id, [
      { nodeId: toNodeId(10), urls: [blobUrl] },
    ])

    const { promotedPreviews } = usePromotedPreviews(() => setup.subgraphNode)
    expect(promotedPreviews.value).toEqual([
      {
        name: CANVAS_IMAGE_PREVIEW_WIDGET,
        sourceNodeId: '10',
        sourceExecutionId: '1:10',
        sourceWidgetName: CANVAS_IMAGE_PREVIEW_WIDGET,
        parts: [{ kind: 'live', source: expect.any(String), url: blobUrl }],
      },
    ])
  })

  it('prefers the live preview over saved outputs of the same node', () => {
    const { setup } = arrangePromotedPreview({ previewMediaType: 'image' })
    const blobUrl = 'blob:http://localhost/live'
    seedPreviewImages(setup.subgraph.id, [
      { nodeId: toNodeId(10), urls: ['blob:http://localhost/stale', blobUrl] },
    ])

    const { promotedPreviews } = usePromotedPreviews(() => setup.subgraphNode)
    expect(promotedPreviews.value).toEqual([
      expect.objectContaining({
        parts: [{ kind: 'live', source: expect.any(String), url: blobUrl }],
      }),
    ])
  })

  it('recomputes when preview images are populated after first evaluation', () => {
    const setup = createSetup()
    addInteriorNode(setup, { id: 10, previewMediaType: 'image' })
    exposePreview(setup, '10')

    const { promotedPreviews } = usePromotedPreviews(() => setup.subgraphNode)
    expect(promotedPreviews.value).toEqual([])

    const blobUrl = 'blob:http://localhost/glsl-preview'
    seedPreviewImages(setup.subgraph.id, [
      { nodeId: toNodeId(10), urls: [blobUrl] },
    ])

    expect(promotedPreviews.value).toEqual([
      {
        name: CANVAS_IMAGE_PREVIEW_WIDGET,
        sourceNodeId: '10',
        sourceExecutionId: '1:10',
        sourceWidgetName: CANVAS_IMAGE_PREVIEW_WIDGET,
        parts: [{ kind: 'live', source: expect.any(String), url: blobUrl }],
      },
    ])
  })

  it('skips interior nodes with no image output', () => {
    const setup = createSetup()
    addInteriorNode(setup, { id: 10 })
    exposePreview(setup, '10')

    const { promotedPreviews } = usePromotedPreviews(() => setup.subgraphNode)
    expect(promotedPreviews.value).toEqual([])
  })

  it('skips missing interior nodes', () => {
    const setup = createSetup()
    exposePreview(setup, '99')

    const { promotedPreviews } = usePromotedPreviews(() => setup.subgraphNode)
    expect(promotedPreviews.value).toEqual([])
  })

  it('renders leaf media exposed through a nested subgraph host', () => {
    const innerSetup = createSetup()
    const leafNode = addInteriorNode(innerSetup, {
      id: 10,
      previewMediaType: 'image',
    })

    const outerSetup = createSetup()
    const innerHost = createTestSubgraphNode(innerSetup.subgraph, { id: 20 })
    outerSetup.subgraph.add(innerHost)

    const store = usePreviewExposureStore()
    const innerHostLocator = getPreviewExposureHostLocator(innerHost)
    const outerHostLocator = getPreviewExposureHostLocator(
      outerSetup.subgraphNode,
    )
    expect(innerHostLocator).not.toBeNull()
    expect(outerHostLocator).not.toBeNull()
    if (!innerHostLocator || !outerHostLocator) return
    store.addExposure(outerSetup.subgraphNode.rootGraph.id, innerHostLocator, {
      sourceNodeId: String(leafNode.id),
      sourcePreviewName: CANVAS_IMAGE_PREVIEW_WIDGET,
    })
    store.addExposure(outerSetup.subgraphNode.rootGraph.id, outerHostLocator, {
      sourceNodeId: String(innerHost.id),
      sourcePreviewName: CANVAS_IMAGE_PREVIEW_WIDGET,
    })

    seedOutputs(innerSetup.subgraph.id, [leafNode.id], 'leaf.png')

    const { promotedPreviews } = usePromotedPreviews(
      () => outerSetup.subgraphNode,
    )
    expect(promotedPreviews.value).toEqual([
      {
        name: CANVAS_IMAGE_PREVIEW_WIDGET,
        sourceNodeId: '10',
        sourceExecutionId: '1:20:10',
        sourceWidgetName: CANVAS_IMAGE_PREVIEW_WIDGET,
        parts: [
          { kind: 'media', type: 'image', items: outputItems('leaf.png') },
        ],
      },
    ])
  })

  describe('two instances of one subgraph definition', () => {
    function arrangeTwoNestedInstances() {
      const rootGraph = createTestRootGraph()
      const innerDefinition = createTestSubgraph({ rootGraph })
      const leafNode = new LGraphNode('test')
      leafNode.id = toNodeId(10)
      leafNode.previewMediaType = 'image'
      innerDefinition.add(leafNode)

      const outerDefinition = createTestSubgraph({ rootGraph })
      const innerHost = createTestSubgraphNode(innerDefinition, {
        id: 20,
        parentGraph: outerDefinition,
      })
      outerDefinition.add(innerHost)

      const [firstHost, secondHost] = [11, 12].map((id) => {
        const host = createTestSubgraphNode(outerDefinition, { id })
        rootGraph.add(host)
        return host
      })
      Object.assign(app, { rootGraph })

      const exposures = usePreviewExposureStore()
      const preview = { sourcePreviewName: CANVAS_IMAGE_PREVIEW_WIDGET }
      for (const host of [firstHost, secondHost]) {
        const hostLocator = getPreviewExposureHostLocator(host)
        assert.exists(hostLocator)
        exposures.addExposure(rootGraph.id, hostLocator, {
          ...preview,
          sourceNodeId: String(innerHost.id),
        })
      }
      const nestedLocator = getPreviewExposureHostLocator(innerHost)
      assert.exists(nestedLocator)
      exposures.addExposure(rootGraph.id, nestedLocator, {
        ...preview,
        sourceNodeId: String(leafNode.id),
      })

      return { firstHost, secondHost }
    }

    function leafExecutionId(hostId: number) {
      return createNodeExecutionId([
        toNodeId(hostId),
        toNodeId(20),
        toNodeId(10),
      ])
    }

    it('shows each instance its own live preview', () => {
      const { firstHost, secondHost } = arrangeTwoNestedInstances()
      const outputStore = useNodeOutputStore()
      outputStore.setNodePreviewsByExecutionId(leafExecutionId(11), [
        'blob:first',
      ])
      outputStore.setNodePreviewsByExecutionId(leafExecutionId(12), [
        'blob:second',
      ])

      expect(
        usePromotedPreviews(() => firstHost).promotedPreviews.value,
      ).toEqual([
        {
          name: CANVAS_IMAGE_PREVIEW_WIDGET,
          sourceNodeId: '10',
          sourceExecutionId: '11:20:10',
          sourceWidgetName: CANVAS_IMAGE_PREVIEW_WIDGET,
          parts: [
            { kind: 'live', source: expect.any(String), url: 'blob:first' },
          ],
        },
      ])
      expect(
        usePromotedPreviews(() => secondHost).promotedPreviews.value,
      ).toEqual([
        {
          name: CANVAS_IMAGE_PREVIEW_WIDGET,
          sourceNodeId: '10',
          sourceExecutionId: '12:20:10',
          sourceWidgetName: CANVAS_IMAGE_PREVIEW_WIDGET,
          parts: [
            { kind: 'live', source: expect.any(String), url: 'blob:second' },
          ],
        },
      ])
    })

    it('shows nothing on an instance that has not run while another has', () => {
      const { firstHost, secondHost } = arrangeTwoNestedInstances()
      useNodeOutputStore().setNodeOutputsByExecutionId(leafExecutionId(11), {
        images: [{ filename: 'first.png' }],
      })

      expect(
        usePromotedPreviews(() => firstHost).promotedPreviews.value,
      ).toEqual([
        expect.objectContaining({
          parts: [
            { kind: 'media', type: 'image', items: outputItems('first.png') },
          ],
        }),
      ])
      expect(
        usePromotedPreviews(() => secondHost).promotedPreviews.value,
      ).toEqual([])
    })
  })
})
