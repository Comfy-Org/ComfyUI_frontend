import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { reportError as mockReportError } from '@comfyorg/telemetry/reportError'
import { test } from 'vitest'

import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'

function exhaustMismatchReportBudget(graph: LGraph) {
  for (let id = 2; id <= 201; id++) {
    const node = new LGraphNode('Detached')
    node.id = toNodeId(id)
    graph._nodes.push(node)
    graph.serialize()
    graph._nodes.pop()
  }
}

test('returns live nodes after the 200-report budget is exhausted', ({
  expect,
}) => {
  const graph = new LGraph()
  graph.add(new LGraphNode('Registered'))

  exhaustMismatchReportBudget(graph)

  const overBudget = new LGraphNode('Over budget')
  overBudget.id = toNodeId(202)
  graph._nodes.push(overBudget)
  const serialized = graph.serialize()

  expect(mockReportError).toHaveBeenCalledTimes(200)
  expect(serialized.nodes.map(({ title }) => title)).toEqual([
    'Registered',
    'Over budget',
  ])
})
