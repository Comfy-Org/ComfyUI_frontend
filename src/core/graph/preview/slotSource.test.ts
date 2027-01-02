import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import { tryNormalizeNodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import { assert, describe, expect, it, vi } from 'vitest'

import { outputPreview } from '@/core/graph/preview/outputPreview'
import type { PreviewValue } from '@/core/graph/preview/previewRegistry'
import { sourceOf } from '@/core/graph/preview/slotSource'
import type { InstanceSlot } from '@/core/graph/preview/slotSource'
import type { LGraph } from '@/lib/litegraph/src/litegraph'
import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import {
  createTestRootGraph,
  createTestSubgraph,
  createTestSubgraphNode,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { app } from '@/scripts/app'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'
import { useWidgetPreviewStore } from '@/stores/widgetPreviewStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'

vi.mock(import('@/scripts/app'))

function addImageSource(graph: LGraph, type = 'LoadImage') {
  const source = new LGraphNode(type)
  source.addOutput('IMAGE', 'IMAGE')
  graph.add(source)
  return source
}

function addImageConsumer(graph: LGraph, type = 'Consumer') {
  const consumer = new LGraphNode(type)
  consumer.type = type
  consumer.addInput('image', 'IMAGE')
  graph.add(consumer)
  return consumer
}

function imageInput(
  node: LGraphNode,
  hosts: InstanceSlot['hosts'] = [],
): InstanceSlot {
  return { node, hosts, name: 'image' }
}

function hostedConsumer() {
  const rootGraph = createTestRootGraph()
  const subgraph = createTestSubgraph({
    rootGraph,
    inputs: [{ name: 'image', type: 'IMAGE' }],
  })
  const consumer = new LGraphNode('Consumer')
  const input = consumer.addInput('image', 'IMAGE')
  subgraph.add(consumer)
  subgraph.inputNode.slots[0].connect(input, consumer)

  function addHost() {
    const host = createTestSubgraphNode(subgraph)
    rootGraph.add(host)
    const source = addImageSource(rootGraph)
    source.connect(0, host, 0)
    return { host, source }
  }

  return { rootGraph, subgraph, consumer, addHost }
}

describe('sourceOf', () => {
  it('follows a subgraph input out through each host to that host’s source', () => {
    const { consumer, addHost } = hostedConsumer()
    const first = addHost()
    const second = addHost()

    const sourceThrough = (host: typeof first.host) =>
      sourceOf(imageInput(consumer, [host]))?.node

    expect([sourceThrough(first.host), sourceThrough(second.host)]).toEqual([
      first.source,
      second.source,
    ])
  })

  it('stops at a subgraph input when the host is unknown', () => {
    const { consumer, addHost } = hostedConsumer()
    addHost()

    expect(sourceOf(imageInput(consumer))).toBe(undefined)
  })

  it('ignores a host that instantiates a different subgraph', () => {
    const { rootGraph, consumer, addHost } = hostedConsumer()
    addHost()
    const otherHost = createTestSubgraphNode(
      createTestSubgraph({
        rootGraph,
        inputs: [{ name: 'image', type: 'IMAGE' }],
      }),
    )

    expect(sourceOf(imageInput(consumer, [otherHost]))).toBe(undefined)
  })

  it('follows a subgraph output into the inner node, entered through its host', () => {
    const rootGraph = createTestRootGraph()
    const subgraph = createTestSubgraph({
      rootGraph,
      outputs: [{ name: 'image', type: 'IMAGE' }],
    })
    const inner = addImageSource(subgraph)
    subgraph.outputNode.slots[0].connect(inner.outputs[0], inner)
    const host = createTestSubgraphNode(subgraph)
    rootGraph.add(host)
    const consumer = addImageConsumer(rootGraph)
    host.connect(0, consumer, 0)

    const source = sourceOf(imageInput(consumer))

    expect(source).toEqual({ node: inner, hosts: [host], name: 'IMAGE' })
  })

  it.for([
    { mode: LGraphEventMode.BYPASS, passesThrough: true },
    { mode: LGraphEventMode.NEVER, passesThrough: false },
  ])(
    'treats an intermediate node in mode $mode as passing through: $passesThrough',
    ({ mode, passesThrough }) => {
      const graph = createTestRootGraph()
      const source = addImageSource(graph)
      const middle = addImageConsumer(graph, 'ImageScale')
      middle.addOutput('IMAGE', 'IMAGE')
      middle.mode = mode
      const consumer = addImageConsumer(graph)
      source.connect(0, middle, 0)
      middle.connect(0, consumer, 0)

      const resolved = sourceOf(imageInput(consumer))

      expect(resolved?.node).toBe(passesThrough ? source : undefined)
    },
  )

  it('follows a virtual node to the node that feeds it', () => {
    const graph = createTestRootGraph()
    const source = addImageSource(graph)
    const reroute = new LGraphNode('Reroute')
    reroute.isVirtualNode = true
    reroute.addInput('', '*')
    reroute.addOutput('', '*')
    graph.add(reroute)
    const consumer = addImageConsumer(graph)
    source.connect(0, reroute, 0)
    reroute.connect(0, consumer, 0)

    expect(sourceOf(imageInput(consumer))?.node).toBe(source)
  })

  it('picks a bypassed node’s input by each type downstream of a reroute', () => {
    const graph = createTestRootGraph()
    const mask = new LGraphNode('LoadMask')
    mask.addOutput('MASK', 'MASK')
    graph.add(mask)
    const image = addImageSource(graph)
    const bypassed = new LGraphNode('Composite')
    bypassed.addInput('mask', 'MASK')
    bypassed.addInput('image', 'IMAGE')
    bypassed.addOutput('IMAGE', 'IMAGE')
    bypassed.mode = LGraphEventMode.BYPASS
    graph.add(bypassed)
    mask.connect(0, bypassed, 0)
    image.connect(0, bypassed, 1)
    const reroute = new LGraphNode('Reroute')
    reroute.isVirtualNode = true
    reroute.addInput('', '*')
    reroute.addOutput('', '*')
    graph.add(reroute)
    bypassed.connect(0, reroute, 0)
    const consumer = addImageConsumer(graph)
    reroute.connect(0, consumer, 0)
    const maskConsumer = new LGraphNode('MaskConsumer')
    maskConsumer.addInput('mask', 'MASK')
    graph.add(maskConsumer)
    reroute.connect(0, maskConsumer, 0)

    expect(sourceOf(imageInput(consumer))?.node).toBe(image)
    expect(
      sourceOf({ node: maskConsumer, hosts: [], name: 'mask' })?.node,
    ).toBe(mask)
  })

  it('resolves nothing when an extension’s virtual resolver throws', () => {
    const graph = createTestRootGraph()
    const getNode = new LGraphNode('Get')
    getNode.isVirtualNode = true
    getNode.addOutput('IMAGE', 'IMAGE')
    getNode.resolveVirtualOutput = () => {
      throw new Error('extension failure')
    }
    graph.add(getNode)
    const consumer = addImageConsumer(graph)
    getNode.connect(0, consumer, 0)

    expect(sourceOf(imageInput(consumer))).toBe(undefined)
  })

  it.for([
    { target: 'root graph', reachable: true },
    { target: 'unrelated subgraph', reachable: false },
  ])(
    'follows a virtual node forwarding out of its subgraph to the $target: $reachable',
    ({ target, reachable }) => {
      const rootGraph = createTestRootGraph()
      const subgraph = createTestSubgraph({
        rootGraph,
        outputs: [{ name: 'image', type: 'IMAGE' }],
      })
      const elsewhere = createTestSubgraph({ rootGraph })
      const forwardedTo = addImageSource(
        target === 'root graph' ? rootGraph : elsewhere,
      )
      const getNode = new LGraphNode('Get')
      getNode.isVirtualNode = true
      getNode.addOutput('IMAGE', 'IMAGE')
      getNode.resolveVirtualOutput = () => ({ node: forwardedTo, slot: 0 })
      subgraph.add(getNode)
      subgraph.outputNode.slots[0].connect(getNode.outputs[0], getNode)
      const host = createTestSubgraphNode(subgraph)
      rootGraph.add(host)
      const consumer = addImageConsumer(rootGraph)
      host.connect(0, consumer, 0)

      const source = sourceOf(imageInput(consumer))

      expect(source).toEqual(
        reachable ? { node: forwardedTo, hosts: [], name: 'IMAGE' } : undefined,
      )
    },
  )

  it('resolves nothing for a virtual node with nothing connected', () => {
    const graph = createTestRootGraph()
    const reroute = new LGraphNode('Reroute')
    reroute.isVirtualNode = true
    reroute.addInput('', '*')
    reroute.addOutput('', '*')
    graph.add(reroute)
    const consumer = addImageConsumer(graph)
    reroute.connect(0, consumer, 0)

    expect(sourceOf(imageInput(consumer))).toBe(undefined)
  })

  it('stops at a subgraph that contains an instance of itself', () => {
    const rootGraph = createTestRootGraph()
    const subgraph = createTestSubgraph({
      rootGraph,
      outputs: [{ name: 'image', type: 'IMAGE' }],
    })
    const selfHost = createTestSubgraphNode(subgraph, { parentGraph: subgraph })
    subgraph.add(selfHost)
    subgraph.outputNode.slots[0].connect(selfHost.outputs[0], selfHost)
    const host = createTestSubgraphNode(subgraph)
    rootGraph.add(host)
    const consumer = addImageConsumer(rootGraph)
    host.connect(0, consumer, 0)

    expect(sourceOf(imageInput(consumer))).toBe(undefined)
  })

  interface Chain {
    graph: LGraph
    source: LGraphNode
    middle: LGraphNode
    consumer: LGraphNode
  }

  it.for([
    {
      change: 'rewiring the input',
      apply: ({ graph, consumer }: Chain) => {
        const other = addImageSource(graph)
        other.connect(0, consumer, 0)
        return other
      },
    },
    {
      change: 'bypassing the upstream node',
      apply: ({ source, middle }: Chain) => {
        middle.mode = LGraphEventMode.BYPASS
        return source
      },
    },
  ])('resolves again after $change', ({ apply }) => {
    const graph = createTestRootGraph()
    const source = addImageSource(graph)
    const middle = addImageConsumer(graph, 'ImageScale')
    middle.addOutput('IMAGE', 'IMAGE')
    const consumer = addImageConsumer(graph)
    source.connect(0, middle, 0)
    middle.connect(0, consumer, 0)
    expect(sourceOf(imageInput(consumer))?.node).toBe(middle)

    const expected = apply({ graph, source, middle, consumer })

    expect(sourceOf(imageInput(consumer))?.node).toBe(expected)
  })

  it('returns nothing for a cycle of virtual nodes', () => {
    const graph = createTestRootGraph()
    const [first, second] = ['A', 'B'].map((title) => {
      const reroute = new LGraphNode(title)
      reroute.isVirtualNode = true
      reroute.addInput('', '*')
      reroute.addOutput('', '*')
      graph.add(reroute)
      return reroute
    })
    first.connect(0, second, 0)
    second.connect(0, first, 0)
    const consumer = addImageConsumer(graph)
    second.connect(0, consumer, 0)

    expect(sourceOf(imageInput(consumer))).toBe(undefined)
  })
})

function imageUrlsOf(preview: PreviewValue | undefined) {
  return preview?.kind === 'image' ? preview.urls : undefined
}

describe('outputPreview', () => {
  function filterChain(filterType: string, outputName = 'IMAGE') {
    const graph = createTestRootGraph()
    const source = addImageSource(graph)
    const filter = addImageConsumer(graph, filterType)
    filter.addOutput(outputName, 'IMAGE')
    const consumer = addImageConsumer(graph)
    source.connect(0, filter, 0)
    filter.connect(0, consumer, 0)
    return { graph, source, filter, consumer }
  }

  function stubExecutedImages(urls: Map<LGraphNode | string, string[]>) {
    vi.spyOn(useNodeOutputStore(), 'getNodeImageUrls').mockImplementation(
      (node, executionId) =>
        executionId && urls.has(executionId)
          ? urls.get(executionId)
          : urls.get(node),
    )
  }

  function consumerImageUrls(consumer: LGraphNode) {
    const source = sourceOf(imageInput(consumer))
    return source && imageUrlsOf(outputPreview(source))
  }

  it('derives an unexecuted registered filter from its upstream image', () => {
    const { source, filter, consumer } = filterChain('ImageInvert')
    stubExecutedImages(new Map([[source, ['/view?filename=cat.png']]]))

    const output = sourceOf(imageInput(consumer))

    expect(output?.node).toBe(filter)
    expect(output && outputPreview(output)).toEqual({
      kind: 'filter',
      filter: 'invert',
      params: {},
      source: { kind: 'image', urls: ['/view?filename=cat.png'] },
    })
  })

  function registerNumberWidgets(
    graph: LGraph,
    node: LGraphNode,
    values: Readonly<Record<string, number>>,
  ) {
    Object.entries(values).forEach(([name, value]) =>
      useWidgetValueStore().registerWidget(widgetId(graph.id, node.id, name), {
        type: 'number',
        value,
        options: {},
      }),
    )
  }

  const blurParams = { blur_radius: 3, sigma: 1.5 }
  const sharpenParams = { sharpen_radius: 2, sigma: 0.5, alpha: 0.7 }

  it.for([
    ['ImageBlur', 'IMAGE', 'blur', blurParams],
    ['ImageBlur', 'blurred', 'blur', blurParams],
    ['ImageSharpen', 'IMAGE', 'sharpen', sharpenParams],
    ['ImageSharpen', 'sharpened', 'sharpen', sharpenParams],
  ] as const)(
    'derives %s through its %s output',
    ([filterType, outputName, filter, params]) => {
      const {
        graph,
        source,
        filter: node,
        consumer,
      } = filterChain(filterType, outputName)
      stubExecutedImages(new Map([[source, ['/view?filename=cat.png']]]))
      registerNumberWidgets(graph, node, params)

      const output = sourceOf(imageInput(consumer))

      expect(output && outputPreview(output)).toEqual({
        kind: 'filter',
        filter,
        params,
        source: { kind: 'image', urls: ['/view?filename=cat.png'] },
      })
    },
  )

  it('has no preview while a parameter the preview reads is linked', () => {
    const { graph, source, filter } = filterChain('ImageCropV2')
    stubExecutedImages(new Map([[source, ['/view?filename=cat.png']]]))
    useWidgetValueStore().registerWidget(
      widgetId(graph.id, filter.id, 'crop_region'),
      {
        type: 'imagecrop',
        value: { x: 0, y: 0, width: 120, height: 80 },
        options: {},
      },
    )
    const regionInput = filter.addInput('crop_region', 'BOUNDING_BOX')
    regionInput.widget = { name: 'crop_region' }
    const box = new LGraphNode('PrimitiveBoundingBox')
    box.type = 'PrimitiveBoundingBox'
    box.addOutput('BOUNDING_BOX', 'BOUNDING_BOX')
    graph.add(box)

    expect(
      outputPreview({ node: filter, hosts: [], name: 'IMAGE' }),
    ).toMatchObject({ params: { width: 120, height: 80 } })

    box.connect(0, filter, 1)

    expect(outputPreview({ node: filter, hosts: [], name: 'IMAGE' })).toBe(
      undefined,
    )
  })

  it('derives through two chained hosts of one subgraph definition', () => {
    const rootGraph = createTestRootGraph()
    const subgraph = createTestSubgraph({
      rootGraph,
      inputs: [{ name: 'image', type: 'IMAGE' }],
      outputs: [{ name: 'image', type: 'IMAGE' }],
    })
    const invert = addImageConsumer(subgraph, 'ImageInvert')
    invert.addOutput('IMAGE', 'IMAGE')
    subgraph.inputNode.slots[0].connect(invert.inputs[0], invert)
    subgraph.outputNode.slots[0].connect(invert.outputs[0], invert)
    const source = addImageSource(rootGraph)
    const [first, second] = [0, 1].map(() => {
      const host = createTestSubgraphNode(subgraph)
      rootGraph.add(host)
      return host
    })
    const consumer = addImageConsumer(rootGraph)
    source.connect(0, first, 0)
    first.connect(0, second, 0)
    second.connect(0, consumer, 0)
    stubExecutedImages(new Map([[source, ['/view?filename=cat.png']]]))
    const cat: PreviewValue = {
      kind: 'image',
      urls: ['/view?filename=cat.png'],
    }
    const invertOf = (image: PreviewValue): PreviewValue => ({
      kind: 'filter',
      filter: 'invert',
      params: {},
      source: image,
    })

    const output = sourceOf(imageInput(consumer))

    expect(output && outputPreview(output)).toEqual(invertOf(invertOf(cat)))
  })

  it('reads each host’s own executed result for a node inside a shared definition', () => {
    const rootGraph = createTestRootGraph()
    const subgraph = createTestSubgraph({ rootGraph })
    const source = addImageSource(subgraph)
    const consumer = addImageConsumer(subgraph)
    source.connect(0, consumer, 0)
    const [first, second] = [0, 1].map(() => {
      const host = createTestSubgraphNode(subgraph)
      rootGraph.add(host)
      return host
    })
    stubExecutedImages(
      new Map([
        [`${first.id}:${source.id}`, ['/view?filename=first.png']],
        [`${second.id}:${source.id}`, ['/view?filename=second.png']],
      ]),
    )

    const urlsThrough = (host: typeof first) => {
      const output = sourceOf(imageInput(consumer, [host]))
      return output && imageUrlsOf(outputPreview(output))
    }

    expect(urlsThrough(first)).toEqual(['/view?filename=first.png'])
    expect(urlsThrough(second)).toEqual(['/view?filename=second.png'])
  })

  it('keeps named-slot live frames separate for a colon-bearing host and its sibling', () => {
    const rootGraph = createTestRootGraph()
    const subgraph = createTestSubgraph({ rootGraph })
    const source = addImageSource(subgraph)
    const consumer = addImageConsumer(subgraph)
    source.connect(0, consumer, 0)
    const first = createTestSubgraphNode(subgraph, {
      id: 'insert:op:root:node:11',
    })
    const second = createTestSubgraphNode(subgraph, { id: 12 })
    rootGraph.add(first)
    rootGraph.add(second)
    Object.assign(app, { rootGraph })
    const firstExecution = tryNormalizeNodeExecutionId(
      `${first.id}:${source.id}`,
    )
    const secondExecution = tryNormalizeNodeExecutionId(
      `${second.id}:${source.id}`,
    )
    assert.exists(firstExecution)
    assert.exists(secondExecution)
    const outputs = useNodeOutputStore()
    outputs.setNodePreviewsByExecutionId(firstExecution, [
      'blob:first-1',
      'blob:first-2',
    ])
    outputs.setNodePreviewsByExecutionId(secondExecution, ['blob:second'])

    const firstSource = sourceOf(imageInput(consumer, [first]))
    const secondSource = sourceOf(imageInput(consumer, [second]))
    assert.exists(firstSource)
    assert.exists(secondSource)
    expect(outputPreview(firstSource)).toEqual({
      kind: 'image',
      urls: ['blob:first-1', 'blob:first-2'],
    })
    expect(outputPreview(secondSource)).toEqual({
      kind: 'image',
      urls: ['blob:second'],
    })
  })

  it('keeps deriving a crop after it has run, so region edits still show', () => {
    const { graph, source, filter, consumer } = filterChain('ImageCropV2')
    stubExecutedImages(
      new Map([
        [source, ['/view?filename=cat.png']],
        [filter, ['/view?filename=cropped.png']],
      ]),
    )
    const regionId = widgetId(graph.id, filter.id, 'crop_region')
    const store = useWidgetValueStore()
    store.registerWidget(regionId, {
      type: 'imagecrop',
      value: { x: 0, y: 0, width: 120, height: 80 },
      options: {},
    })
    const preview = () => {
      const output = sourceOf(imageInput(consumer))
      return output && outputPreview(output)
    }

    expect(preview()).toMatchObject({ params: { width: 120, height: 80 } })

    store.setValue(regionId, { x: 0, y: 0, width: 200, height: 150 })

    expect(preview()).toEqual({
      kind: 'filter',
      filter: 'crop',
      params: { x: 0, y: 0, width: 200, height: 150 },
      source: { kind: 'image', urls: ['/view?filename=cat.png'] },
    })
  })

  it('shows a filter’s executed result while its input has no preview', () => {
    const { filter, consumer } = filterChain('ImageInvert')
    stubExecutedImages(new Map([[filter, ['/view?filename=inverted.png']]]))

    expect(consumerImageUrls(consumer)).toEqual(['/view?filename=inverted.png'])
  })

  it('composites a painter’s published drawing over its input image', () => {
    const { graph, source, filter, consumer } = filterChain('Painter')
    stubExecutedImages(new Map([[source, ['/view?filename=cat.png']]]))
    const sourceImage = { kind: 'image', urls: ['/view?filename=cat.png'] }
    const preview = () => {
      const output = sourceOf(imageInput(consumer))
      return output && outputPreview(output)
    }

    expect(preview()).toEqual(sourceImage)

    useWidgetPreviewStore().setImageUrl(
      widgetId(graph.id, filter.id, 'mask'),
      'blob:stroke',
    )

    expect(preview()).toEqual({
      kind: 'composite',
      base: sourceImage,
      overlay: { kind: 'image', urls: ['blob:stroke'] },
    })
  })

  it('derives an adjustment whose image slots are named images', () => {
    const graph = createTestRootGraph()
    const source = addImageSource(graph)
    const brightness = new LGraphNode('AdjustBrightness')
    brightness.type = 'AdjustBrightness'
    brightness.addInput('images', 'IMAGE')
    brightness.addOutput('images', 'IMAGE')
    graph.add(brightness)
    const consumer = addImageConsumer(graph)
    source.connect(0, brightness, 0)
    brightness.connect(0, consumer, 0)
    stubExecutedImages(new Map([[source, ['/view?filename=cat.png']]]))
    useWidgetValueStore().registerWidget(
      widgetId(graph.id, brightness.id, 'factor'),
      { type: 'number', value: 1.4, options: {} },
    )

    const output = sourceOf(imageInput(consumer))

    expect(output && outputPreview(output)).toEqual({
      kind: 'filter',
      filter: 'brightness',
      params: { factor: 1.4 },
      source: { kind: 'image', urls: ['/view?filename=cat.png'] },
    })
  })

  it('derives a crop from the Crop Image node’s crop region', () => {
    const { graph, source, filter, consumer } = filterChain('ImageCropV2')
    stubExecutedImages(new Map([[source, ['/view?filename=cat.png']]]))
    const region = { x: 10, y: 20, width: 30, height: 40 }
    useWidgetValueStore().registerWidget(
      widgetId(graph.id, filter.id, 'crop_region'),
      { type: 'imagecrop', value: region, options: {} },
    )

    const output = sourceOf(imageInput(consumer))

    expect(output && outputPreview(output)).toEqual({
      kind: 'filter',
      filter: 'crop',
      params: region,
      source: { kind: 'image', urls: ['/view?filename=cat.png'] },
    })
  })

  it('has no preview for an unexecuted node without a preview function', () => {
    const { source, consumer } = filterChain('ImageScale')
    stubExecutedImages(new Map([[source, ['/view?filename=cat.png']]]))

    expect(consumerImageUrls(consumer)).toBe(undefined)
  })
})
