import type { DefaultConnectionColors } from '@comfyorg/graph-model/interfaces'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { LGraphNode } from '@/lib/litegraph/src/litegraph'

import {
  createTestSubgraph,
  resetSubgraphFixtureState,
} from './__fixtures__/subgraphHelpers'

interface MockColorContext {
  defaultInputColor: string
  defaultOutputColor: string
  getConnectedColor: ReturnType<typeof vi.fn>
  getDisconnectedColor: ReturnType<typeof vi.fn>
}

describe('SubgraphSlot visual feedback', () => {
  let mockCtx: CanvasRenderingContext2D
  let mockColorContext: MockColorContext
  let globalAlphaValues: number[]

  beforeEach(() => {
    resetSubgraphFixtureState()

    globalAlphaValues = []

    const mockContext = {
      _globalAlpha: 1,
      get globalAlpha() {
        return this._globalAlpha
      },
      set globalAlpha(value: number) {
        this._globalAlpha = value
        globalAlphaValues.push(value)
      },
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      beginPath: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      rect: vi.fn(),
      fillText: vi.fn(),
    }
    mockCtx =
      mockContext as Partial<CanvasRenderingContext2D> as CanvasRenderingContext2D

    mockColorContext = {
      defaultInputColor: '#FF0000',
      defaultOutputColor: '#00FF00',
      getConnectedColor: vi.fn().mockReturnValue('#0000FF'),
      getDisconnectedColor: vi.fn().mockReturnValue('#AAAAAA'),
    } as Partial<MockColorContext> as MockColorContext
  })

  it('should render SubgraphInput slots with full opacity when dragging from compatible slot', () => {
    const subgraph = createTestSubgraph()
    const node = new LGraphNode('TestNode')
    node.addInput('in', 'number')
    subgraph.add(node)

    const subgraphInput = subgraph.addInput('value', 'number')

    const nodeInput = node.inputs[0]

    subgraphInput.draw({
      ctx: mockCtx,
      colorContext:
        mockColorContext as Partial<DefaultConnectionColors> as DefaultConnectionColors,
      fromSlot: nodeInput,
      editorAlpha: 1,
    })

    expect(globalAlphaValues).not.toContain(0.4)
  })

  it('should render SubgraphInput slots with 40% opacity when dragging from another SubgraphInput, as both act as outputs inside the subgraph', () => {
    const subgraph = createTestSubgraph()

    const subgraphInput1 = subgraph.addInput('value1', 'number')
    const subgraphInput2 = subgraph.addInput('value2', 'number')

    subgraphInput2.draw({
      ctx: mockCtx,
      colorContext:
        mockColorContext as Partial<DefaultConnectionColors> as DefaultConnectionColors,
      fromSlot: subgraphInput1,
      editorAlpha: 1,
    })

    expect(globalAlphaValues).toContain(0.4)
  })

  it('should render SubgraphOutput slots with full opacity when dragging from compatible slot', () => {
    const subgraph = createTestSubgraph()
    const node = new LGraphNode('TestNode')
    node.addOutput('out', 'number')
    subgraph.add(node)

    const subgraphOutput = subgraph.addOutput('result', 'number')

    const nodeOutput = node.outputs[0]

    subgraphOutput.draw({
      ctx: mockCtx,
      colorContext:
        mockColorContext as Partial<DefaultConnectionColors> as DefaultConnectionColors,
      fromSlot: nodeOutput,
      editorAlpha: 1,
    })

    expect(globalAlphaValues).not.toContain(0.4)
  })

  it('should render SubgraphOutput slots with 40% opacity when dragging from another SubgraphOutput, as both act as inputs inside the subgraph', () => {
    const subgraph = createTestSubgraph()

    const subgraphOutput1 = subgraph.addOutput('result1', 'number')
    const subgraphOutput2 = subgraph.addOutput('result2', 'number')

    subgraphOutput2.draw({
      ctx: mockCtx,
      colorContext:
        mockColorContext as Partial<DefaultConnectionColors> as DefaultConnectionColors,
      fromSlot: subgraphOutput1,
      editorAlpha: 1,
    })

    expect(globalAlphaValues).toContain(0.4)
  })

  it('should render slots with 40% opacity when dragging between incompatible types', () => {
    const subgraph = createTestSubgraph()
    const node = new LGraphNode('TestNode')
    node.addOutput('string_output', 'string')
    subgraph.add(node)

    const subgraphOutput = subgraph.addOutput('result', 'number')

    const nodeStringOutput = node.outputs[0]

    subgraphOutput.draw({
      ctx: mockCtx,
      colorContext:
        mockColorContext as Partial<DefaultConnectionColors> as DefaultConnectionColors,
      fromSlot: nodeStringOutput,
      editorAlpha: 1,
    })

    expect(globalAlphaValues).toContain(0.4)
  })
})
