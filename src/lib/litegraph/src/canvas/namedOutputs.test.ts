import { assert, describe, expect, it, vi } from 'vitest'

import {
  LGraph,
  LGraphNode,
  LinkConnector
} from '@/lib/litegraph/src/litegraph'
import { createTestNode } from '@/lib/litegraph/src/__fixtures__/nodeHelpers'
import { inputLink } from '@/lib/litegraph/src/node/slotLinks'
import { useLinkPresentationStore } from '@/stores/linkPresentationStore'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'

import { getOutputName } from '@/stores/outputNameStore'
import {
  createMockCanvasPointerEvent,
  createMockCanvasRenderingContext2D
} from '@/utils/__tests__/canvasTestUtils'

import { layoutGraphLinkBadges } from './linkBadgeRenderer'
import { drawHiddenLinkBadges } from './linkBadges'

import {
  connectWithHiddenLink,
  getInputTargetPicker,
  getNamedOutputPicker,
  setOutputName
} from './namedOutputs'
import type { SlotPickerEntry } from './namedOutputs'

function createHost(events: string[] = []) {
  return {
    emitBeforeChange: vi.fn(() => events.push('before')),
    emitAfterChange: vi.fn(() => events.push('after')),
    setDirty: vi.fn()
  }
}

function labels(entries: SlotPickerEntry[]): unknown[] {
  return entries.map(({ label, submenu }) =>
    submenu ? { [label]: labels(submenu) } : label
  )
}

function badgeTexts(graph: LGraph): Set<unknown> {
  const host = {}
  const ctx = createMockCanvasRenderingContext2D({
    measureText: vi
      .fn()
      .mockReturnValue({ width: 50, actualBoundingBoxAscent: 8 })
  })
  layoutGraphLinkBadges(host, ctx, graph, {}, '#fff')
  drawHiddenLinkBadges(ctx, host, [-1e6, -1e6, 2e6, 2e6])
  return new Set(vi.mocked(ctx.fillText).mock.calls.map(([text]) => text))
}

describe('named outputs', () => {
  it('connects an input to a named output with one hidden link, in one undo step', () => {
    const graph = new LGraph()
    const source = createTestNode(graph, [], ['MODEL'], 'Loader')
    const target = createTestNode(graph, ['MODEL'], [], 'Sampler')
    const events: string[] = []
    setOutputName(
      createHost(),
      graph,
      { nodeId: source.id, slot: 0 },
      ' model '
    )

    connectWithHiddenLink(
      createHost(events),
      graph,
      { nodeId: source.id, slot: 0 },
      { nodeId: target.id, slot: 0 }
    )

    const link = inputLink(graph, target.id, 0)
    assert.exists(link)
    expect(link.origin_id).toBe(source.id)
    expect(link.type).toBe('MODEL')
    expect(
      useLinkPresentationStore().getPresentation(graphScopeOf(graph), link.id)
    ).toEqual({ hidden: true })
    expect(getOutputName(graph, source.id, 0)).toBe('model')
    expect(events).toEqual(['before', 'after'])
  })

  it('names an unnamed output after its slot when connecting from it', () => {
    const graph = new LGraph()
    const source = createTestNode(graph, [], ['MODEL'])
    const target = createTestNode(graph, ['MODEL'])

    connectWithHiddenLink(
      createHost(),
      graph,
      { nodeId: source.id, slot: 0 },
      { nodeId: target.id, slot: 0 }
    )

    expect(getOutputName(graph, source.id, 0)).toBe(source.outputs[0].name)
  })

  it('adds and connects a node whose output has no name, leaving it unnamed', () => {
    const graph = new LGraph()
    const reroute = new LGraphNode('Reroute')
    reroute.addOutput('', '*')
    const target = createTestNode(graph, ['MODEL'])

    graph.add(reroute)
    connectWithHiddenLink(
      createHost(),
      graph,
      { nodeId: reroute.id, slot: 0 },
      { nodeId: target.id, slot: 0 }
    )

    expect(inputLink(graph, target.id, 0)?.origin_id).toBe(reroute.id)
    expect(getOutputName(graph, reroute.id, 0)).toBeUndefined()
  })

  it('keeps a separate name for each output of a node that repeats a slot name', () => {
    const graph = new LGraph()
    const node = createTestNode(graph, [], ['IMAGE', 'IMAGE'])
    for (const output of node.outputs) output.name = 'IMAGE'
    const host = createHost()

    setOutputName(host, graph, { nodeId: node.id, slot: 0 }, 'first')
    setOutputName(host, graph, { nodeId: node.id, slot: 1 }, 'second')

    expect([0, 1].map((slot) => getOutputName(graph, node.id, slot))).toEqual([
      'first',
      'second'
    ])
    expect(node.serialize().properties?.outputNames).toEqual({
      IMAGE: { name: 'first', label: 'first' },
      'IMAGE#1': { name: 'second', label: 'second' }
    })
  })

  it('shows the current output name on its hidden links, except a link with its own label', () => {
    const graph = new LGraph()
    const source = createTestNode(graph, [], ['MODEL'])
    const a = createTestNode(graph, ['MODEL'])
    const b = createTestNode(graph, ['MODEL'])
    const host = createHost()
    const output = { nodeId: source.id, slot: 0 }
    connectWithHiddenLink(host, graph, output, { nodeId: a.id, slot: 0 })
    connectWithHiddenLink(host, graph, output, { nodeId: b.id, slot: 0 })
    const labelled = inputLink(graph, b.id, 0)
    assert.exists(labelled)
    useLinkPresentationStore().patch(graphScopeOf(graph), labelled.id, {
      label: 'custom'
    })

    setOutputName(host, graph, output, 'backbone')

    expect(badgeTexts(graph)).toEqual(new Set(['backbone', 'custom']))
  })

  it('groups outputs labelled alike under the label, one entry per node, and offers only type-compatible outputs', () => {
    const graph = new LGraph()
    const first = createTestNode(graph, [], ['MODEL'], 'Loader A')
    const latent = createTestNode(graph, [], ['LATENT'], 'Latent')
    const any = createTestNode(graph, [], ['*'], 'Anything')
    const clip = createTestNode(graph, [], ['CLIP'], 'Clip')
    const target = createTestNode(graph, ['MODEL,LATENT'], [], 'Sampler')
    const host = createHost()
    for (const node of [first, latent])
      setOutputName(host, graph, { nodeId: node.id, slot: 0 }, 'model')
    const second = first.clone()
    assert.exists(second)
    second.title = 'Loader B'
    graph.add(second)
    setOutputName(host, graph, { nodeId: any.id, slot: 0 }, 'wild')
    setOutputName(host, graph, { nodeId: clip.id, slot: 0 }, 'text')

    const picker = getNamedOutputPicker(
      graph,
      { nodeId: target.id, slot: 0 },
      () => {}
    )

    expect(labels(picker)).toEqual([
      {
        model: [
          `Latent #${latent.id}`,
          `Loader A #${first.id}`,
          `Loader B #${second.id}`
        ]
      },
      `wild (Anything #${any.id})`
    ])
  })

  it('offers only unconnected, type-compatible inputs as targets of an output', () => {
    const graph = new LGraph()
    const source = createTestNode(graph, [], ['MODEL'], 'Loader')
    const target = createTestNode(graph, ['MODEL', 'CLIP', 'MODEL'], [], 'T')
    connectWithHiddenLink(
      createHost(),
      graph,
      { nodeId: source.id, slot: 0 },
      { nodeId: target.id, slot: 2 }
    )

    const picker = getInputTargetPicker(
      graph,
      { nodeId: source.id, slot: 0 },
      () => {}
    )

    expect(labels(picker)).toEqual([{ [`T #${target.id}`]: ['input_0'] }])
  })

  it.for([0.4, 1])(
    'keeps an output name with no links through schema %s',
    (version) => {
      const graph = new LGraph()
      const source = createTestNode(graph, [], ['MODEL'])
      setOutputName(
        createHost(),
        graph,
        { nodeId: source.id, slot: 0 },
        'backbone'
      )

      const restored = new LGraph()
      restored.configure(
        structuredClone(
          version === 0.4 ? graph.serialize() : graph.asSerialisable()
        )
      )

      expect(getOutputName(restored, source.id, 0)).toBe('backbone')
    }
  )

  it('copies output names with their node, keeping the label and suffixing the name apart from every same-type name', () => {
    const graph = new LGraph()
    const source = createTestNode(graph, [], ['MODEL'])
    setOutputName(
      createHost(),
      graph,
      { nodeId: source.id, slot: 0 },
      'backbone'
    )
    const copy = source.clone()
    assert.exists(copy)
    graph.add(copy)
    const copyOfCopy = copy.clone()
    assert.exists(copyOfCopy)

    graph.add(copyOfCopy)

    expect(
      [source, copy, copyOfCopy].map(
        (node) => node.serialize().properties?.outputNames
      )
    ).toEqual([
      { output_0: { name: 'backbone', label: 'backbone' } },
      { output_0: { name: 'backbone#1', label: 'backbone' } },
      { output_0: { name: 'backbone#1#1', label: 'backbone' } }
    ])
  })

  it('rebinds a name taken by another same-type output, moving its named links in one undo step', () => {
    const graph = new LGraph()
    const [first, second, third] = [1, 2, 3].map((n) =>
      createTestNode(graph, [], ['CLIP'], `Loader ${n}`)
    )
    const encoders = [1, 2, 3, 4].map((n) =>
      createTestNode(graph, ['CLIP'], [], `Encode ${n}`)
    )
    const host = createHost()
    setOutputName(host, graph, { nodeId: first.id, slot: 0 }, 'clip_one')
    setOutputName(
      host,
      graph,
      { nodeId: second.id, slot: 0 },
      'clip_the_second'
    )
    encoders.forEach((encoder, index) =>
      connectWithHiddenLink(
        host,
        graph,
        { nodeId: (index < 2 ? first : second).id, slot: 0 },
        { nodeId: encoder.id, slot: 0 }
      )
    )
    const events: string[] = []

    setOutputName(
      createHost(events),
      graph,
      { nodeId: third.id, slot: 0 },
      'clip_one'
    )

    const scope = graphScopeOf(graph)
    expect(
      encoders.map((encoder) => {
        const link = inputLink(graph, encoder.id, 0)
        return (
          link && {
            origin: link.origin_id,
            presentation: useLinkPresentationStore().getPresentation(
              scope,
              link.id
            )
          }
        )
      })
    ).toEqual([
      { origin: third.id, presentation: { hidden: true } },
      { origin: third.id, presentation: { hidden: true } },
      { origin: second.id, presentation: { hidden: true } },
      { origin: second.id, presentation: { hidden: true } }
    ])
    expect(
      [first, second, third].map((node) => getOutputName(graph, node.id, 0))
    ).toEqual([undefined, 'clip_the_second', 'clip_one'])
    expect(first.outputs[0].links ?? []).toEqual([])
    expect(events).toEqual(['before', 'after'])
  })

  it.for([
    {
      dragged: 'the output slot',
      links: 'all' as const,
      origins: ['to', 'to', 'to'],
      names: [undefined, 'clip_one']
    },
    {
      dragged: 'the name badge',
      links: [0, 1],
      origins: ['to', 'to', 'from'],
      names: [undefined, 'clip_one']
    },
    {
      dragged: 'a labelled link badge',
      links: [2],
      origins: ['from', 'from', 'to'],
      names: ['clip_one', undefined]
    }
  ])(
    'shift-dragging $dragged to another output moves those links and the name they show',
    ({ links, origins, names }) => {
      const graph = new LGraph()
      const from = createTestNode(graph, [], ['CLIP'], 'From')
      const to = createTestNode(graph, [], ['CLIP'], 'To')
      to.pos = [0, 400]
      to.updateArea()
      const encoders = [0, 1, 2].map((n) =>
        createTestNode(graph, ['CLIP'], [], `Encode ${n}`)
      )
      const host = createHost()
      setOutputName(host, graph, { nodeId: from.id, slot: 0 }, 'clip_one')
      for (const encoder of encoders)
        connectWithHiddenLink(
          host,
          graph,
          { nodeId: from.id, slot: 0 },
          { nodeId: encoder.id, slot: 0 }
        )
      const linkIds = encoders.map((encoder) => {
        const link = inputLink(graph, encoder.id, 0)
        assert.exists(link)
        return link.id
      })
      useLinkPresentationStore().patch(graphScopeOf(graph), linkIds[2], {
        label: 'mine'
      })
      const connector = new LinkConnector(() => {})

      connector.moveOutputLink(
        graph,
        from,
        from.outputs[0],
        links === 'all' ? undefined : links.map((index) => linkIds[index])
      )
      connector.dropLinks(
        graph,
        createMockCanvasPointerEvent(to.pos[0] + to.size[0] / 2, to.pos[1] + 16)
      )

      expect(
        encoders.map((encoder) => {
          const origin = inputLink(graph, encoder.id, 0)?.origin_id
          return origin === to.id ? 'to' : origin === from.id ? 'from' : origin
        })
      ).toEqual(origins)
      expect(
        [from, to].map((node) => getOutputName(graph, node.id, 0))
      ).toEqual(names)
    }
  )
})
