import { NodeSlotType } from '@comfyorg/graph-model/globalEnums'
import { reportError } from '@comfyorg/telemetry/reportError'
import { assert, expect, it, onTestFinished, vi } from 'vitest'

import { createTestNode } from './__fixtures__/nodeHelpers'
import { LGraph, LiteGraph } from './litegraph'
import type { LLink } from './LLink'

it.for([false, true])('balances connection history when veto=%s', (veto) => {
  const graph = new LGraph()
  const source = createTestNode(graph, [], ['STRING'])
  const target = createTestNode(graph, ['STRING'])
  let depth = 1
  const closedAt: number[] = []
  graph.onBeforeChange = () => depth++
  graph.onAfterChange = () => {
    depth--
    closedAt.push(depth)
  }

  const link = source.connectSlots(
    source.outputs[0],
    target,
    target.inputs[0],
    undefined,
    {
      beforeCommit: () => !veto,
    },
  )

  expect(Boolean(link)).toBe(!veto)
  expect(depth).toBe(1)
  expect(closedAt).not.toContain(0)
})

function connectRetypedString(adjust: (link: LLink) => void = () => {}) {
  const graph = new LGraph()
  const source = createTestNode(graph, [], ['STRING'])
  const target = createTestNode(graph, ['STRING', 'INT'])
  const link = source.connectSlots(
    source.outputs[0],
    target,
    target.inputs[0],
    undefined,
    {
      beforeCommit: (link) => {
        source.outputs[0].type = 'INT'
        target.inputs[0].type = 'INT'
        adjust(link)
      },
    },
  )
  return { graph, target, link }
}

it('commits a link whose ports change type before commit', () => {
  const { target, link } = connectRetypedString()
  expect(target.getInputLink(1)).toBeNull()
  expect(target.getInputLink(0)).toBe(link)
  expect(link?.type).toBe('INT')
})

it('refuses a link retargeted to another slot before commit', () => {
  const { graph, target, link } = connectRetypedString((link) => {
    link.target_slot = 1
  })
  expect(target.getInputLink(1)).toBeNull()
  expect(link).toBeNull()
  expect(graph.links.size).toBe(0)
})

it('keeps event replacement in one outer history bracket', () => {
  const previous = LiteGraph.allow_multi_output_for_events
  onTestFinished(() => {
    LiteGraph.allow_multi_output_for_events = previous
  })
  LiteGraph.allow_multi_output_for_events = false
  const graph = new LGraph()
  const source = createTestNode(graph, [], [LiteGraph.EVENT])
  const oldTarget = createTestNode(graph, [LiteGraph.ACTION])
  const target = createTestNode(graph, [LiteGraph.ACTION])
  source.connect(0, oldTarget, 0)
  let depth = 0
  const checkpoints: number[] = []
  graph.onBeforeChange = () => depth++
  graph.onAfterChange = () => {
    if (--depth === 0) checkpoints.push(graph.links.size)
  }

  const link = source.connect(0, target, 0)

  expect(target.getInputLink(0)).toBe(link)
  expect(oldTarget.getInputLink(0)).toBeFalsy()
  expect(checkpoints).toEqual([1])
  expect(depth).toBe(0)
})

it('captures the exact provisional link before a throwing observer replaces it', () => {
  const graph = new LGraph()
  const source = createTestNode(graph, [], ['STRING'])
  const target = createTestNode(graph, ['STRING'])
  let captured: LLink | undefined
  let replacement: LLink | null | undefined
  const failure = new Error('connected observer failed')
  source.onConnectionsChange = (_kind, _slot, connected) => {
    if (!connected || replacement) return
    source.onConnectionsChange = undefined
    replacement = source.connect(0, target, 0)
    throw failure
  }
  const beforeCommit = (link: LLink) => {
    captured = link
    expect(graph.getLink(link.id)).toBeUndefined()
  }

  expect(() =>
    source.connectSlots(
      source.outputs[0],
      target,
      target.inputs[0],
      undefined,
      { beforeCommit },
    ),
  ).toThrow(failure)

  assert.exists(captured)
  assert.exists(replacement)
  expect(captured).not.toBe(replacement)
  expect(graph.getLink(captured.id)).toBeUndefined()
  expect(target.getInputLink(0)).toBe(replacement)
})

it.for([
  { direction: 'input', kind: NodeSlotType.INPUT, thrower: 'removed' },
  { direction: 'input', kind: NodeSlotType.OUTPUT, thrower: 'source' },
  { direction: 'output', kind: NodeSlotType.INPUT, thrower: 'target' },
  { direction: 'output', kind: NodeSlotType.OUTPUT, thrower: 'removed' },
] as const)(
  'finishes removal despite throwing $direction observer at endpoint $kind',
  ({ kind: throwingKind, thrower }) => {
    const graph = new LGraph()
    const source = createTestNode(graph, [], ['STRING'])
    const removed = createTestNode(graph, ['STRING'], ['STRING'])
    const target = createTestNode(graph, ['STRING'])
    const secondTarget = createTestNode(graph, ['STRING'])
    const unrelated = createTestNode(graph, [], ['STRING'])
    const unrelatedTarget = createTestNode(graph, ['STRING'])
    source.connect(0, removed, 0)
    removed.connect(0, target, 0)
    removed.connect(0, secondTarget, 0)
    const notified = vi.fn()
    const onRemoved = vi.fn()
    removed.onRemoved = onRemoved
    source.onConnectionsChange = notified
    removed.onConnectionsChange = notified
    target.onConnectionsChange = notified
    secondTarget.onConnectionsChange = notified
    const throwingNode = { source, removed, target }[thrower]
    const failure = new Error('disconnect observer failed')
    throwingNode.onConnectionsChange = (kind, _slot, connected) => {
      notified()
      if (connected || kind !== throwingKind) return
      unrelated.connect(0, unrelatedTarget, 0)
      unrelated.connect(0, removed, 0)
      throw failure
    }
    let depth = 1
    graph.onBeforeChange = () => depth++
    graph.onAfterChange = () => depth--

    expect(() => graph.remove(removed)).not.toThrow()

    expect(graph.getNodeById(removed.id)).toBeNull()
    expect(removed.graph).toBeNull()
    expect(onRemoved).toHaveBeenCalledOnce()
    expect(notified).toHaveBeenCalledTimes(6)
    expect(depth).toBe(1)
    expect(
      [...graph.links.values()].map((link) => [link.origin_id, link.target_id]),
    ).toEqual([[unrelated.id, unrelatedTarget.id]])
    expect(reportError).toHaveBeenCalledOnce()
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({ errors: expect.arrayContaining([failure]) }),
      expect.objectContaining({ errorType: 'failure_removing_graph_node' }),
    )
  },
)

it.for([NodeSlotType.INPUT, NodeSlotType.OUTPUT])(
  'preserves ordinary disconnect exceptions from endpoint %s',
  (kind) => {
    const graph = new LGraph()
    const source = createTestNode(graph, [], ['STRING'])
    const target = createTestNode(graph, ['STRING'])
    source.connect(0, target, 0)
    const failure = new Error('ordinary disconnect failed')
    const observer = (endpoint: NodeSlotType) => {
      if (endpoint === kind) throw failure
    }
    source.onConnectionsChange = observer
    target.onConnectionsChange = observer

    expect(() => source.disconnectOutput(0)).toThrow(failure)
    expect(reportError).not.toHaveBeenCalled()
  },
)

it('closes removal history when onRemoved throws after detaching the node', () => {
  const graph = new LGraph()
  const node = createTestNode(graph)
  const failure = new Error('onRemoved failed')
  node.onRemoved = () => {
    throw failure
  }
  let depth = 1
  graph.onBeforeChange = () => depth++
  graph.onAfterChange = () => depth--

  expect(() => graph.remove(node)).toThrow(failure)

  expect(node.graph).toBeNull()
  expect(depth).toBe(1)
})

it('closes removal history when before-removed dispatch throws', () => {
  const graph = new LGraph()
  const node = createTestNode(graph)
  const failure = new Error('before-removed failed')
  vi.spyOn(graph.events, 'dispatch').mockImplementation(() => {
    throw failure
  })
  let depth = 1
  graph.onBeforeChange = () => depth++
  graph.onAfterChange = () => depth--

  expect(() => graph.remove(node)).toThrow(failure)

  expect(depth).toBe(1)
})
