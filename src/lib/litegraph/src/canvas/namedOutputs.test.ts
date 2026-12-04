import { assert, describe, expect, it, vi } from 'vitest'

import { LGraph } from '@/lib/litegraph/src/litegraph'
import { createTestNode } from '@/lib/litegraph/src/__fixtures__/nodeHelpers'
import { inputLink, outputLinkIds } from '@/lib/litegraph/src/node/slotLinks'
import { useLinkPresentationStore } from '@/stores/linkPresentationStore'
import { useOutputNameStore } from '@/stores/outputNameStore'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'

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
  return entries.map(({ label, children }) =>
    children ? { [label]: labels(children) } : label
  )
}

describe('named outputs', () => {
  it('connects an input to a named output with one hidden link carrying the name, in one undo step', () => {
    const graph = new LGraph()
    const source = createTestNode(graph, [], ['MODEL'], 'Loader')
    const target = createTestNode(graph, ['MODEL'], [], 'Sampler')
    const events: string[] = []
    const scope = graphScopeOf(graph)
    setOutputName(
      createHost(),
      graph,
      { nodeId: source.id, slot: 0 },
      ' model '
    )

    const connected = connectWithHiddenLink(
      createHost(events),
      graph,
      { nodeId: source.id, slot: 0 },
      { nodeId: target.id, slot: 0 }
    )

    const link = inputLink(graph, target.id, 0)
    assert.exists(link)
    expect(connected).toBe(true)
    expect(link.origin_id).toBe(source.id)
    expect(link.type).toBe('MODEL')
    expect(useLinkPresentationStore().getPresentation(scope, link.id)).toEqual({
      hidden: true,
      label: 'model'
    })
    expect(events).toEqual(['before', 'after'])
  })

  it('renames the hidden links of an output when the output is renamed', () => {
    const graph = new LGraph()
    const source = createTestNode(graph, [], ['MODEL'])
    const a = createTestNode(graph, ['MODEL'])
    const b = createTestNode(graph, ['MODEL'])
    const host = createHost()
    const output = { nodeId: source.id, slot: 0 }
    connectWithHiddenLink(host, graph, output, { nodeId: a.id, slot: 0 })
    connectWithHiddenLink(host, graph, output, { nodeId: b.id, slot: 0 })

    setOutputName(host, graph, output, 'backbone')

    const scope = graphScopeOf(graph)
    expect(
      outputLinkIds(graph, source.id, 0).map(
        (id) => useLinkPresentationStore().getPresentation(scope, id)?.label
      )
    ).toEqual(['backbone', 'backbone'])
  })

  it('groups same-name outputs by node and offers only type-compatible outputs', () => {
    const graph = new LGraph()
    const first = createTestNode(graph, [], ['MODEL'], 'Loader A')
    const second = createTestNode(graph, [], ['MODEL'], 'Loader B')
    const any = createTestNode(graph, [], ['*'], 'Anything')
    const clip = createTestNode(graph, [], ['CLIP'], 'Clip')
    const target = createTestNode(graph, ['MODEL,LATENT'], [], 'Sampler')
    const host = createHost()
    for (const node of [first, second])
      setOutputName(host, graph, { nodeId: node.id, slot: 0 }, 'model')
    setOutputName(host, graph, { nodeId: any.id, slot: 0 }, 'wild')
    setOutputName(host, graph, { nodeId: clip.id, slot: 0 }, 'text')

    const picker = getNamedOutputPicker(
      graph,
      { nodeId: target.id, slot: 0 },
      () => {}
    )

    expect(labels(picker)).toEqual([
      { model: [`Loader A #${first.id}`, `Loader B #${second.id}`] },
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

      expect(
        useOutputNameStore().getName(graphScopeOf(restored), source.id, 0)
      ).toBe('backbone')
    }
  )
})
