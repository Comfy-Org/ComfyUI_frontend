import { assert, describe, expect, it, onTestFinished } from 'vitest'

import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { inputLink, outputLinks } from '@/lib/litegraph/src/node/slotLinks'

import { applyGraphRewrite } from './graphRewrite'
import type { RewriteNode } from './graphRewrite'

function addNode(graph: LGraph, name: string) {
  const node = new LGraphNode(name)
  node.addInput('input', 'STRING')
  node.addOutput('output', 'STRING')
  graph.add(node)
  return node
}

describe('retained rewrite connections', () => {
  it('keeps the named output when onAdded reorders replacement ports', () => {
    const graph = new LGraph()
    const old = addNode(graph, 'Old')
    const sink = addNode(graph, 'Sink')
    const original = old.connect(0, sink, 0)
    LiteGraph.registerNodeType(
      'RepairReorderedOutput',
      class extends LGraphNode {
        constructor() {
          super('Reordered output')
          this.addOutput('wanted', 'STRING')
          this.addOutput('other', 'STRING')
        }

        override onAdded() {
          this.outputs.reverse()
        }
      },
    )
    const replacement: RewriteNode = {
      type: 'RepairReorderedOutput',
      widgets: {},
    }

    expect(
      applyGraphRewrite(graph, {
        remove: [old],
        nodes: [replacement],
        outputs: [
          {
            from: { node: old, slot: old.outputs[0] },
            to: { node: replacement, output: 'wanted' },
          },
        ],
      }),
    ).toBe(true)

    const link = inputLink(graph, sink.id, 0)
    assert.exists(link)
    expect(link).toBe(original)
    expect(
      graph.getNodeById(link.origin_id)?.outputs[link.origin_slot].name,
    ).toBe('wanted')
  })

  it('refuses a port index that changed after admission', () => {
    const graph = new LGraph()
    const first = addNode(graph, 'First')
    const second = addNode(graph, 'Second')
    const old = addNode(graph, 'Old')
    old.addInput('second', 'STRING')
    const target = addNode(graph, 'Target')
    const wanted = target.addInput('wanted', 'STRING')
    const other = addNode(graph, 'Other')
    target.onConnectInput = (slot) => slot === 1
    const original = first.connect(0, old, 0)
    second.connect(0, old, 1)
    second.onConnectOutput = () => {
      target.removeInput(0)
      target.addInput('different', 'STRING')
      return true
    }

    expect(
      applyGraphRewrite(graph, {
        remove: [old],
        nodes: [],
        inputs: [
          {
            from: { node: old, slot: old.inputs[0] },
            to: { node: target, slot: wanted },
          },
          {
            from: { node: old, slot: old.inputs[1] },
            to: { node: other, slot: other.inputs[0] },
          },
        ],
      }),
    ).toBe(false)

    expect(inputLink(graph, old.id, 0)).toBe(original)
    expect(
      inputLink(graph, target.id, target.inputs.indexOf(wanted)),
    ).toBeUndefined()
  })

  it('refuses a destination removed by its admission callback', () => {
    const graph = new LGraph()
    const source = addNode(graph, 'Source')
    const old = addNode(graph, 'Old')
    const target = addNode(graph, 'Target')
    const original = source.connect(0, old, 0)
    target.onConnectInput = () => {
      graph.remove(target)
      return true
    }

    expect(
      applyGraphRewrite(graph, {
        remove: [old],
        nodes: [],
        inputs: [
          {
            from: { node: old, slot: old.inputs[0] },
            to: { node: target, slot: target.inputs[0] },
          },
        ],
      }),
    ).toBe(false)

    expect(inputLink(graph, old.id, 0)).toBe(original)
    expect(graph.getNodeById(old.id)).toBe(old)
    expect(graph.serialize().links).toHaveLength(1)
  })

  it('does not add a retained edge to an occupied single-link event output', () => {
    const graph = new LGraph()
    const source = addNode(graph, 'Source')
    const old = addNode(graph, 'Old')
    const incumbent = addNode(graph, 'Incumbent')
    const target = addNode(graph, 'Target')
    source.outputs[0].type = LiteGraph.EVENT
    old.outputs[0].type = LiteGraph.EVENT
    incumbent.inputs[0].type = LiteGraph.ACTION
    target.inputs[0].type = LiteGraph.ACTION
    const existing = source.connect(0, incumbent, 0)
    const original = old.connect(0, target, 0)
    const previous = LiteGraph.allow_multi_output_for_events
    onTestFinished(() => {
      LiteGraph.allow_multi_output_for_events = previous
    })
    LiteGraph.allow_multi_output_for_events = false

    expect(
      applyGraphRewrite(graph, {
        remove: [old],
        nodes: [],
        outputs: [
          {
            from: { node: old, slot: old.outputs[0] },
            to: { node: source, slot: source.outputs[0] },
          },
        ],
      }),
    ).toBe(false)

    expect(outputLinks(graph, source.id, 0)).toEqual([existing])
    expect(inputLink(graph, target.id, 0)).toBe(original)
  })

  it('preserves a callback-created link with the same endpoints during rollback', () => {
    const graph = new LGraph()
    const source = addNode(graph, 'Source')
    const target = addNode(graph, 'Target')
    let replacement: ReturnType<LGraphNode['connect']> | undefined
    let reentered = false
    source.onConnectionsChange = (_kind, _slot, connected) => {
      if (connected && !reentered) {
        reentered = true
        replacement = source.connect(0, target, 0)
      }
    }

    expect(
      applyGraphRewrite(graph, {
        remove: [],
        nodes: [],
        connect: [
          {
            from: { node: source, slot: source.outputs[0] },
            to: { node: target, slot: target.inputs[0] },
          },
        ],
      }),
    ).toBe(false)

    assert.exists(replacement)
    expect(inputLink(graph, target.id, 0)).toBe(replacement)
    expect(graph.links.size).toBe(1)
  })
})
