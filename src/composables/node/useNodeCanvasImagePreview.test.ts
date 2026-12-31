import { describe, expect, it, vi } from 'vitest'

import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import {
  createTestRootGraph,
  createTestSubgraph,
  createTestSubgraphNode,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { setPreviewDisplay } from '@/systems/nodePreviewSystem'

import { useNodeCanvasImagePreview } from './useNodeCanvasImagePreview'

const imagePreviewWidget = vi.hoisted(() => vi.fn())

vi.mock(
  import('@/renderer/extensions/vueNodes/widgets/composables/useImagePreviewWidget'),

  () => ({
    useImagePreviewWidget: () => imagePreviewWidget,
  }),
)

describe('useNodeCanvasImagePreview', () => {
  it('does not reserve an empty image zone beside an uploaded video', () => {
    const node = new LGraphNode('test')
    createTestRootGraph().add(node)
    node.videoContainer = document.createElement('div')
    node.addWidget('text', 'video-preview', '', () => undefined, {})
    setPreviewDisplay(node, 'shown')

    expect(useNodeCanvasImagePreview().applyPreviewDisplay(node)).toBe(true)

    expect(imagePreviewWidget).not.toHaveBeenCalled()
    expect(node.widgets?.map(({ name }) => name)).toEqual(['video-preview'])
  })

  it('does not add preview widget when node has no images', () => {
    const node = new LGraphNode('test')

    useNodeCanvasImagePreview().showCanvasImagePreview(node)

    expect(imagePreviewWidget).not.toHaveBeenCalled()
  })

  it('adds preview widget for regular nodes with images', () => {
    const node = new LGraphNode('test')
    node.imgs = [new Image()]

    useNodeCanvasImagePreview().showCanvasImagePreview(node)

    expect(imagePreviewWidget).toHaveBeenCalledTimes(1)
    expect(imagePreviewWidget).toHaveBeenCalledWith(node, {
      type: 'IMAGE_PREVIEW',
      name: '$$canvas-image-preview',
    })
  })

  it('does not add duplicate preview widget when already present', () => {
    const node = new LGraphNode('test')
    node.imgs = [new Image()]
    node.addWidget('text', '$$canvas-image-preview', '', () => undefined, {})

    useNodeCanvasImagePreview().showCanvasImagePreview(node)

    expect(imagePreviewWidget).not.toHaveBeenCalled()
  })

  it('does not add preview widget directly on SubgraphNode', () => {
    const subgraph = createTestSubgraph()
    const subgraphNode = createTestSubgraphNode(subgraph)
    subgraphNode.imgs = [new Image()]

    useNodeCanvasImagePreview().showCanvasImagePreview(subgraphNode)

    expect(imagePreviewWidget).not.toHaveBeenCalled()
  })
})
