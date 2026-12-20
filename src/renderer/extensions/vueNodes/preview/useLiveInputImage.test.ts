import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, computed } from 'vue'
import type { EffectScope } from 'vue'

import { createNodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { api } from '@/scripts/api'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'

import { useLiveInputImage as useLiveInputImageUnscoped } from './useLiveInputImage'

const scopes: EffectScope[] = []

afterEach(() => scopes.splice(0).forEach((scope) => scope.stop()))

function useLiveInputImage(
  ...args: Parameters<typeof useLiveInputImageUnscoped>
) {
  const scope = effectScope()
  scopes.push(scope)
  return scope.run(() => useLiveInputImageUnscoped(...args))!
}

vi.mock(import('@/scripts/api'))
vi.mock(import('@/scripts/app'))

function displayNode(graph: LGraph, type: string) {
  const node = new LGraphNode(type)
  node.type = type
  node.addInput('images', 'IMAGE')
  graph.add(node)
  return node
}

function loadedImage(graph: LGraph) {
  const source = new LGraphNode('LoadImage')
  source.addOutput('IMAGE', 'IMAGE')
  graph.add(source)
  useNodeOutputStore().setOutputsByLocatorId(
    createNodeLocatorId(null, source.id),
    {
      images: [{ filename: 'cat.png', type: 'input' }],
    },
  )
  return source
}

describe('useLiveInputImage', () => {
  beforeEach(() => {
    vi.mocked(api.apiURL).mockImplementation((path) => `/api${path}`)
    useNodeOutputStore().resetAllOutputsAndPreviews()
  })

  it('shows the image reaching Preview Image before it runs', () => {
    const graph = new LGraph()
    const preview = displayNode(graph, 'PreviewImage')
    const image = useLiveInputImage(
      computed(() => preview),
      preview.id,
    )
    expect(image.value).toBeUndefined()

    loadedImage(graph).connect(0, preview, 0)

    expect(image.value).toEqual({
      type: 'preview',
      url: '/api/view?filename=cat.png&type=input',
    })
  })

  it('shows nothing behind an unrun filter until its preview renders', () => {
    const graph = new LGraph()
    const preview = displayNode(graph, 'PreviewImage')
    const invert = new LGraphNode('ImageInvert')
    invert.type = 'ImageInvert'
    invert.addInput('image', 'IMAGE')
    invert.addOutput('IMAGE', 'IMAGE')
    graph.add(invert)
    loadedImage(graph).connect(0, invert, 0)
    invert.connect(0, preview, 0)

    const image = useLiveInputImage(
      computed(() => preview),
      preview.id,
    )

    expect(image.value).toBeUndefined()
  })

  it('leaves other node types to their executed output', () => {
    const graph = new LGraph()
    const save = displayNode(graph, 'SaveImage')
    loadedImage(graph).connect(0, save, 0)

    const image = useLiveInputImage(
      computed(() => save),
      save.id,
    )

    expect(image.value).toBeUndefined()
  })
})
