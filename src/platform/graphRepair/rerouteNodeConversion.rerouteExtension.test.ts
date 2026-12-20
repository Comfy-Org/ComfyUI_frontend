import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { WorkflowJSON04 } from '@comfyorg/graph-model/workflowSchema'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'

import { rerouteNodeExtension } from '@/extensions/core/rerouteNode'
import { LGraph } from '@/lib/litegraph/src/litegraph'
import { inputLink } from '@/lib/litegraph/src/node/slotLinks'
import { useApp } from '@/scripts/appInstance'

import {
  convertRerouteNodes,
  planRerouteNodeConversion,
} from './rerouteNodeConversion'

vi.mock(import('@/scripts/appInstance'), () => ({ useApp: vi.fn() }))
vi.mock(import('@comfyorg/telemetry/reportError'))

const intThroughTwoReroutesIntoFloat: WorkflowJSON04 = {
  version: 0.4,
  last_node_id: 4,
  last_link_id: 3,
  nodes: [
    {
      id: 1,
      type: 'IntSource',
      pos: [0, 0],
      size: [80, 30],
      flags: {},
      order: 0,
      mode: 0,
      properties: {},
      outputs: [{ name: 'out', type: 'INT', links: [1] }],
    },
    {
      id: 2,
      type: 'Reroute',
      pos: [100, 0],
      size: [75, 26],
      flags: {},
      order: 1,
      mode: 0,
      properties: {},
      inputs: [{ name: '', type: '*', link: 1 }],
      outputs: [{ name: '', type: 'INT', links: [2] }],
    },
    {
      id: 3,
      type: 'Reroute',
      pos: [200, 0],
      size: [75, 26],
      flags: {},
      order: 2,
      mode: 0,
      properties: {},
      inputs: [{ name: '', type: '*', link: 2 }],
      outputs: [{ name: '', type: 'INT', links: [3] }],
    },
    {
      id: 4,
      type: 'FloatTarget',
      pos: [300, 0],
      size: [80, 30],
      flags: {},
      order: 3,
      mode: 0,
      properties: {},
      inputs: [{ name: 'in', type: 'FLOAT', link: 3 }],
    },
  ],
  links: [
    [1, 1, 0, 2, 0, 'INT'],
    [2, 2, 0, 3, 0, 'INT'],
    [3, 3, 0, 4, 0, 'INT'],
  ],
  groups: [],
  config: {},
  extra: {},
}

describe('Reroute node conversion with the Reroute extension registered', () => {
  it('keeps the output link of a downstream Reroute node it skips', async () => {
    localStorage.setItem('Comfy.RerouteNode.DefaultVisibility', 'true')
    await rerouteNodeExtension.registerCustomNodes!(fromPartial({}))
    let configuringGraph = true
    vi.mocked(useApp).mockReturnValue(
      fromPartial({
        get configuringGraph() {
          return configuringGraph
        },
      }),
    )
    const graph = new LGraph()
    graph.configure(JSON.parse(JSON.stringify(intThroughTwoReroutesIntoFloat)))
    configuringGraph = false

    const plan = planRerouteNodeConversion(graph, graph.nodes)
    expect(
      plan.skipped.map(({ node, reason }) => [String(node.id), reason]),
    ).toEqual([['3', 'typeMismatch']])

    expect(convertRerouteNodes(graph, plan.convertible)).toBe(1)
    expect(String(inputLink(graph, toNodeId(3), 0)?.origin_id)).toBe('1')
    expect(String(inputLink(graph, toNodeId(4), 0)?.origin_id)).toBe('3')
  })
})
