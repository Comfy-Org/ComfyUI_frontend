import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, computed } from 'vue'
import type { EffectScope } from 'vue'

import { createNodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { api } from '@/scripts/api'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'

import { useImageCompareImages as useImageCompareImagesUnscoped } from './useImageCompareImages'

const scopes: EffectScope[] = []

afterEach(() => scopes.splice(0).forEach((scope) => scope.stop()))

function useImageCompareImages(
  ...args: Parameters<typeof useImageCompareImagesUnscoped>
) {
  const scope = effectScope()
  scopes.push(scope)
  return scope.run(() => useImageCompareImagesUnscoped(...args))!
}

vi.mock(import('@/scripts/api'))
vi.mock(import('@/scripts/app'))

function buildGraph() {
  const graph = new LGraph()

  const compare = new LGraphNode('ImageCompare')
  compare.addInput('image_a', 'IMAGE')
  compare.addInput('image_b', 'IMAGE')
  graph.add(compare)

  const producerA = new LGraphNode('LoadImage')
  producerA.addOutput('IMAGE', 'IMAGE')
  graph.add(producerA)

  const producerB = new LGraphNode('LoadImage')
  producerB.addOutput('IMAGE', 'IMAGE')
  graph.add(producerB)

  return { graph, compare, producerA, producerB }
}

describe('useImageCompareImages', () => {
  beforeEach(() => {
    vi.mocked(api.apiURL).mockImplementation((path) => `/api${path}`)
    useNodeOutputStore().resetAllOutputsAndPreviews()
  })

  it('shows the producer images as soon as an input is connected', () => {
    const { compare, producerA } = buildGraph()
    useNodeOutputStore().setOutputsByLocatorId(
      createNodeLocatorId(null, producerA.id),
      {
        images: [{ filename: 'source.png', type: 'input' }],
      },
    )

    const { beforeImages } = useImageCompareImages(
      computed(() => compare),
      compare.id,
    )
    expect(beforeImages.value).toEqual([])

    producerA.connect(0, compare, 0)

    expect(beforeImages.value).toEqual([
      '/api/view?filename=source.png&type=input',
    ])
  })

  it('keeps each input on its own side of the slider', () => {
    const { compare, producerA, producerB } = buildGraph()
    producerA.connect(0, compare, 0)
    producerB.connect(0, compare, 1)
    useNodeOutputStore().setOutputsByLocatorId(
      createNodeLocatorId(null, producerA.id),
      {
        images: [{ filename: 'a.png', type: 'input' }],
      },
    )
    useNodeOutputStore().setOutputsByLocatorId(
      createNodeLocatorId(null, producerB.id),
      {
        images: [{ filename: 'b.png', type: 'input' }],
      },
    )

    const { beforeImages, afterImages } = useImageCompareImages(
      computed(() => compare),
      compare.id,
    )

    expect(beforeImages.value).toEqual(['/api/view?filename=a.png&type=input'])
    expect(afterImages.value).toEqual(['/api/view?filename=b.png&type=input'])
  })

  it('exposes every image of a batched producer', () => {
    const { compare, producerA } = buildGraph()
    producerA.connect(0, compare, 0)
    useNodeOutputStore().setOutputsByLocatorId(
      createNodeLocatorId(null, producerA.id),
      {
        images: [
          { filename: 'a1.png', type: 'input' },
          { filename: 'a2.png', type: 'input' },
        ],
      },
    )

    const { beforeImages } = useImageCompareImages(
      computed(() => compare),
      compare.id,
    )

    expect(beforeImages.value).toEqual([
      '/api/view?filename=a1.png&type=input',
      '/api/view?filename=a2.png&type=input',
    ])
  })

  it('falls back to the images saved by its own run when the producer has none', () => {
    const { compare, producerA } = buildGraph()
    producerA.connect(0, compare, 0)
    useNodeOutputStore().setOutputsByLocatorId(
      createNodeLocatorId(null, compare.id),
      {
        a_images: [{ filename: 'compare_a.png', type: 'temp' }],
        b_images: [{ filename: 'compare_b.png', type: 'temp' }],
      },
    )

    const { beforeImages, afterImages } = useImageCompareImages(
      computed(() => compare),
      compare.id,
    )

    expect(beforeImages.value).toEqual([
      '/api/view?filename=compare_a.png&type=temp',
    ])
    expect(afterImages.value).toEqual([
      '/api/view?filename=compare_b.png&type=temp',
    ])
  })

  it('prefers a connected producer over the images saved by its own run', () => {
    const { compare, producerA } = buildGraph()
    producerA.connect(0, compare, 0)
    useNodeOutputStore().setOutputsByLocatorId(
      createNodeLocatorId(null, producerA.id),
      {
        images: [{ filename: 'live.png', type: 'input' }],
      },
    )
    useNodeOutputStore().setOutputsByLocatorId(
      createNodeLocatorId(null, compare.id),
      {
        a_images: [{ filename: 'stale.png', type: 'temp' }],
      },
    )

    const { beforeImages } = useImageCompareImages(
      computed(() => compare),
      compare.id,
    )

    expect(beforeImages.value).toEqual([
      '/api/view?filename=live.png&type=input',
    ])
  })

  it('survives the output reset a workflow switch performs', () => {
    const { compare } = buildGraph()
    useNodeOutputStore().setOutputsByLocatorId(
      createNodeLocatorId(null, compare.id),
      {
        a_images: [{ filename: 'compare_a.png', type: 'temp' }],
      },
    )
    const { beforeImages } = useImageCompareImages(
      computed(() => compare),
      compare.id,
    )
    const snapshot = useNodeOutputStore().snapshotOutputs()

    useNodeOutputStore().resetAllOutputsAndPreviews()
    expect(beforeImages.value).toEqual([])

    useNodeOutputStore().restoreOutputs(snapshot)

    expect(beforeImages.value).toEqual([
      '/api/view?filename=compare_a.png&type=temp',
    ])
  })

  it('resolves a producer that sits behind a subgraph boundary', () => {
    const { graph, compare } = buildGraph()
    const subgraph = createTestSubgraph({
      rootGraph: graph,
      outputs: [{ name: 'IMAGE', type: 'IMAGE' }],
    })
    const inner = new LGraphNode('LoadImage')
    inner.addOutput('IMAGE', 'IMAGE')
    subgraph.add(inner)
    subgraph.outputNode.slots[0].connect(inner.outputs[0], inner)

    const subgraphNode = createTestSubgraphNode(subgraph, {
      parentGraph: graph,
    })
    graph.add(subgraphNode)
    subgraphNode.connect(0, compare, 0)

    useNodeOutputStore().setOutputsByLocatorId(
      createNodeLocatorId(subgraph.id, inner.id),
      {
        images: [{ filename: 'inner.png', type: 'input' }],
      },
    )

    const { beforeImages } = useImageCompareImages(
      computed(() => compare),
      compare.id,
    )

    expect(beforeImages.value).toEqual([
      '/api/view?filename=inner.png&type=input',
    ])
  })

  it('shows nothing for a side behind an unrun filter until its preview renders', () => {
    const { graph, compare, producerA } = buildGraph()
    useNodeOutputStore().setOutputsByLocatorId(
      createNodeLocatorId(null, producerA.id),
      {
        images: [{ filename: 'source.png', type: 'input' }],
      },
    )
    const invert = new LGraphNode('ImageInvert')
    invert.type = 'ImageInvert'
    invert.addInput('image', 'IMAGE')
    invert.addOutput('IMAGE', 'IMAGE')
    graph.add(invert)
    producerA.connect(0, compare, 0)
    producerA.connect(0, invert, 0)
    invert.connect(0, compare, 1)

    const { beforeImages, afterImages } = useImageCompareImages(
      computed(() => compare),
      compare.id,
    )

    expect([beforeImages.value, afterImages.value]).toEqual([
      ['/api/view?filename=source.png&type=input'],
      [],
    ])
  })

  it('has nothing to show while the node is unconnected and unrun', () => {
    const { compare } = buildGraph()

    const { beforeImages, afterImages } = useImageCompareImages(
      computed(() => compare),
      compare.id,
    )

    expect(beforeImages.value).toEqual([])
    expect(afterImages.value).toEqual([])
  })
})
