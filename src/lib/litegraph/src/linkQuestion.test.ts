import { describe, expect, it, onTestFinished } from 'vitest'

import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'

import { registerLinkRule, restoringLinks } from './linkQuestion'

function linkedPair() {
  const graph = new LGraph()
  const from = new LGraphNode('From')
  from.addOutput('out', 'IMAGE')
  const to = new LGraphNode('To')
  to.addInput('in', 'IMAGE')
  graph.add(from)
  graph.add(to)
  return { graph, from, to }
}

function refuseAll(asked: unknown[][]) {
  const dispose = registerLinkRule((output, input) => {
    asked.push([output.node, output.index, input.node, input.index])
    return false
  })
  onTestFinished(dispose)
  return dispose
}

describe('a link rule', () => {
  it('refuses a link between two node slots until it is disposed', () => {
    const { graph, from, to } = linkedPair()
    const asked: unknown[][] = []
    const dispose = refuseAll(asked)

    expect(from.connect(0, to, 0)).toBeNull()
    expect(graph.links.size).toBe(0)
    expect(asked).toEqual([[from, 0, to, 0]])

    dispose()

    expect(from.connect(0, to, 0)).not.toBeNull()
    expect(graph.links.size).toBe(1)
    expect(asked).toHaveLength(1)
  })

  it('is not asked while links are restored', () => {
    const { graph, from, to } = linkedPair()
    const asked: unknown[][] = []
    refuseAll(asked)

    restoringLinks(() => from.connect(0, to, 0))

    expect(graph.links.size).toBe(1)
    expect(asked).toEqual([])
  })
})
