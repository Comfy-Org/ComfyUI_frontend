import { RenderShape } from '@comfyorg/graph-model/globalEnums'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import { reportError } from '@comfyorg/telemetry/reportError'
import { describe, expect, it, vi } from 'vitest'

import { useToast } from '@/components/ui/toast/toastStore'
import { getSlotLinkOptions } from '@/composables/graph/slotLinkMenu'
import { createTestNode } from '@/lib/litegraph/src/__fixtures__/nodeHelpers'
import { LGraph } from '@/lib/litegraph/src/litegraph'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { inputLink } from '@/lib/litegraph/src/node/slotLinks'
import { useLinkPresentationStore } from '@/stores/linkPresentationStore'

import { setOutputName } from './namedOutputs'

function createHost(events: string[] = []) {
  return {
    emitBeforeChange: vi.fn(() => events.push('before')),
    emitAfterChange: vi.fn(() => events.push('after')),
    setDirty: vi.fn(),
    deselectAll: vi.fn(),
  }
}

function openInputsOption(graph: LGraph, node: LGraphNode, events?: string[]) {
  return getSlotLinkOptions(
    createHost(events),
    graph,
    { node, slot: 0, direction: 'output' },
    { goTo: vi.fn() },
  ).find(({ id }) => id === 'connectToOpenInputs')
}

function feeds(graph: LGraph, node: LGraphNode, slot: number) {
  const link = inputLink(graph, node.id, slot)
  if (!link) return undefined
  const presentation = useLinkPresentationStore().getPresentation(
    graphScopeOf(graph),
    link.id,
  )
  return {
    from: link.origin_id,
    getter: presentation?.hidden ? presentation.label : undefined,
  }
}

function encodeGraph() {
  const graph = new LGraph()
  const loader = createTestNode(graph, [], ['VAE'], 'Load VAE')
  const encode = createTestNode(graph, ['IMAGE', 'VAE'], ['LATENT'], 'Encode')
  const optional = createTestNode(graph, [], [], 'Optional')
  optional.addInput('vae', 'VAE', { shape: RenderShape.HollowCircle })
  const widget = createTestNode(graph, [], [], 'Widget')
  widget.addInput('vae', 'VAE', { widget: { name: 'vae' } })
  const wildcard = createTestNode(graph, ['*'], [], 'Any')
  const clip = createTestNode(graph, ['CLIP'], [], 'Text')
  const wired = createTestNode(graph, ['VAE'], [], 'Decode')
  createTestNode(graph, [], ['VAE'], 'Other VAE').connect(0, wired, 0)
  return { graph, loader, encode, optional, widget, wildcard, clip, wired }
}

describe('Connect to Open Inputs', () => {
  it('links a plain output to every required, unconnected, compatible input in one undo step', () => {
    const { graph, loader, ...nodes } = encodeGraph()
    const secondEncode = createTestNode(graph, ['VAE'], [], 'Encode 2')
    const events: string[] = []

    const option = openInputsOption(graph, loader, events)
    expect(option?.label).toBe('Connect to 2 Open Inputs')
    option?.action?.()

    expect(events).toEqual(['before', 'after'])
    expect({
      encodeImage: feeds(graph, nodes.encode, 0),
      encodeVae: feeds(graph, nodes.encode, 1),
      secondEncode: feeds(graph, secondEncode, 0),
      optional: feeds(graph, nodes.optional, 0),
      widget: feeds(graph, nodes.widget, 0),
      wildcard: feeds(graph, nodes.wildcard, 0),
      clip: feeds(graph, nodes.clip, 0),
      wired: feeds(graph, nodes.wired, 0)?.from === loader.id,
    }).toEqual({
      encodeImage: undefined,
      encodeVae: { from: loader.id, getter: undefined },
      secondEncode: { from: loader.id, getter: undefined },
      optional: undefined,
      widget: undefined,
      wildcard: undefined,
      clip: undefined,
      wired: false,
    })
    expect(openInputsOption(graph, loader)).toBeUndefined()
  })

  it('connects a named output with getters of its name', () => {
    const { graph, loader, encode } = encodeGraph()
    setOutputName(createHost(), graph, { node: loader, slot: 0 }, 'vae')

    openInputsOption(graph, loader)?.action?.()

    expect(feeds(graph, encode, 1)).toEqual({ from: loader.id, getter: 'vae' })
  })

  it('asks which name to connect with when the output holds several', () => {
    const { graph, loader, encode } = encodeGraph()
    setOutputName(createHost(), graph, { node: loader, slot: 0 }, 'vae')
    setOutputName(createHost(), graph, { node: loader, slot: 0 }, 'sdxl vae')

    const option = openInputsOption(graph, loader)
    expect(option?.submenu?.map(({ label }) => label)).toEqual([
      'vae',
      'sdxl vae',
    ])
    option?.submenu?.[1].action?.()

    expect(feeds(graph, encode, 1)).toEqual({
      from: loader.id,
      getter: 'sdxl vae',
    })
  })

  it.for([
    { output: 'a plain output', name: undefined, nameOutput: () => {} },
    {
      output: 'a named output',
      name: 'vae',
      nameOutput: (graph: LGraph, loader: LGraphNode) =>
        setOutputName(createHost(), graph, { node: loader, slot: 0 }, 'vae'),
    },
  ])(
    'warns once when a node refuses a link from $output',
    ({ name, nameOutput }) => {
      const { graph, loader, encode } = encodeGraph()
      nameOutput(graph, loader)
      const refusing = createTestNode(graph, ['VAE'], [], 'Refusing Encode')
      refusing.onConnectInput = () => false
      const events: string[] = []

      openInputsOption(graph, loader, events)?.action?.()

      expect(events).toEqual(['before', 'after'])
      expect(feeds(graph, encode, 1)).toEqual({ from: loader.id, getter: name })
      expect(feeds(graph, refusing, 0)).toBeUndefined()
      expect(useToast().toasts).toEqual([
        expect.objectContaining({
          kind: 'warning',
          title:
            'Connected 1 of 2 open inputs. The other nodes refused the link.',
        }),
      ])
    },
  )

  it('reports one failure per action and keeps connecting after nodes refuse by throwing', () => {
    const graph = new LGraph()
    const loader = createTestNode(graph, [], ['VAE'], 'Load VAE')
    const failure = new Error('extension bug')
    const throwing = [1, 2].map((n) => {
      const node = createTestNode(graph, ['VAE'], [], `Throwing Encode ${n}`)
      node.onConnectInput = () => {
        throw failure
      }
      return node
    })
    const encode = createTestNode(graph, ['VAE'], [], 'Encode')
    const events: string[] = []

    openInputsOption(graph, loader, events)?.action?.()

    expect(events).toEqual(['before', 'after'])
    expect(feeds(graph, encode, 0)).toEqual({ from: loader.id })
    expect(throwing.map((node) => feeds(graph, node, 0))).toEqual([
      undefined,
      undefined,
    ])
    expect(reportError).toHaveBeenCalledExactlyOnceWith(failure, {
      surface: 'graph',
      errorType: 'failure_connecting_open_input',
      context: { failures: 2, offered: 3 },
    })
    expect(useToast().toasts).toEqual([
      expect.objectContaining({
        kind: 'warning',
        title:
          'Connected 1 of 3 open inputs. The other nodes refused the link.',
      }),
    ])
  })

  it('counts a getter as connected when a node throws after accepting the link', () => {
    const { graph, loader, encode } = encodeGraph()
    setOutputName(createHost(), graph, { node: loader, slot: 0 }, 'vae')
    encode.onConnectionsChange = () => {
      throw new Error('extension bug')
    }

    openInputsOption(graph, loader)?.action?.()

    expect(feeds(graph, encode, 1)).toEqual({ from: loader.id, getter: 'vae' })
    expect(useToast().toasts).toEqual([])
  })

  it('shows no warning when every open input connects', () => {
    const { graph, loader } = encodeGraph()

    openInputsOption(graph, loader)?.action?.()

    expect(useToast().toasts).toEqual([])
  })

  it('leaves out inputs whose link would close a cycle', () => {
    const graph = new LGraph()
    const upstream = createTestNode(graph, ['IMAGE'], ['IMAGE'], 'Upscale')
    const source = createTestNode(graph, ['IMAGE'], ['IMAGE'], 'Sharpen')
    upstream.connect(0, source, 0)

    expect(openInputsOption(graph, source)).toBeUndefined()
  })

  it('treats an array wildcard type like the string wildcard', () => {
    const graph = new LGraph()
    const any = createTestNode(graph, [], [['*']], 'Any Source')
    const loader = createTestNode(graph, [], ['VAE'], 'Load VAE')
    const anySink = createTestNode(graph, [['VAE', '*']], [], 'Any Sink')
    const encode = createTestNode(graph, ['VAE'], [], 'Encode')

    expect(openInputsOption(graph, any)).toBeUndefined()
    openInputsOption(graph, loader)?.action?.()
    expect({
      anySink: feeds(graph, anySink, 0),
      encode: feeds(graph, encode, 0),
    }).toEqual({
      anySink: undefined,
      encode: { from: loader.id, getter: undefined },
    })
  })
})
