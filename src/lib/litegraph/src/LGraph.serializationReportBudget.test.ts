import { test, vi } from 'vitest'

import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { toNodeId } from '@comfyorg/graph-model/nodeId'

const mockReportError = vi.hoisted(() => vi.fn())
vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: mockReportError
}))

test('returns live nodes after the 200-report budget is exhausted', ({
  expect
}) => {
  const graph = new LGraph()
  graph.add(new LGraphNode('Registered'))

  for (let id = 2; id <= 201; id++) {
    const node = new LGraphNode('Detached')
    node.id = toNodeId(id)
    graph._nodes.push(node)
    graph.serialize()
    graph._nodes.pop()
  }

  const overBudget = new LGraphNode('Over budget')
  overBudget.id = toNodeId(202)
  graph._nodes.push(overBudget)
  const serialized = graph.serialize()

  expect(mockReportError).toHaveBeenCalledTimes(200)
  expect(serialized.nodes.map(({ title }) => title)).toEqual([
    'Registered',
    'Over budget'
  ])
})
