import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import {
  createNodeExecutionId,
  tryNormalizeNodeExecutionId,
} from '@comfyorg/graph-model/nodeIdentification'
import { assert, describe, expect, it, vi } from 'vitest'

import { CANVAS_IMAGE_PREVIEW_WIDGET } from '@/core/graph/subgraph/preview/mediaPreviewName'
import { removePreviewExposure } from '@/core/graph/subgraph/promotionUtils'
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

import {
  activityInside,
  computeNodePreview,
  previewDisplay,
  setPreviewDisplay,
} from './nodePreviewSystem'
import type { PreviewDisplay } from './nodePreviewSystem'

vi.mock(import('@/scripts/app'))

type Sources = Parameters<typeof computeNodePreview>[0]

function item(mediaType: string, filename: string): AugmentedResultItem {
  return { mediaType, filename, nodeId: '7', subfolder: '' }
}

const png = item('images', 'still.png')
const webm = item('video', 'clip.webm')
const flac = item('audio', 'take.flac')
const mp4InImages = item('images', 'legacy.mp4')
const glb = item('3d', 'mesh.glb')
const gif = item('gifs', 'loop.gif')

const unhinted: Sources = {
  source: '7',
  outputs: undefined,
  liveUrls: undefined,
  items: [],
  mediaTypeHint: undefined,
  hasVideoInput: false,
}

const media = (type: string, items: AugmentedResultItem[]) => ({
  kind: 'media',
  type,
  items,
})

describe(computeNodePreview, () => {
  it.for(['input_images', 'background_images', 'a_images', 'b_images'])(
    'does not show saved input copies from %s alongside generated media',
    (bucket) => {
      expect(
        computeNodePreview({
          ...unhinted,
          items: [png, item(bucket, 'input.png'), item(bucket, 'input.mp4')],
        }),
      ).toEqual([media('image', [png])])
    },
  )

  it.for<{ when: string; sources: Partial<Sources>; parts: unknown[] }>([
    {
      when: 'one run saves images and a video',
      sources: { items: [webm, png] },
      parts: [media('image', [png]), media('video', [webm])],
    },
    {
      when: 'a video is saved under the images bucket',
      sources: {
        outputs: { animated: [true], images: [{ filename: 'legacy.mp4' }] },
        items: [mp4InImages],
        mediaTypeHint: 'image',
      },
      parts: [media('video', [mp4InImages])],
    },
    {
      when: 'a video node also lists still images',
      sources: { items: [png, webm], hasVideoInput: true },
      parts: [media('video', [webm])],
    },
    {
      when: 'a hint the rules do not render meets a VIDEO input',
      sources: { items: [png], hasVideoInput: true, mediaTypeHint: 'model' },
      parts: [media('image', [png])],
    },
    {
      when: 'a GIF is saved under the gifs bucket',
      sources: { items: [gif] },
      parts: [media('image', [gif])],
    },
    {
      when: 'an animated GIF has no video item',
      sources: { outputs: { animated: [true], gifs: [gif] }, items: [gif] },
      parts: [media('image', [gif])],
    },
    {
      when: 'audio sits next to images',
      sources: { items: [flac, png] },
      parts: [media('image', [png]), media('audio', [flac])],
    },
    {
      when: 'an output has no registered kind',
      sources: { items: [glb] },
      parts: [],
    },
    {
      when: 'a live frame arrives while earlier outputs exist',
      sources: { items: [png], liveUrls: ['blob:first', 'blob:latest'] },
      parts: [
        { kind: 'live', source: '7', url: 'blob:latest' },
        media('image', [png]),
      ],
    },
  ])('splits parts when $when', ({ sources, parts }) => {
    expect(computeNodePreview({ ...unhinted, ...sources })).toEqual(parts)
  })
})

describe(activityInside, () => {
  function arrangeHostWithSources() {
    const rootGraph = createTestRootGraph()
    const definition = createTestSubgraph({ rootGraph })
    for (const id of [10, 11, 12]) {
      const node = new LGraphNode('Sampler')
      node.id = toNodeId(id)
      definition.add(node)
    }
    const host = createTestSubgraphNode(definition, { id: 5 })
    rootGraph.add(host)
    Object.assign(app, { rootGraph })
    return host
  }

  const executionId = (host: number, ...inner: number[]) =>
    createNodeExecutionId([toNodeId(host), ...inner.map(toNodeId)])

  it('shows one part per interior source running in parallel, in a stable order', () => {
    const host = arrangeHostWithSources()
    const store = useNodeOutputStore()
    store.setNodePreviewsByExecutionId(executionId(5, 12), ['blob:twelve'])
    store.setNodePreviewsByExecutionId(executionId(5, 10), ['blob:ten'])
    store.setNodePreviewsByExecutionId(executionId(5), ['blob:twelve'])

    expect(activityInside(host, new Set())).toEqual([
      { kind: 'live', source: '5:10', url: 'blob:ten' },
      { kind: 'live', source: '5:12', url: 'blob:twelve' },
    ])
  })

  it('leaves out a source an exposed preview already shows', () => {
    const host = arrangeHostWithSources()
    const store = useNodeOutputStore()
    store.setNodePreviewsByExecutionId(executionId(5, 10), ['blob:ten'])
    store.setNodePreviewsByExecutionId(executionId(5, 11), ['blob:eleven'])

    expect(activityInside(host, new Set(['5:10']))).toEqual([
      { kind: 'live', source: '5:11', url: 'blob:eleven' },
    ])
  })

  it('drops the frame of a nested sampler that starts again, though its nested host keeps a copy', () => {
    vi.useFakeTimers()
    const rootGraph = createTestRootGraph()
    const outer = createTestSubgraph({ rootGraph })
    const inner = createTestSubgraph({ rootGraph })
    const sampler = new LGraphNode('Sampler')
    sampler.id = toNodeId(20)
    inner.add(sampler)
    outer.add(createTestSubgraphNode(inner, { id: 10, parentGraph: outer }))
    const host = createTestSubgraphNode(outer, { id: 5 })
    rootGraph.add(host)
    Object.assign(app, { rootGraph })
    const store = useNodeOutputStore()
    store.setNodePreviewsByExecutionId(executionId(5), ['blob:old'])
    store.setNodePreviewsByExecutionId(executionId(5, 10), ['blob:old'])
    store.setNodePreviewsByExecutionId(executionId(5, 10, 20), ['blob:old'])

    store.revokePreviewsByExecutionId(executionId(5, 10, 20))
    vi.runAllTimers()

    expect(activityInside(host, new Set())).toEqual([])
    vi.useRealTimers()
  })

  it('shows the interior frames of a host whose ID contains colons', () => {
    const rootGraph = createTestRootGraph()
    const definition = createTestSubgraph({ rootGraph })
    const sampler = new LGraphNode('Sampler')
    sampler.id = toNodeId(10)
    definition.add(sampler)
    const host = createTestSubgraphNode(definition, {
      id: toNodeId('insert:op:root:node:6'),
    })
    rootGraph.add(host)
    Object.assign(app, { rootGraph })
    const source = tryNormalizeNodeExecutionId('insert:op:root:node:6:10')
    assert(source)
    useNodeOutputStore().setNodePreviewsByExecutionId(source, ['blob:ten'])

    expect(activityInside(host, new Set())).toEqual([
      { kind: 'live', source, url: 'blob:ten' },
    ])
  })

  it('drops the frame of an interior node the user deletes', () => {
    const host = arrangeHostWithSources()
    useNodeOutputStore().setNodePreviewsByExecutionId(executionId(5, 10), [
      'blob:ten',
    ])

    host.subgraph.remove(host.subgraph.nodes[0])

    expect(activityInside(host, new Set())).toEqual([])
  })

  it('shows nothing once the interior frames are gone, even while the host keeps the last one', () => {
    vi.useFakeTimers()
    const host = arrangeHostWithSources()
    const store = useNodeOutputStore()
    store.setNodePreviewsByExecutionId(executionId(5, 10), ['blob:ten'])
    store.setNodePreviewsByExecutionId(executionId(5), ['blob:ten'])

    store.revokePreviewsByExecutionId(executionId(5, 10))
    vi.runAllTimers()

    expect(store.getNodePreviews(host)).toEqual(['blob:ten'])
    expect(activityInside(host, new Set())).toEqual([])
    vi.useRealTimers()
  })
})

describe(previewDisplay, () => {
  it.for<{
    when: string
    chosen: PreviewDisplay
    extensionHides: boolean
    display: PreviewDisplay
    exposedDisplay: PreviewDisplay
  }>([
    {
      when: 'nobody chose',
      chosen: 'auto',
      extensionHides: false,
      display: 'auto',
      exposedDisplay: 'auto',
    },
    {
      when: 'an extension hides output images',
      chosen: 'auto',
      extensionHides: true,
      display: 'hidden',
      exposedDisplay: 'hidden',
    },
    {
      when: 'the user reserves a zone on a node an extension hides',
      chosen: 'shown',
      extensionHides: true,
      display: 'shown',
      exposedDisplay: 'hidden',
    },
    {
      when: 'the user hides the preview',
      chosen: 'hidden',
      extensionHides: false,
      display: 'hidden',
      exposedDisplay: 'auto',
    },
  ])(
    'is $display when $when',
    ({ chosen, extensionHides, display, exposedDisplay }) => {
      const graph = createTestRootGraph()
      const node = new LGraphNode('Preview')
      graph.add(node)
      node.hideOutputImages = extensionHides

      setPreviewDisplay(node, chosen)

      expect(previewDisplay(node)).toBe(display)
      expect(previewDisplay(node, 'exposed preview')).toBe(exposedDisplay)
    },
  )

  it("keeps a subgraph node's own display when the user removes its first exposed preview", () => {
    const rootGraph = createTestRootGraph()
    const definition = createTestSubgraph({ rootGraph })
    const interior = new LGraphNode('SaveImage', 'SaveImage')
    interior.id = toNodeId(10)
    definition.add(interior)
    const host = createTestSubgraphNode(definition, { id: 5 })
    rootGraph.add(host)
    Object.assign(app, { rootGraph })
    const hostLocator = getPreviewExposureHostLocator(host)
    assert(hostLocator)
    const exposure = usePreviewExposureStore().addExposure(
      rootGraph.id,
      hostLocator,
      { sourceNodeId: '10', sourcePreviewName: CANVAS_IMAGE_PREVIEW_WIDGET },
    )
    setPreviewDisplay(host, 'hidden')

    removePreviewExposure(host, exposure.name)

    expect(previewDisplay(host)).toBe('hidden')
  })
})
