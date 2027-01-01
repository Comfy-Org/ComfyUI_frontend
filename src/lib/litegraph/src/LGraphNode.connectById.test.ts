import {
  LGraphEventMode,
  NodeSlotType,
} from '@comfyorg/graph-model/globalEnums'
import { toLinkId } from '@comfyorg/graph-model/linkId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { reportError } from '@comfyorg/telemetry/reportError'
import { afterEach, assert, describe, expect, it, vi } from 'vitest'

import { createTestNode } from '@/lib/litegraph/src/__fixtures__/nodeHelpers'
import { LGraph, LiteGraph } from '@/lib/litegraph/src/litegraph'

function sourceAndTarget() {
  const graph = new LGraph()
  const source = createTestNode(graph, [], ['CLIP'], 'Source')
  const target = createTestNode(graph, ['CLIP'], [], 'Target')
  return { graph, source, target }
}

describe('LGraphNode.connect', () => {
  it('rewires to the id remembered from a link after a disconnect', () => {
    const { source, target } = sourceAndTarget()
    const original = source.connect(0, target, 0)
    assert.exists(original)
    const targetId = original.target_id
    const targetSlot = original.target_slot
    expect(typeof targetId).toBe('string')

    source.disconnectOutput(0)
    expect(target.getInputLink(0)).toBeFalsy()

    const restored = source.connect(0, targetId, targetSlot)

    expect(restored?.target_id).toBe(target.id)
    expect(target.getInputLink(0)).toBe(restored)
    expect(reportError).not.toHaveBeenCalled()
  })

  it('still accepts a numeric id', () => {
    const { source, target } = sourceAndTarget()

    const link = source.connect(0, Number(target.id), 0)

    expect(link?.target_id).toBe(target.id)
  })

  it.for([
    {
      name: 'unknown string id',
      targetId: toNodeId(999),
      reportedTargetId: '999',
      message: 'Connect: no node with id 999 in this graph',
    },
    {
      name: 'unknown numeric id',
      targetId: 999,
      reportedTargetId: '999',
      message: 'Connect: no node with id 999 in this graph',
    },
    {
      name: 'null target',
      targetId: null,
      reportedTargetId: null,
      message: 'Connect: target node is null',
    },
  ])(
    'reports and refuses $name, leaving links unchanged',
    ({ targetId, reportedTargetId, message }) => {
      const { graph, source, target } = sourceAndTarget()
      const saved = source.connect(0, target, 0)
      assert.exists(saved)

      expect(source.connect(0, targetId, 0)).toBeNull()

      expect(graph.getLink(saved.id)).toBe(saved)
      expect(target.getInputLink(0)).toBe(saved)
      expect(reportError).toHaveBeenCalledExactlyOnceWith(new Error(message), {
        errorType: 'error_connecting_node',
        surface: 'graph',
        context: {
          graphId: graph.id,
          sourceNodeId: source.id,
          sourceNodeType: source.type,
          targetNodeId: reportedTargetId,
        },
      })
    },
  )
  it('reports a repeated missing target once per graph', () => {
    const { source } = sourceAndTarget()

    source.connect(0, toNodeId(999), 0)
    source.connect(0, toNodeId(999), 0)

    expect(reportError).toHaveBeenCalledTimes(1)
  })

  it('reports undefined and null JavaScript targets as the same missing target', () => {
    const { graph, source, target } = sourceAndTarget()
    const saved = source.connect(0, target, 0)
    assert.exists(saved)

    expect(Reflect.apply(source.connect, source, [0, undefined, 0])).toBeNull()
    expect(source.connect(0, null, 0)).toBeNull()

    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      new Error('Connect: target node is null'),
      expect.objectContaining({
        context: expect.objectContaining({ targetNodeId: null }),
      }),
    )
    expect(graph.getLink(saved.id)).toBe(saved)
    expect(target.getInputLink(0)).toBe(saved)
  })

  describe('EVENT input sentinel', () => {
    const original = LiteGraph.do_add_triggers_slots
    afterEach(() => {
      LiteGraph.do_add_triggers_slots = original
    })

    it('creates and connects the trigger input when enabled', () => {
      LiteGraph.do_add_triggers_slots = true
      const graph = new LGraph()
      const source = createTestNode(graph, [], [LiteGraph.EVENT], 'Source')
      const target = createTestNode(graph, [], [], 'Target')

      const link = source.connect(0, target, LiteGraph.EVENT)

      assert.exists(link)
      expect(target.mode).toBe(LGraphEventMode.ON_TRIGGER)
      expect(target.inputs.map((input) => input.name)).toEqual(['onTrigger'])
      expect(target.outputs.map((output) => output.name)).toEqual([
        'onExecuted',
      ])
      expect(link.target_slot).toBe(0)
      expect(target.getInputLink(0)).toBe(link)
      expect(reportError).not.toHaveBeenCalled()
    })

    it.for([
      {
        name: 'trigger creation disabled',
        enabled: false,
        output: 0,
        reports: 0,
      },
      { name: 'invalid output', enabled: true, output: -1, reports: 1 },
    ])(
      'leaves the target unchanged with $name',
      ({ enabled, output, reports }) => {
        LiteGraph.do_add_triggers_slots = enabled
        const graph = new LGraph()
        const source = createTestNode(graph, [], [LiteGraph.EVENT], 'Source')
        const target = createTestNode(graph, [], [], 'Target')

        expect(source.connect(output, target, LiteGraph.EVENT)).toBeNull()

        expect(target.mode).toBe(LGraphEventMode.ALWAYS)
        expect(target.inputs).toEqual([])
        expect(target.outputs).toEqual([])
        expect(source.outputs[0].links).toBeNull()
        expect(reportError).toHaveBeenCalledTimes(reports)
      },
    )
  })

  describe('single-link event outputs', () => {
    const original = LiteGraph.allow_multi_output_for_events
    afterEach(() => {
      LiteGraph.allow_multi_output_for_events = original
    })

    function eventSetup() {
      LiteGraph.allow_multi_output_for_events = false
      const graph = new LGraph()
      const source = createTestNode(graph, [], [LiteGraph.EVENT], 'Source')
      const a = createTestNode(graph, [LiteGraph.ACTION], [], 'A')
      const b = createTestNode(graph, [LiteGraph.ACTION], [], 'B')
      const clip = createTestNode(graph, ['CLIP'], [], 'Clip')
      return { graph, source, a, b, clip }
    }

    it('keeps the existing link when the replacement type is refused', () => {
      const { source, a, clip } = eventSetup()
      const existing = source.connect(0, a, 0)
      assert.exists(existing)

      const refused = source.connect(0, clip.id, 0)

      expect(refused).toBeNull()
      expect(a.getInputLink(0)).toBe(existing)
      expect(source.outputs[0].links).toEqual([existing.id])
    })

    it('keeps the existing link when the target refuses the connection', () => {
      const { source, a, b } = eventSetup()
      const existing = source.connect(0, a, 0)
      assert.exists(existing)
      b.onConnectInput = () => false

      expect(source.connect(0, b.id, 0)).toBeNull()
      expect(a.getInputLink(0)).toBe(existing)
    })

    it('keeps the existing link when the requested link id is taken', () => {
      const { source, a, b } = eventSetup()
      const existing = source.connect(0, a, 0)
      assert.exists(existing)

      expect(
        source.connect(0, b.id, 0, undefined, { requestedId: existing.id }),
      ).toBeNull()
      expect(a.getInputLink(0)).toBe(existing)
    })

    it('keeps the existing link when the requested link id is the sentinel', () => {
      const { source, a, b } = eventSetup()
      const existing = source.connect(0, a, 0)
      assert.exists(existing)

      expect(
        source.connect(0, b.id, 0, undefined, { requestedId: toLinkId(-1) }),
      ).toBeNull()
      expect(a.getInputLink(0)).toBe(existing)
      expect(source.outputs[0].links).toEqual([existing.id])
    })

    it('refuses instead of connecting the wrong output when a disconnect callback removes a slot', () => {
      LiteGraph.allow_multi_output_for_events = false
      const graph = new LGraph()
      const source = createTestNode(
        graph,
        [],
        [LiteGraph.EVENT, LiteGraph.EVENT],
        'Source',
      )
      const a = createTestNode(graph, [LiteGraph.ACTION], [], 'A')
      const b = createTestNode(graph, [LiteGraph.ACTION], [], 'B')
      const kept = source.outputs[1]
      assert.exists(source.connect(0, a, 0))
      source.onConnectionsChange = (type, index, connected) => {
        if (type === NodeSlotType.OUTPUT && index === 0 && !connected)
          source.removeOutput(0)
      }

      expect(source.connect(0, b.id, 0)).toBeNull()

      expect(source.outputs).toEqual([kept])
      expect(kept.links ?? []).toEqual([])
      expect(b.getInputLink(0)).toBeFalsy()
      expect(graph.links.size).toBe(0)
      expect(reportError).toHaveBeenCalledExactlyOnceWith(
        new Error('Connect: endpoints changed during disconnect callbacks'),
        expect.objectContaining({
          errorType: 'error_connecting_node',
          surface: 'graph',
          context: expect.objectContaining({
            graphId: graph.id,
            sourceNodeId: source.id,
            targetNodeId: b.id,
            outputIndex: 0,
            inputIndex: 0,
          }),
        }),
      )
    })

    it.for([
      {
        name: 'removes the proposed input slot',
        mutate: ({ b }: ReturnType<typeof eventSetup>) => {
          b.removeInput(0)
        },
      },
      {
        name: 'changes the proposed input to an incompatible type',
        mutate: ({ b }: ReturnType<typeof eventSetup>) => {
          b.inputs[0].type = 'CLIP'
        },
      },
      {
        name: 'removes the source from the graph',
        mutate: ({ graph, source }: ReturnType<typeof eventSetup>) => {
          graph.remove(source)
        },
      },
      {
        name: 'removes the proposed target from the graph',
        mutate: ({ graph, b }: ReturnType<typeof eventSetup>) => {
          graph.remove(b)
        },
      },
    ])(
      'refuses the replacement when the disconnect callback $name',
      ({ mutate }) => {
        const setup = eventSetup()
        const { graph, source, a, b } = setup
        assert.exists(source.connect(0, a, 0))
        const disconnects: number[] = []
        a.onConnectionsChange = (type, index, connected) => {
          if (type !== NodeSlotType.INPUT || connected) return
          disconnects.push(index)
          mutate(setup)
        }

        expect(source.connect(0, b.id, 0)).toBeNull()

        expect(disconnects).toEqual([0])
        expect(a.getInputLink(0)).toBeFalsy()
        expect(source.outputs[0].links ?? []).toEqual([])
        expect(graph.links.size).toBe(0)
        if (b.graph) expect(b.getInputLink(0)).toBeFalsy()
        expect(reportError).toHaveBeenCalledExactlyOnceWith(
          new Error('Connect: endpoints changed during disconnect callbacks'),
          expect.objectContaining({
            errorType: 'error_connecting_node',
            surface: 'graph',
            context: expect.objectContaining({
              graphId: graph.id,
              sourceNodeId: source.id,
              targetNodeId: b.id,
              outputIndex: 0,
              inputIndex: 0,
            }),
          }),
        )
      },
    )

    it('notifies the replaced target when a valid replacement commits', () => {
      const { source, a, b } = eventSetup()
      assert.exists(source.connect(0, a, 0))
      const disconnects: number[] = []
      a.onConnectionsChange = (type, index, connected) => {
        if (type === NodeSlotType.INPUT && !connected) disconnects.push(index)
      }

      const replacement = source.connect(0, b.id, 0)

      assert.exists(replacement)
      expect(disconnects).toEqual([0])
      expect(b.getInputLink(0)).toBe(replacement)
    })

    it('still replaces the link when the replacement is valid', () => {
      const { source, a, b } = eventSetup()
      const existing = source.connect(0, a, 0)
      assert.exists(existing)

      const replacement = source.connect(0, b.id, 0)

      assert.exists(replacement)
      expect(a.getInputLink(0)).toBeFalsy()
      expect(b.getInputLink(0)).toBe(replacement)
      expect(source.outputs[0].links).toEqual([replacement.id])
    })
  })

  it('reports a detached source once and allows connecting after reattachment', () => {
    const { graph, source, target } = sourceAndTarget()
    graph.remove(source)

    expect(source.connect('output_0', target, 'input_0')).toBeNull()
    expect(source.connect('output_0', target, 'input_0')).toBeNull()

    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      new Error('Connect: source node does not belong to a graph'),
      {
        errorType: 'error_connecting_node',
        surface: 'graph',
        context: {
          sourceNodeId: source.id,
          sourceNodeType: source.type,
          requestedOutputSlot: 'output_0',
          targetNodeId: target.id,
          requestedInputSlot: 'input_0',
        },
      },
    )
    expect(target.getInputLink(0)).toBeFalsy()

    graph.add(source)
    const link = source.connect(0, target, 0)
    assert.exists(link)
    expect(target.getInputLink(0)).toBe(link)
    expect(reportError).toHaveBeenCalledTimes(1)
  })

  it('reports distinct detached source instances with the same id', () => {
    const first = sourceAndTarget()
    const second = sourceAndTarget()
    expect(first.source.id).toBe(second.source.id)
    first.graph.remove(first.source)
    second.graph.remove(second.source)

    expect(first.source.connect(0, first.target, 0)).toBeNull()
    expect(second.source.connect(0, second.target, 0)).toBeNull()

    expect(reportError).toHaveBeenCalledTimes(2)
    expect(first.target.getInputLink(0)).toBeFalsy()
    expect(second.target.getInputLink(0)).toBeFalsy()
  })

  it.for([
    {
      name: 'output index refusal',
      outputSlot: { privateData: 'extension-private-marker' },
      inputSlot: 0,
      expected: {
        requestedOutputSlot: '[object]',
        resolvedOutputIndex: '[object]',
      },
    },
    {
      name: 'null output slot',
      outputSlot: null,
      inputSlot: 0,
      expected: {
        requestedOutputSlot: '[null]',
        resolvedOutputIndex: '[null]',
      },
    },
    {
      name: 'long output name',
      outputSlot: 'x'.repeat(300),
      inputSlot: 0,
      expected: { requestedOutputSlot: 'x'.repeat(256) },
    },
    {
      name: 'long input name',
      outputSlot: 0,
      inputSlot: 'y'.repeat(300),
      expected: { requestedInputSlot: 'y'.repeat(256) },
    },
    {
      name: 'unavailable input',
      outputSlot: 0,
      inputSlot: { privateData: 'extension-private-marker' },
      expected: {
        requestedOutputSlot: 0,
        requestedInputSlot: '[object]',
        resolvedInputIndex: 1,
      },
    },
  ])(
    'bounds diagnostic slot values for $name',
    ({ outputSlot, inputSlot, expected }) => {
      const { source, target } = sourceAndTarget()
      target.onBeforeConnectInput = () => 1

      expect(
        Reflect.apply(source.connect, source, [outputSlot, target, inputSlot]),
      ).toBeNull()

      expect(reportError).toHaveBeenCalledExactlyOnceWith(
        expect.any(Error),
        expect.objectContaining({ context: expect.objectContaining(expected) }),
      )
      expect(JSON.stringify(vi.mocked(reportError).mock.calls)).not.toContain(
        'extension-private-marker',
      )
      expect(target.getInputLink(0)).toBeFalsy()
      expect(source.outputs[0].links).toBeNull()
    },
  )

  it('redacts malformed JavaScript slots for a detached source', () => {
    const { graph, source, target } = sourceAndTarget()
    graph.remove(source)
    const slot = { privateData: 'extension-private-marker' }

    expect(
      Reflect.apply(source.connect, source, [slot, target, slot]),
    ).toBeNull()

    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      new Error('Connect: source node does not belong to a graph'),
      expect.objectContaining({
        context: expect.objectContaining({
          requestedOutputSlot: '[object]',
          requestedInputSlot: '[object]',
        }),
      }),
    )
    expect(JSON.stringify(vi.mocked(reportError).mock.calls)).not.toContain(
      'extension-private-marker',
    )
    expect(target.getInputLink(0)).toBeFalsy()
  })

  it('reports an output removed by the input callback once per graph', () => {
    const { graph, source, target } = sourceAndTarget()
    target.onBeforeConnectInput = (index) => {
      source.outputs.splice(0, 1)
      return index
    }

    expect(source.connect(0, target, 0)).toBeNull()
    source.addOutput('replacement', 'CLIP')
    expect(source.connect(0, target, 0)).toBeNull()

    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      new Error('Connect: output slot unavailable'),
      expect.objectContaining({
        context: expect.objectContaining({
          graphId: graph.id,
          sourceNodeId: source.id,
          targetNodeId: target.id,
          requestedOutputSlot: 0,
          resolvedOutputIndex: 0,
          outputCount: 0,
        }),
      }),
    )
    expect(target.getInputLink(0)).toBeFalsy()
    expect(source.outputs).toEqual([])
  })

  it('connects to the input redirected by its resolved index and requested name', () => {
    const { source, target } = sourceAndTarget()
    target.addInput('redirected', 'CLIP')
    target.onBeforeConnectInput = (index, requestedSlot) =>
      requestedSlot === 'input_0' ? index + 1 : -1

    const link = source.connect('output_0', target, 'input_0')

    assert.exists(link)
    expect(link.target_slot).toBe(1)
    expect(target.getInputLink(1)).toBe(link)
    expect(target.getInputLink(0)).toBeFalsy()
    expect(reportError).not.toHaveBeenCalled()
  })

  it.for([
    { slot: 'missing_output', message: 'Connect: output slot name not found' },
    { slot: 1, message: 'Connect: output slot index out of range' },
    { slot: -1, message: 'Connect: output slot index out of range' },
    { slot: 0.5, message: 'Connect: output slot index out of range' },
    { slot: NaN, message: 'Connect: output slot index out of range' },
  ])(
    'reports the unavailable output $slot once per graph without changing links',
    ({ slot, message }) => {
      const { graph, source, target } = sourceAndTarget()
      const saved = source.connect(0, target, 0)
      assert.exists(saved)

      expect(source.connect(slot, target, 0)).toBeNull()
      expect(source.connect(slot, target, 0)).toBeNull()

      expect(reportError).toHaveBeenCalledExactlyOnceWith(new Error(message), {
        errorType: 'error_connecting_node',
        surface: 'graph',
        context: expect.objectContaining({
          graphId: graph.id,
          sourceNodeId: source.id,
          sourceNodeType: source.type,
          requestedOutputSlot: slot,
          outputCount: 1,
        }),
      })
      expect(graph.getLink(saved.id)).toBe(saved)
      expect(target.getInputLink(0)).toBe(saved)
    },
  )

  it.for([
    {
      name: 'unknown name',
      slot: 'missing_input',
      redirect: undefined,
      message: 'Connect: input slot name not found',
    },
    {
      name: 'out-of-range index',
      slot: 1,
      redirect: undefined,
      message: 'Connect: input slot unavailable',
    },
    {
      name: 'redirected index',
      slot: 'input_0',
      redirect: (): number => 1,
      message: 'Connect: input slot unavailable',
    },
    {
      name: 'negative callback index',
      slot: 0,
      redirect: (): number => -1,
      message: 'Connect: input slot unavailable',
    },
    {
      name: 'fractional callback index',
      slot: 0,
      redirect: (): number => 0.5,
      message: 'Connect: input slot unavailable',
    },
    {
      name: 'NaN callback index',
      slot: 0,
      redirect: (): number => NaN,
      message: 'Connect: input slot unavailable',
    },
  ])(
    'reports an unavailable input ($name) once per graph without changing links',
    ({ slot, redirect, message }) => {
      const { graph, source, target } = sourceAndTarget()
      const saved = source.connect(0, target, 0)
      assert.exists(saved)
      target.onBeforeConnectInput = redirect

      expect(source.connect(0, target, slot)).toBeNull()
      expect(source.connect(0, target, slot)).toBeNull()

      expect(reportError).toHaveBeenCalledExactlyOnceWith(new Error(message), {
        errorType: 'error_connecting_node',
        surface: 'graph',
        context: expect.objectContaining({
          graphId: graph.id,
          targetNodeId: target.id,
          targetNodeType: target.type,
          requestedInputSlot: slot,
          inputCount: 1,
        }),
      })
      expect(graph.getLink(saved.id)).toBe(saved)
      expect(target.getInputLink(0)).toBe(saved)
    },
  )

  it.for([
    { name: 'null', result: null },
    { name: 'false', result: false },
    { name: 'undefined', result: undefined },
    { name: 'object', result: { privateData: 'extension-private-marker' } },
  ])('silently refuses an extension veto returning $name', ({ result }) => {
    const { graph, source, target } = sourceAndTarget()
    const saved = source.connect(0, target, 0)
    assert.exists(saved)
    Object.defineProperty(target, 'onBeforeConnectInput', {
      value: () => result,
    })

    expect(source.connect(0, target, 0)).toBeNull()

    expect(reportError).not.toHaveBeenCalled()
    expect(graph.getLink(saved.id)).toBe(saved)
    expect(target.getInputLink(0)).toBe(saved)
  })

  it('identifies both graphs when an object target has no matching input', () => {
    const { graph, source } = sourceAndTarget()
    const other = sourceAndTarget()

    expect(source.connect(0, other.target, 'missing_input')).toBeNull()

    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      new Error('Connect: input slot name not found'),
      expect.objectContaining({
        context: expect.objectContaining({
          graphId: graph.id,
          targetGraphId: other.graph.id,
          targetNodeId: other.target.id,
        }),
      }),
    )
    expect(other.target.getInputLink(0)).toBeFalsy()
    expect(source.outputs[0].links).toBeNull()
  })

  it('budgets each slot refusal separately in each graph', () => {
    const first = sourceAndTarget()
    const second = sourceAndTarget()

    expect(first.source.connect('missing_output', first.target, 0)).toBeNull()
    expect(first.source.connect('other_output', first.target, 0)).toBeNull()
    expect(first.source.connect(0, first.target, 'missing_input')).toBeNull()
    expect(second.source.connect('missing_output', second.target, 0)).toBeNull()

    expect(reportError).toHaveBeenCalledTimes(3)
    expect(reportError).toHaveBeenCalledWith(
      new Error('Connect: output slot name not found'),
      expect.objectContaining({
        context: expect.objectContaining({ graphId: first.graph.id }),
      }),
    )
    expect(reportError).toHaveBeenCalledWith(
      new Error('Connect: input slot name not found'),
      expect.objectContaining({
        context: expect.objectContaining({ graphId: first.graph.id }),
      }),
    )
    expect(reportError).toHaveBeenCalledWith(
      new Error('Connect: output slot name not found'),
      expect.objectContaining({
        context: expect.objectContaining({ graphId: second.graph.id }),
      }),
    )
  })
})
