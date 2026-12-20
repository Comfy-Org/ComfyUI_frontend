import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  SUBGRAPH_INPUT_ID,
  SUBGRAPH_OUTPUT_ID,
} from '@/lib/litegraph/src/constants'
import {
  ExecutableNodeDTO,
  LGraph,
  LGraphEventMode,
  LGraphNode,
  LLink,
} from '@/lib/litegraph/src/litegraph'
import type { ExecutableLGraphNode } from '@/lib/litegraph/src/litegraph'
import { toLinkId } from '@comfyorg/graph-model/linkId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import type { reportError } from '@comfyorg/telemetry/reportError'
import { useWidgetValueStore } from '@/stores/widgetValueStore'

import {
  createNestedSubgraphs,
  createTestSubgraph,
  createTestSubgraphNode,
  resetSubgraphFixtureState,
} from './__fixtures__/subgraphHelpers'

const mockReportError = vi.hoisted(() => vi.fn<typeof reportError>())
vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: mockReportError,
}))

beforeEach(() => {
  resetSubgraphFixtureState()
  mockReportError.mockClear()
})

describe('ExecutableNodeDTO Creation', () => {
  it('should create DTO from regular node', () => {
    const graph = new LGraph()
    const node = new LGraphNode('Test Node')
    node.addInput('in', 'number')
    node.addOutput('out', 'string')
    graph.add(node)

    const executableNodes = new Map()
    const dto = new ExecutableNodeDTO(node, [], executableNodes, undefined)

    expect(dto.node).toBe(node)
    expect(dto.subgraphNodePath).toEqual([])
    expect(dto.subgraphNode).toBeUndefined()
    expect(dto.id).toBe(node.id.toString())
  })

  it('should create DTO with subgraph path', () => {
    const graph = new LGraph()
    const node = new LGraphNode('Inner Node')
    node.id = toNodeId(42)
    graph.add(node)
    const subgraphPath = ['10', '20'] as const

    const dto = new ExecutableNodeDTO(node, subgraphPath, new Map(), undefined)

    expect(dto.subgraphNodePath).toBe(subgraphPath)
    expect(dto.id).toBe('10:20:42')
  })

  it('should clone input slot data', () => {
    const graph = new LGraph()
    const node = new LGraphNode('Test Node')
    node.addInput('input1', 'number')
    node.addInput('input2', 'string')
    graph.add(node)
    const source = new LGraphNode('Source')
    source.addOutput('out', 'number')
    graph.add(source)
    const link = source.connect(0, node, 0)!

    const dto = new ExecutableNodeDTO(node, [], new Map(), undefined)

    expect(dto.inputs).toHaveLength(2)
    expect(dto.inputs[0].name).toBe('input1')
    expect(dto.inputs[0].type).toBe('number')
    expect(dto.inputs[0].linkId).toBe(link.id)
    expect(dto.inputs[1].name).toBe('input2')
    expect(dto.inputs[1].type).toBe('string')
    expect(dto.inputs[1].linkId).toBeNull()

    expect(dto.inputs).not.toBe(node.inputs)
  })

  it('should inherit graph reference', () => {
    const graph = new LGraph()
    const node = new LGraphNode('Test Node')
    graph.add(node)

    const dto = new ExecutableNodeDTO(node, [], new Map(), undefined)

    expect(dto.graph).toBe(graph)
  })

  it('should wrap applyToGraph method if present', () => {
    const graph = new LGraph()
    const node = new LGraphNode('Test Node')
    const mockApplyToGraph = vi.fn()
    Object.assign(node, { applyToGraph: mockApplyToGraph })
    graph.add(node)

    const dto = new ExecutableNodeDTO(node, [], new Map(), undefined)

    expect(dto.applyToGraph).toBeDefined()

    const args = ['arg1', 'arg2']
    ;(dto.applyToGraph as (...args: unknown[]) => void)(args[0], args[1])

    expect(mockApplyToGraph).toHaveBeenCalledWith(args[0], args[1])
  })

  it("should not create applyToGraph wrapper if method doesn't exist", () => {
    const graph = new LGraph()
    const node = new LGraphNode('Test Node')
    graph.add(node)

    const dto = new ExecutableNodeDTO(node, [], new Map(), undefined)

    expect(dto.applyToGraph).toBeUndefined()
  })
})

describe('ExecutableNodeDTO Path-Based IDs', () => {
  it('should generate simple ID for root node', () => {
    const graph = new LGraph()
    const node = new LGraphNode('Root Node')
    node.id = toNodeId(5)
    graph.add(node)

    const dto = new ExecutableNodeDTO(node, [], new Map(), undefined)

    expect(dto.id).toBe('5')
  })

  it('should generate path-based ID for nested node', () => {
    const graph = new LGraph()
    const node = new LGraphNode('Nested Node')
    node.id = toNodeId(3)
    graph.add(node)
    const path = ['1', '2'] as const

    const dto = new ExecutableNodeDTO(node, path, new Map(), undefined)

    expect(dto.id).toBe('1:2:3')
  })

  it('should handle deep nesting paths', () => {
    const graph = new LGraph()
    const node = new LGraphNode('Deep Node')
    node.id = toNodeId(99)
    graph.add(node)
    const path = ['1', '2', '3', '4', '5'] as const

    const dto = new ExecutableNodeDTO(node, path, new Map(), undefined)

    expect(dto.id).toBe('1:2:3:4:5:99')
  })

  it('should handle string and number IDs consistently', () => {
    const graph = new LGraph()
    const node1 = new LGraphNode('Node 1')
    node1.id = toNodeId(10)
    graph.add(node1)

    const node2 = new LGraphNode('Node 2')
    node2.id = toNodeId(20)
    graph.add(node2)

    const dto1 = new ExecutableNodeDTO(node1, ['5'], new Map(), undefined)
    const dto2 = new ExecutableNodeDTO(node2, ['5'], new Map(), undefined)

    expect(dto1.id).toBe('5:10')
    expect(dto2.id).toBe('5:20')
  })
})

describe('ExecutableNodeDTO Input Resolution', () => {
  it('should return undefined for unconnected inputs', () => {
    const graph = new LGraph()
    const node = new LGraphNode('Test Node')
    node.addInput('in', 'number')
    graph.add(node)

    const dto = new ExecutableNodeDTO(node, [], new Map(), undefined)

    const resolved = dto.resolveInput(0)
    expect(resolved).toBeUndefined()
  })

  it('should throw for non-existent input slots', () => {
    const graph = new LGraph()
    const node = new LGraphNode('No Input Node')
    graph.add(node)

    const dto = new ExecutableNodeDTO(node, [], new Map(), undefined)

    expect(() => dto.resolveInput(0)).toThrow('No input found for flattened id')
  })

  it('should handle subgraph boundary inputs', () => {
    const subgraph = createTestSubgraph({
      inputs: [{ name: 'input1', type: 'number' }],
      nodeCount: 1,
    })
    const subgraphNode = createTestSubgraphNode(subgraph)

    const innerNode = subgraph.nodes[0]
    const dto = new ExecutableNodeDTO(innerNode, ['1'], new Map(), subgraphNode)

    const resolved = dto.resolveInput(0)
    expect(resolved).toBeUndefined()
  })
})

describe('ExecutableNodeDTO Output Resolution', () => {
  it('should resolve outputs for simple nodes', () => {
    const graph = new LGraph()
    const node = new LGraphNode('Test Node')
    node.addOutput('out', 'string')
    graph.add(node)

    const dto = new ExecutableNodeDTO(node, [], new Map(), undefined)

    const resolved = dto.resolveOutput(0, 'string', new Set())

    expect(resolved).toBeDefined()
    expect(resolved?.node).toBe(dto)
    expect(resolved?.origin_id).toBe(dto.id)
    expect(resolved?.origin_slot).toBe(0)
  })

  it('should resolve cross-boundary outputs in subgraphs', () => {
    const subgraph = createTestSubgraph({
      outputs: [{ name: 'output1', type: 'string' }],
      nodeCount: 1,
    })
    const subgraphNode = createTestSubgraphNode(subgraph)

    const innerNode = subgraph.nodes[0]
    const dto = new ExecutableNodeDTO(innerNode, ['1'], new Map(), subgraphNode)

    const resolved = dto.resolveOutput(0, 'string', new Set())

    expect(resolved).toBeDefined()
  })

  it('resolves a node with no outputs to itself', () => {
    const graph = new LGraph()
    const node = new LGraphNode('No Output Node')
    graph.add(node)

    const dto = new ExecutableNodeDTO(node, [], new Map(), undefined)

    const resolved = dto.resolveOutput(0, 'string', new Set())
    expect(resolved).toBeDefined()
    expect(resolved?.node).toBe(dto)
    expect(resolved?.origin_slot).toBe(0)
  })
})

describe('Muted node output resolution', () => {
  it('should return undefined for NEVER mode nodes', () => {
    const graph = new LGraph()
    const node = new LGraphNode('Muted Node')
    node.addOutput('out', 'string')
    node.mode = LGraphEventMode.NEVER
    graph.add(node)

    const dto = new ExecutableNodeDTO(node, [], new Map(), undefined)
    const resolved = dto.resolveOutput(0, 'string', new Set())

    expect(resolved).toBeUndefined()
  })

  it('should return undefined for muted subgraph nodes without throwing', () => {
    const subgraph = createTestSubgraph({
      outputs: [{ name: 'out', type: 'IMAGE' }],
      nodeCount: 1,
    })
    const subgraphNode = createTestSubgraphNode(subgraph)

    subgraphNode.mode = LGraphEventMode.NEVER

    const nodesByExecutionIdWithoutInnerNodes = new Map()
    const dto = new ExecutableNodeDTO(
      subgraphNode,
      [],
      nodesByExecutionIdWithoutInnerNodes,
      undefined,
    )
    nodesByExecutionIdWithoutInnerNodes.set(dto.id, dto)

    const resolved = dto.resolveOutput(0, 'IMAGE', new Set())
    expect(resolved).toBeUndefined()
  })

  it('should resolve undefined when input is connected to a muted node', () => {
    const graph = new LGraph()

    const mutedNode = new LGraphNode('Muted Node')
    mutedNode.addOutput('result', 'IMAGE')
    mutedNode.mode = LGraphEventMode.NEVER
    graph.add(mutedNode)

    const downstreamNode = new LGraphNode('Downstream')
    downstreamNode.addInput('input', 'IMAGE')
    graph.add(downstreamNode)

    mutedNode.connect(0, downstreamNode, 0)

    const nodeDtoMap = new Map()
    const mutedDto = new ExecutableNodeDTO(mutedNode, [], nodeDtoMap, undefined)
    nodeDtoMap.set(mutedDto.id, mutedDto)

    const downstreamDto = new ExecutableNodeDTO(
      downstreamNode,
      [],
      nodeDtoMap,
      undefined,
    )
    nodeDtoMap.set(downstreamDto.id, downstreamDto)

    const resolved = downstreamDto.resolveInput(0)
    expect(resolved).toBeUndefined()
  })
})

describe('Input link whose origin node does not exist', () => {
  function targetWithLinkFrom(originId: NodeId) {
    const graph = new LGraph()
    const target = new LGraphNode('Target')
    target.addInput('model', 'MODEL')
    graph.add(target)
    const link = new LLink(toLinkId(7), 'MODEL', originId, 0, target.id, 0)
    graph._addLink(link)
    target.inputs[0].link = link.id
    const nodesByExecutionId = new Map<string, ExecutableLGraphNode>()
    const dto = new ExecutableNodeDTO(target, [], nodesByExecutionId, undefined)
    nodesByExecutionId.set(dto.id, dto)
    return dto
  }

  it('skips a link from a node id that is not in the graph', () => {
    const dto = targetWithLinkFrom(toNodeId(22))

    expect(dto.resolveInput(0)).toBeUndefined()
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining('Input link has no origin node'),
      expect.objectContaining({ linkId: toLinkId(7), originId: toNodeId(22) }),
    )
  })

  it('reports a handled warning once per graph', () => {
    const dto = targetWithLinkFrom(toNodeId(22))
    dto.resolveInput(0)
    dto.resolveInput(0)

    expect(mockReportError).toHaveBeenCalledTimes(1)
    expect(mockReportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        errorType: 'error_resolving_input_link_origin',
        level: 'warning',
        context: expect.objectContaining({ linkId: toLinkId(7) }),
      }),
    )

    targetWithLinkFrom(toNodeId(23)).resolveInput(0)
    expect(mockReportError).toHaveBeenCalledTimes(2)
  })

  it('skips a link whose origin id was minted from an object', () => {
    const dto = targetWithLinkFrom(toNodeId(String({ id: 3 })))

    expect(() => dto.resolveInput(0)).not.toThrow()
    expect(dto.resolveInput(0)).toBeUndefined()
  })
})

describe('Subgraph output whose inner link has no origin node', () => {
  function subgraphNodeWithInnerLink(originId: NodeId) {
    const subgraph = createTestSubgraph({
      inputs: [{ name: 'in', type: 'IMAGE' }],
      outputs: [{ name: 'images', type: 'IMAGE' }],
      nodeCount: 1,
    })
    const subgraphNode = createTestSubgraphNode(subgraph)
    const innerLink = new LLink(
      toLinkId(9),
      'IMAGE',
      originId,
      0,
      SUBGRAPH_OUTPUT_ID,
      0,
    )
    vi.spyOn(subgraphNode, 'resolveSubgraphOutputLink').mockReturnValue(
      innerLink.resolve(subgraph),
    )
    return subgraphNode
  }

  it('resolves to nothing with a warning instead of throwing', () => {
    const subgraphNode = subgraphNodeWithInnerLink(toNodeId(632))
    const nodesByExecutionId = new Map<string, ExecutableLGraphNode>()
    const dto = new ExecutableNodeDTO(
      subgraphNode,
      [],
      nodesByExecutionId,
      undefined,
    )
    nodesByExecutionId.set(dto.id, dto)

    expect(dto.resolveOutput(0, 'IMAGE', new Set())).toBeUndefined()
    expect(console.warn).toHaveBeenCalled()
  })

  it('skips a pass-through link whose subgraph node input is missing', () => {
    const subgraphNode = subgraphNodeWithInnerLink(SUBGRAPH_INPUT_ID)
    subgraphNode.removeInput(0)
    const nodesByExecutionId = new Map<string, ExecutableLGraphNode>()
    const dto = new ExecutableNodeDTO(
      subgraphNode,
      [],
      nodesByExecutionId,
      undefined,
    )
    nodesByExecutionId.set(dto.id, dto)

    expect(dto.resolveOutput(0, 'IMAGE', new Set())).toBeUndefined()
  })

  it('forwards a pass-through link to the subgraph node input', () => {
    const subgraphNode = subgraphNodeWithInnerLink(SUBGRAPH_INPUT_ID)
    const parentGraph = subgraphNode.graph!
    const source = new LGraphNode('Source')
    source.addOutput('out', 'IMAGE')
    parentGraph.add(source)
    parentGraph.add(subgraphNode)
    source.connect(0, subgraphNode, 0)

    const nodesByExecutionId = new Map<string, ExecutableLGraphNode>()
    const sourceDto = new ExecutableNodeDTO(
      source,
      [],
      nodesByExecutionId,
      undefined,
    )
    const dto = new ExecutableNodeDTO(
      subgraphNode,
      [],
      nodesByExecutionId,
      undefined,
    )
    nodesByExecutionId.set(sourceDto.id, sourceDto)
    nodesByExecutionId.set(dto.id, dto)

    expect(dto.resolveOutput(0, 'IMAGE', new Set())).toMatchObject({
      node: sourceDto,
      origin_slot: 0,
    })
  })
  it('returns the promoted widget value for an unlinked pass-through input', () => {
    const subgraphNode = subgraphNodeWithInnerLink(SUBGRAPH_INPUT_ID)
    const id = widgetId(subgraphNode.rootGraph.id, subgraphNode.id, 'in')
    useWidgetValueStore().registerWidget(id, {
      type: 'number',
      value: 7,
      options: {},
    })
    subgraphNode.inputs[0].widgetId = id
    const nodesByExecutionId = new Map<string, ExecutableLGraphNode>()
    const dto = new ExecutableNodeDTO(
      subgraphNode,
      [],
      nodesByExecutionId,
      undefined,
    )
    nodesByExecutionId.set(dto.id, dto)

    expect(dto.resolveOutput(0, 'IMAGE', new Set())).toMatchObject({
      origin_slot: -1,
      widgetInfo: { value: 7 },
    })
  })

  it('resolves to nothing for an unlinked pass-through input with no widget', () => {
    const subgraphNode = subgraphNodeWithInnerLink(SUBGRAPH_INPUT_ID)
    const nodesByExecutionId = new Map<string, ExecutableLGraphNode>()
    const dto = new ExecutableNodeDTO(
      subgraphNode,
      [],
      nodesByExecutionId,
      undefined,
    )
    nodesByExecutionId.set(dto.id, dto)

    expect(dto.resolveOutput(0, 'IMAGE', new Set())).toBeUndefined()
  })
})

describe('Bypass node output resolution', () => {
  it('should still resolve bypass for BYPASS mode nodes', () => {
    const graph = new LGraph()

    const upstreamNode = new LGraphNode('Upstream')
    upstreamNode.addOutput('out', 'IMAGE')
    graph.add(upstreamNode)

    const bypassedNode = new LGraphNode('Bypassed')
    bypassedNode.addInput('in', 'IMAGE')
    bypassedNode.addOutput('out', 'IMAGE')
    bypassedNode.mode = LGraphEventMode.BYPASS
    graph.add(bypassedNode)

    upstreamNode.connect(0, bypassedNode, 0)

    const nodeDtoMap = new Map()
    const upstreamDto = new ExecutableNodeDTO(
      upstreamNode,
      [],
      nodeDtoMap,
      undefined,
    )
    nodeDtoMap.set(upstreamDto.id, upstreamDto)

    const bypassedDto = new ExecutableNodeDTO(
      bypassedNode,
      [],
      nodeDtoMap,
      undefined,
    )
    nodeDtoMap.set(bypassedDto.id, bypassedDto)

    const resolved = bypassedDto.resolveOutput(0, 'IMAGE', new Set())
    expect(resolved).toBeDefined()
    expect(resolved?.node).toBe(upstreamDto)
  })

  it.for(['*', ''])(
    'resolves to nothing for a bypassed node with no inputs (target type %j)',
    (type) => {
      const graph = new LGraph()
      const bypassedNode = new LGraphNode('Bypassed loader')
      bypassedNode.addOutput('out', 'IMAGE')
      bypassedNode.mode = LGraphEventMode.BYPASS
      graph.add(bypassedNode)

      const bypassedDto = new ExecutableNodeDTO(
        bypassedNode,
        [],
        new Map(),
        undefined,
      )

      expect(bypassedDto.resolveOutput(0, type, new Set())).toBeUndefined()
      expect(console.warn).toHaveBeenCalledWith(
        expect.stringContaining('No input types match'),
        bypassedDto,
      )
    },
  )
})

describe('ALWAYS mode node output resolution', () => {
  it('should attempt normal resolution for ALWAYS mode nodes', () => {
    const graph = new LGraph()
    const node = new LGraphNode('Normal Node')
    node.addOutput('out', 'IMAGE')
    node.mode = LGraphEventMode.ALWAYS
    graph.add(node)

    const nodeDtoMap = new Map()
    const dto = new ExecutableNodeDTO(node, [], nodeDtoMap, undefined)
    nodeDtoMap.set(dto.id, dto)

    const resolved = dto.resolveOutput(0, 'IMAGE', new Set())
    expect(resolved).toBeDefined()
    expect(resolved?.node).toBe(dto)
    expect(resolved?.origin_slot).toBe(0)
  })
})

describe('Virtual node resolveVirtualOutput', () => {
  it('should resolve through resolveVirtualOutput when implemented', () => {
    const graph = new LGraph()

    const sourceNode = new LGraphNode('Source')
    sourceNode.addOutput('out', 'IMAGE')
    graph.add(sourceNode)

    const virtualNode = new LGraphNode('Virtual Get')
    virtualNode.addOutput('out', 'IMAGE')
    virtualNode.isVirtualNode = true
    virtualNode.resolveVirtualOutput = () => ({ node: sourceNode, slot: 0 })
    graph.add(virtualNode)

    const nodeDtoMap = new Map()
    const sourceDto = new ExecutableNodeDTO(
      sourceNode,
      [],
      nodeDtoMap,
      undefined,
    )
    nodeDtoMap.set(sourceDto.id, sourceDto)

    const virtualDto = new ExecutableNodeDTO(
      virtualNode,
      [],
      nodeDtoMap,
      undefined,
    )
    nodeDtoMap.set(virtualDto.id, virtualDto)

    const resolved = virtualDto.resolveOutput(0, 'IMAGE', new Set())
    expect(resolved).toBeDefined()
    expect(resolved?.node).toBe(sourceDto)
    expect(resolved?.origin_slot).toBe(0)
  })

  it('should throw when resolveVirtualOutput returns a node with no matching DTO', () => {
    const graph = new LGraph()

    const unmappedNode = new LGraphNode('Unmapped Source')
    unmappedNode.addOutput('out', 'IMAGE')
    graph.add(unmappedNode)

    const virtualNode = new LGraphNode('Virtual Get')
    virtualNode.addOutput('out', 'IMAGE')
    virtualNode.isVirtualNode = true
    virtualNode.resolveVirtualOutput = () => ({
      node: unmappedNode,
      slot: 0,
    })
    graph.add(virtualNode)

    const nodeDtoMap = new Map()
    const virtualDto = new ExecutableNodeDTO(
      virtualNode,
      [],
      nodeDtoMap,
      undefined,
    )
    nodeDtoMap.set(virtualDto.id, virtualDto)

    expect(() => virtualDto.resolveOutput(0, 'IMAGE', new Set())).toThrow(
      'No DTO found for virtual source node',
    )
  })

  it('should fall through to getInputLink when resolveVirtualOutput returns undefined', () => {
    const graph = new LGraph()

    const virtualNode = new LGraphNode('Virtual Passthrough')
    virtualNode.addOutput('out', 'IMAGE')
    virtualNode.isVirtualNode = true
    virtualNode.resolveVirtualOutput = () => undefined
    graph.add(virtualNode)

    const nodeDtoMap = new Map()
    const virtualDto = new ExecutableNodeDTO(
      virtualNode,
      [],
      nodeDtoMap,
      undefined,
    )
    nodeDtoMap.set(virtualDto.id, virtualDto)

    const spy = vi.spyOn(virtualNode, 'getInputLink')
    const resolved = virtualDto.resolveOutput(0, 'IMAGE', new Set())
    expect(resolved).toBeUndefined()
    expect(spy).toHaveBeenCalledWith(0)
  })
})

describe('ExecutableNodeDTO Properties', () => {
  it('should provide access to basic properties', () => {
    const graph = new LGraph()
    const node = new LGraphNode('Test Node')
    node.id = toNodeId(42)
    node.addInput('input', 'number')
    node.addOutput('output', 'string')
    graph.add(node)

    const dto = new ExecutableNodeDTO(node, ['1', '2'], new Map(), undefined)

    expect(dto.id).toBe('1:2:42')
    expect(dto.type).toBe(node.type)
    expect(dto.title).toBe(node.title)
    expect(dto.mode).toBe(node.mode)
    expect(dto.isVirtualNode).toBe(node.isVirtualNode)
  })

  it('should provide access to input information', () => {
    const graph = new LGraph()
    const node = new LGraphNode('Test Node')
    node.addInput('testInput', 'number')
    graph.add(node)
    const source = new LGraphNode('Source')
    source.addOutput('out', 'number')
    graph.add(source)
    const link = source.connect(0, node, 0)!

    const dto = new ExecutableNodeDTO(node, [], new Map(), undefined)

    expect(dto.inputs).toBeDefined()
    expect(dto.inputs).toHaveLength(1)
    expect(dto.inputs[0].name).toBe('testInput')
    expect(dto.inputs[0].type).toBe('number')
    expect(dto.inputs[0].linkId).toBe(link.id)
  })
})

describe('ExecutableNodeDTO Memory Efficiency', () => {
  it('should create lightweight objects', () => {
    const graph = new LGraph()
    const node = new LGraphNode('Test Node')
    node.addInput('in1', 'number')
    node.addInput('in2', 'string')
    node.addOutput('out1', 'number')
    node.addOutput('out2', 'string')
    graph.add(node)

    const dto = new ExecutableNodeDTO(node, ['1'], new Map(), undefined)

    expect(dto.node, 'DTO references the node instead of copying it').toBe(node)
    expect(dto.subgraphNodePath).toEqual(['1'])
    expect(dto.inputs).toHaveLength(2)

    // oxlint-disable-next-line no-prototype-builtins
    expect(dto.hasOwnProperty('outputs')).toBe(false)
    // oxlint-disable-next-line no-prototype-builtins
    expect(dto.hasOwnProperty('widgets')).toBe(false)
  })

  it('should drop local references without explicit disposal', () => {
    const graph = new LGraph()
    const nodes: ExecutableNodeDTO[] = []

    for (let i = 0; i < 100; i++) {
      const node = new LGraphNode(`Node ${i}`)
      node.id = toNodeId(i)
      graph.add(node)
      const dto = new ExecutableNodeDTO(node, ['parent'], new Map(), undefined)
      nodes.push(dto)
    }

    expect(nodes).toHaveLength(100)

    nodes.length = 0

    expect(nodes).toHaveLength(0)
  })

  it('should not retain unnecessary references', () => {
    const subgraph = createTestSubgraph({ nodeCount: 1 })
    const subgraphNode = createTestSubgraphNode(subgraph)
    const innerNode = subgraph.nodes[0]

    const dto = new ExecutableNodeDTO(innerNode, ['1'], new Map(), subgraphNode)

    expect(dto.node).toBe(innerNode)
    expect(dto.subgraphNode).toBe(subgraphNode)
    expect(dto.graph).toBe(innerNode.graph)

    // oxlint-disable-next-line no-prototype-builtins
    expect(dto.hasOwnProperty('parentGraph')).toBe(false)
    // oxlint-disable-next-line no-prototype-builtins
    expect(dto.hasOwnProperty('rootGraph')).toBe(false)
  })
})

describe('ExecutableNodeDTO Integration', () => {
  it('should work with SubgraphNode flattening', () => {
    const subgraph = createTestSubgraph({ nodeCount: 3 })
    const subgraphNode = createTestSubgraphNode(subgraph)

    const flattened = subgraphNode.getInnerNodes(new Map())

    const idPattern = new RegExp(`^${subgraphNode.id}:\\d+$`)
    expect(flattened).toHaveLength(3)
    expect(flattened[0]).toBeInstanceOf(ExecutableNodeDTO)
    expect(flattened[0].id).toMatch(idPattern)
  })

  it('should handle nested subgraph flattening', () => {
    const nested = createNestedSubgraphs({
      depth: 2,
      nodesPerLevel: 1,
    })

    const rootSubgraphNode = nested.subgraphNodes[0]
    const executableNodes = new Map()
    const flattened = rootSubgraphNode.getInnerNodes(executableNodes)

    expect(flattened.length).toBeGreaterThan(0)
    const hierarchicalIds = flattened.filter((dto) => dto.id.includes(':'))
    expect(hierarchicalIds.length).toBeGreaterThan(0)
  })

  it('should preserve original node properties through DTO', () => {
    const graph = new LGraph()
    const originalNode = new LGraphNode('Original')
    originalNode.id = toNodeId(123)
    originalNode.addInput('test', 'number')
    originalNode.properties = { value: 42 }
    graph.add(originalNode)

    const dto = new ExecutableNodeDTO(
      originalNode,
      ['parent'],
      new Map(),
      undefined,
    )

    expect(Number(dto.node.id)).toBe(123)
    expect(dto.node.inputs).toHaveLength(1)
    expect(dto.node.properties.value).toBe(42)

    expect(dto.id).toBe('parent:123')
  })

  it('should handle execution context correctly', () => {
    const subgraph = createTestSubgraph()
    const subgraphNode = createTestSubgraphNode(subgraph, { id: 99 })
    const innerNode = new LGraphNode('Inner')
    innerNode.id = toNodeId(55)
    subgraph.add(innerNode)

    const dto = new ExecutableNodeDTO(
      innerNode,
      ['99'],
      new Map(),
      subgraphNode,
    )

    expect(dto.id).toBe('99:55')
    expect(Number(dto.node.id)).toBe(55)
    expect(Number(dto.subgraphNode?.id)).toBe(99)
  })
})

describe('ExecutableNodeDTO Scale Testing', () => {
  it('should create DTOs at scale', () => {
    const graph = new LGraph()
    const dtos: ExecutableNodeDTO[] = []
    const bulkAddLikeConfigure = { skipComputeOrder: true }

    for (let i = 0; i < 1000; i++) {
      const node = new LGraphNode(`Node ${i}`)
      node.id = toNodeId(i)
      node.addInput('in', 'number')
      graph.add(node, bulkAddLikeConfigure)

      const dto = new ExecutableNodeDTO(node, ['parent'], new Map(), undefined)
      dtos.push(dto)
    }

    expect(dtos).toHaveLength(1000)
    expect(dtos[0].id).toBe('parent:0')
    expect(dtos[999].id).toBe('parent:999')
    expect(dtos.every((dto, i) => dto.id === `parent:${i}`)).toBe(true)
  })

  it('should handle complex path generation correctly', () => {
    const graph = new LGraph()
    const node = new LGraphNode('Deep Node')
    node.id = toNodeId(999)
    graph.add(node)

    const testCases = [
      { depth: 1, expectedId: '1:999' },
      { depth: 3, expectedId: '1:2:3:999' },
      { depth: 5, expectedId: '1:2:3:4:5:999' },
      { depth: 10, expectedId: '1:2:3:4:5:6:7:8:9:10:999' },
    ]

    for (const testCase of testCases) {
      const path = Array.from({ length: testCase.depth }, (_, i) =>
        (i + 1).toString(),
      )
      const dto = new ExecutableNodeDTO(node, path, new Map(), undefined)
      expect(dto.id).toBe(testCase.expectedId)
    }
  })
})
