import { nodesMap } from '@comfyorg/comfy-multi-player'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { ErrorReporterDependencies } from '@comfyorg/telemetry/reportError'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'

import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import { useLitegraphService } from '@/services/litegraphService'
import { useLinkStore } from '@/stores/linkStore'
import { reportedError } from '@/testing/reportedError'
import { followedDoc } from '@/workbench/extensions/agent/crdt/__fixtures__/followedDoc'
import { LiveGraphApplier } from '@/workbench/extensions/agent/crdt/liveGraphApplier'

import {
  applyRemoteDynamicGroupRowCount,
  reportDynamicGroupRowRefusal,
} from './dynamicGroupDiagnostics'

const distribution = vi.hoisted(() => ({ isCloud: false }))

vi.unmock(import('@comfyorg/telemetry/reportError'))
const { configureErrorReporter } =
  await import('@comfyorg/telemetry/reportError')
const captureException = vi.fn<ErrorReporterDependencies['captureException']>()

vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return distribution.isCloud
  },
}))

function addGroup(node: LGraphNode, min = 0) {
  useLitegraphService().addNodeInput(node, {
    name: 'rows',
    type: 'COMFY_DYNAMICGROUP_V3',
    isOptional: false,
    min,
    max: 3,
    template: { required: { strength: ['FLOAT', { default: 1 }] } },
  })
}

function group(type: string, { min = 0, count = 2 } = {}) {
  const graph = new LGraph()
  const node = new LGraphNode('Group', type)
  node.serialize_widgets = true
  graph.add(node)
  addGroup(node, min)
  function widget(name: string) {
    const found = node.widgets?.find((widget) => widget.name === name)
    if (!found) throw new Error(`Missing widget ${name}`)
    return found
  }
  widget('rows').value = count
  return { node, widget }
}

function refuseInputChanges() {
  vi.spyOn(useLinkStore(), 'updateEndpoints').mockReturnValue({
    ok: false,
    error: { code: 'unowned-topology', message: 'Rejected' },
  })
}

beforeEach(() => {
  useRemoteConfigStore().acceptConfig({ enable_telemetry: true }, false)
  configureErrorReporter({
    captureException,
    isSentryEnabled: () => true,
    isCloud: () => false,
    isHostTelemetryEnabled: () => false,
    getDesktopTelemetry: () => undefined,
  })
})

afterEach(() => {
  distribution.isCloud = false
})

describe('DynamicGroup row refusal reports', () => {
  function rowRefusal(
    type: string,
    operation: string,
    requested: number,
    actual: number,
  ) {
    return reportedError(
      expect.objectContaining({ message: 'Refused a DynamicGroup row change' }),
      {
        level: 'warning',
        errorType: 'failure_resizing_dynamic_group_rows',
        surface: 'graph',
        tags: {
          node_type: type,
          operation,
          in_subgraph: false,
        },
        context: { requested, actual },
      },
    )
  }

  type Widget = ReturnType<typeof group>['widget']

  it.for([
    {
      name: 'an added row',
      operation: 'add_row',
      requested: 3,
      change: (widget: Widget) => (widget('rows').value = 3),
    },
    {
      name: 'a count reduction',
      operation: 'remove_row',
      requested: 0,
      change: (widget: Widget) => (widget('rows').value = 0),
    },
    {
      name: "a row's remove button",
      operation: 'remove_row',
      requested: 1,
      change: (widget: Widget) => widget('rows.0').callback?.(undefined),
    },
  ])(
    'reports a refused change from $name with counts only',
    ({ name, operation, requested, change }) => {
      const { widget } = group(name)
      refuseInputChanges()

      change(widget)

      expect(widget('rows').value).toBe(2)
      expect(captureException.mock.calls).toEqual([
        rowRefusal(name, operation, requested, 2),
      ])
    },
  )

  it('does not report successful changes or a count clamped up to min', () => {
    const { widget } = group('Accepted changes', { min: 1, count: 3 })
    widget('rows').value = -1
    widget('rows.$add').callback?.(undefined)
    widget('rows.1').callback?.(undefined)

    expect(widget('rows').value).toBe(1)
    expect(captureException).not.toHaveBeenCalled()
  })

  it('reports each node type and operation once per session', () => {
    const first = group('Deduped refusal')
    const second = group('Deduped refusal')
    const other = group('Other refusal')
    refuseInputChanges()

    first.widget('rows').value = 3
    first.widget('rows').value = 0
    first.widget('rows').value = 4
    second.widget('rows').value = 3
    other.widget('rows').value = 3

    expect(captureException.mock.calls).toEqual([
      rowRefusal('Deduped refusal', 'add_row', 3, 2),
      rowRefusal('Deduped refusal', 'remove_row', 0, 2),
      rowRefusal('Other refusal', 'add_row', 3, 2),
    ])
  })

  it('does not inspect the graph again for a duplicate refusal', () => {
    const node = new LGraphNode('Diagnostic graph', 'DiagnosticGraphGetter')
    const graph = vi.fn(() => undefined)
    Object.defineProperty(node, 'graph', { get: graph, configurable: true })
    reportDynamicGroupRowRefusal(node, 'add_row', 3, 2)
    graph.mockImplementation(() => {
      throw new Error('repeated graph read')
    })

    expect(() =>
      reportDynamicGroupRowRefusal(node, 'add_row', 4, 2),
    ).not.toThrow()
    expect(captureException.mock.calls).toEqual([
      rowRefusal('DiagnosticGraphGetter', 'add_row', 3, 2),
    ])
  })

  const resizeRefusal = ['failure_resizing_dynamic_group_rows']
  it.for([
    { isCloud: false, enableTelemetry: false, reported: [] },
    { isCloud: false, enableTelemetry: true, reported: resizeRefusal },
    { isCloud: true, enableTelemetry: false, reported: resizeRefusal },
  ])(
    'sends with cloud=$isCloud and host telemetry=$enableTelemetry: $reported',
    ({ isCloud, enableTelemetry, reported }) => {
      distribution.isCloud = isCloud
      useRemoteConfigStore().acceptConfig(
        { enable_telemetry: enableTelemetry },
        false,
      )
      const { widget } = group(`Gated ${isCloud} ${enableTelemetry}`)
      refuseInputChanges()

      widget('rows').value = 3

      expect(captureException.mock.calls).toEqual(
        reported.map((errorType) =>
          reportedError(expect.any(Error), { errorType }),
        ),
      )
    },
  )
})

describe('remote DynamicGroup row count writes', () => {
  it('suppresses only the target node and restores an outer target', () => {
    const outer = group('OuterRemoteTarget')
    const inner = group('InnerRemoteTarget')
    const other = group('LocalDuringRemote')
    refuseInputChanges()

    applyRemoteDynamicGroupRowCount(outer.node, () => {
      applyRemoteDynamicGroupRowCount(inner.node, () => {})
      outer.widget('rows').value = 3
      other.widget('rows').value = 3
    })

    expect(captureException).toHaveBeenCalledExactlyOnceWith(
      ...reportedError(expect.any(Error), {
        tags: { node_type: 'LocalDuringRemote' },
      }),
    )
  })
})

describe('remote DynamicGroup row count reports', () => {
  function remoteNodeType(min: number) {
    return class extends LGraphNode {
      constructor() {
        super('Remote Dynamic Group')
        this.serialize_widgets = true
        addGroup(this, min)
      }
    }
  }

  beforeEach(() => {
    LiteGraph.registerNodeType('RemoteDynamicGroup', remoteNodeType(0))
    LiteGraph.registerNodeType('MinOneDynamicGroup', remoteNodeType(1))
    LiteGraph.registerNodeType('ConsentDynamicGroup', remoteNodeType(0))
    LiteGraph.registerNodeType('AboveMaxDynamicGroup', remoteNodeType(0))
    LiteGraph.registerNodeType('HugeDynamicGroup', remoteNodeType(0))
    LiteGraph.registerNodeType('RestoredDynamicGroup', remoteNodeType(0))
    LiteGraph.registerNodeType('RestoredEqualDynamicGroup', remoteNodeType(0))
    LiteGraph.registerNodeType('RestoredShrinkDynamicGroup', remoteNodeType(0))
    LiteGraph.registerNodeType('RestoredRegrowDynamicGroup', remoteNodeType(0))
  })

  function remoteGroup(type = 'RemoteDynamicGroup') {
    const graph = new LGraph()
    const { doc, collector } = followedDoc(
      {
        nodes: [
          {
            id: 1,
            type,
            pos: [0, 0],
            size: [210, 100],
            widgets_values: [1, 0.5],
          },
        ],
        links: [],
      },
      {
        types: {
          [type]: {
            widget_order: ['rows', 'rows.0.strength', 'rows.1.strength'],
          },
        },
      },
    )
    const applier = new LiveGraphApplier({ getGraph: () => graph })
    const context = { actor: 'agent:test', opIds: ['op-1'] }
    applier.applyChanges(doc, collector.take(), context)
    const node = graph.getNodeById(toNodeId(1))
    const rows = node?.widgets?.find((widget) => widget.name === 'rows')
    if (!node || !rows) throw new Error('DynamicGroup node 1 was not created')
    function setRows(count: unknown, rowValues: Record<string, number> = {}) {
      doc.transact(() => {
        const widgets = nodesMap(doc).get('1')?.get('widgets')
        if (!(widgets instanceof Y.Map)) throw new Error('named storage')
        widgets.set('rows', count)
        for (const [name, value] of Object.entries(rowValues))
          widgets.set(name, value)
      })
      return applier.applyChanges(doc, collector.take(), context).failureCount
    }
    return { node, rows, setRows }
  }

  it('applies a remote row count without reporting', () => {
    const { rows, setRows } = remoteGroup()

    expect([setRows(2), setRows(0)]).toEqual([0, 0])
    expect(rows.value).toBe(0)
    expect(captureException).not.toHaveBeenCalled()
  })

  it.for([
    { type: 'RemoteDynamicGroup', value: 2.5, expected: 2 },
    { type: 'RemoteDynamicGroup', value: -0, expected: 0 },
    { type: 'MinOneDynamicGroup', value: 0, expected: 1 },
  ])(
    'does not report a remote $value the $type setter normalizes',
    ({ type, value, expected }) => {
      const { rows, setRows } = remoteGroup(type)

      expect(setRows(value)).toBe(0)
      expect(rows.value).toBe(expected)
      expect(captureException).not.toHaveBeenCalled()
    },
  )

  it('applies a remote row count at max', () => {
    const { rows, setRows } = remoteGroup()

    expect(setRows(3)).toBe(0)
    expect(rows.value).toBe(3)
    expect(captureException).not.toHaveBeenCalled()
  })

  it('applies a remote row count above max', () => {
    const { rows, setRows } = remoteGroup('AboveMaxDynamicGroup')

    expect(setRows(4)).toBe(0)
    expect(rows.value).toBe(4)
    expect(captureException).not.toHaveBeenCalled()
  })

  it('refuses a remote row count above the allocation bound without adding rows', () => {
    const { node, rows, setRows } = remoteGroup('HugeDynamicGroup')
    const add = vi.spyOn(node, 'addCustomWidget').mockImplementation(() => {
      throw new Error('Unexpected row allocation')
    })

    expect(setRows(1e9)).toBe(1)
    expect(add).not.toHaveBeenCalled()
    expect(rows.value).toBe(1)
    expect(captureException.mock.calls).toEqual([
      reportedError(
        expect.objectContaining({
          message: 'Remote DynamicGroup row count did not apply',
        }),
        {
          errorType: 'agent_graph_dynamic_group_rows_mismatch',
          context: { requested: 1e9, actual: 1 },
        },
      ),
    ])
  })

  function restoredGroup(type: string, count: number) {
    const group = remoteGroup(type)
    group.node.configure({
      ...group.node.serialize(),
      widgets_values: [count, ...Array(count).fill(1)],
    })
    expect(group.rows.value).toBe(count)
    return group
  }

  it.for([
    { type: 'RestoredEqualDynamicGroup', saved: 4, value: 4 },
    { type: 'RestoredShrinkDynamicGroup', saved: 5, value: 4 },
  ])(
    'applies a remote row count of $value to a group restored with $saved rows above max',
    ({ type, saved, value }) => {
      const { rows, setRows } = restoredGroup(type, saved)

      expect(setRows(value)).toBe(0)
      expect(rows.value).toBe(value)
      expect(captureException).not.toHaveBeenCalled()
    },
  )

  it('applies a remote row count that restores rows the document still holds', () => {
    const { rows, setRows } = restoredGroup('RestoredRegrowDynamicGroup', 5)
    rows.value = 4
    const rowValues = Object.fromEntries(
      Array.from({ length: 5 }, (_, index) => [`rows.${index}.strength`, 1]),
    )

    expect(setRows(5, rowValues)).toBe(0)
    expect(rows.value).toBe(5)
    expect(captureException).not.toHaveBeenCalled()
  })

  it('applies a remote row count that grows a restored group further above max', () => {
    const { rows, setRows } = restoredGroup('RestoredDynamicGroup', 4)

    expect(setRows(5)).toBe(0)
    expect(rows.value).toBe(5)
    expect(captureException).not.toHaveBeenCalled()
  })

  it('reports a remote row count the live group did not reach, once per node type', () => {
    const { rows, setRows } = remoteGroup()
    refuseInputChanges()

    expect([setRows(3), setRows(2)]).toEqual([1, 1])
    expect(rows.value).toBe(1)
    expect(captureException.mock.calls).toEqual([
      reportedError(
        expect.objectContaining({
          message: 'Remote DynamicGroup row count did not apply',
        }),
        {
          errorType: 'agent_graph_dynamic_group_rows_mismatch',
          surface: 'agent',
          tags: {
            subsystem: 'agent-crdt',
            layer: 'graph-api',
            outcome: 'degraded',
            node_type: 'RemoteDynamicGroup',
            operation: 'remote_apply',
            in_subgraph: false,
          },
          context: { requested: 3, actual: 1 },
        },
      ),
    ])
  })

  it('counts but does not send a mismatch without telemetry consent', () => {
    useRemoteConfigStore().acceptConfig({}, false)
    const { setRows } = remoteGroup('ConsentDynamicGroup')
    refuseInputChanges()

    expect(setRows(2)).toBe(1)
    expect(captureException).not.toHaveBeenCalled()
  })
})

describe('remote DynamicGroup counts outside a row-count write', () => {
  function comboNodeType() {
    return class extends LGraphNode {
      constructor() {
        super('Remote Dynamic Combo')
        this.serialize_widgets = true
        useLitegraphService().addNodeInput(this, {
          name: 'mode',
          type: 'COMFY_DYNAMICCOMBO_V3',
          isOptional: false,
          options: [
            {
              key: 'on',
              inputs: {
                required: {
                  rows: [
                    'COMFY_DYNAMICGROUP_V3',
                    {
                      min: 0,
                      max: 3,
                      template: {
                        required: { text: ['STRING', { default: '' }] },
                      },
                    },
                  ],
                },
              },
            },
            { key: 'off', inputs: {} },
          ],
        })
      }
    }
  }

  beforeEach(() => {
    LiteGraph.registerNodeType(
      'CreatedDynamicGroup',
      class extends LGraphNode {
        constructor() {
          super('Created Dynamic Group')
          this.serialize_widgets = true
          addGroup(this)
        }
      },
    )
    LiteGraph.registerNodeType(
      'OvercountDynamicGroup',
      class extends LGraphNode {
        constructor() {
          super('Overcount Dynamic Group')
          this.serialize_widgets = true
          addGroup(this)
        }
      },
    )
    LiteGraph.registerNodeType('RefusedComboGroup', comboNodeType())
    LiteGraph.registerNodeType('RestoredComboGroup', comboNodeType())
    LiteGraph.registerNodeType('CountedComboGroup', comboNodeType())
    LiteGraph.registerNodeType('GrownComboGroup', comboNodeType())
  })

  function followed(type: string, values: unknown[], order: string[]) {
    const graph = new LGraph()
    const { doc, collector } = followedDoc(
      {
        nodes: [
          {
            id: 1,
            type,
            pos: [0, 0],
            size: [210, 100],
            widgets_values: values,
          },
        ],
        links: [],
      },
      { types: { [type]: { widget_order: order } } },
    )
    const applier = new LiveGraphApplier({ getGraph: () => graph })
    const context = { actor: 'agent:test', opIds: ['op-1'] }
    const apply = () =>
      applier.applyChanges(doc, collector.take(), context).failureCount
    function write(values: Record<string, unknown>) {
      doc.transact(() => {
        const widgets = nodesMap(doc).get('1')?.get('widgets')
        if (!(widgets instanceof Y.Map)) throw new Error('named storage')
        for (const [name, value] of Object.entries(values))
          widgets.set(name, value)
      })
      return apply()
    }
    function widget(name: string) {
      return graph
        .getNodeById(toNodeId(1))
        ?.widgets?.find((widget) => widget.name === name)
    }
    return { apply, write, widget }
  }

  function mismatch(
    type: string,
    requested: number,
    actual: number,
    operation = 'remote_apply',
  ) {
    return reportedError(
      expect.objectContaining({
        message: 'Remote DynamicGroup row count did not apply',
      }),
      {
        errorType: 'agent_graph_dynamic_group_rows_mismatch',
        tags: {
          node_type: type,
          operation,
        },
        context: { requested, actual },
      },
    )
  }

  const comboOrder = [
    'mode',
    'mode.rows',
    'mode.rows.0.text',
    'mode.rows.1.text',
  ]

  it('reports a refused count on a created node as a remote mismatch', () => {
    refuseInputChanges()
    const { apply, widget } = followed(
      'CreatedDynamicGroup',
      [2, 0.5, 0.6],
      ['rows', 'rows.0.strength', 'rows.1.strength'],
    )

    expect(apply()).toBe(1)
    expect(widget('rows')?.value).toBe(0)
    expect(captureException.mock.calls).toEqual([
      mismatch('CreatedDynamicGroup', 2, 0),
    ])
  })

  it('counts a refused count once, not again for its row fields', () => {
    const { apply, write } = followed(
      'OvercountDynamicGroup',
      [1, 0.5],
      ['rows', 'rows.0.strength', 'rows.1.strength'],
    )
    apply()
    refuseInputChanges()

    expect(write({ rows: 3, 'rows.2.strength': 0.7 })).toBe(1)
    expect(write({ 'rows.0.strength': 0.9 })).toBe(0)
    expect(captureException.mock.calls).toEqual([
      mismatch('OvercountDynamicGroup', 3, 1),
    ])
  })

  it('reports a refused row restore from a remote DynamicCombo switch without failing the frame', () => {
    const { apply, write, widget } = followed(
      'RefusedComboGroup',
      ['on', 2, 'a', 'b'],
      comboOrder,
    )
    apply()
    expect(write({ mode: 'off' })).toBe(0)
    refuseInputChanges()

    expect(write({ mode: 'on' })).toBe(0)
    expect(widget('mode.rows')?.value).toBe(0)
    expect(write({ mode: 'on' })).toBe(0)
    expect(captureException.mock.calls).toEqual([
      mismatch('RefusedComboGroup', 2, 0, 'remote_remount'),
    ])
  })

  it('restores rows on a remote DynamicCombo switch without reporting', () => {
    const { apply, write, widget } = followed(
      'RestoredComboGroup',
      ['on', 2, 'a', 'b'],
      comboOrder,
    )
    apply()

    expect([write({ mode: 'off' }), write({ mode: 'on' })]).toEqual([0, 0])
    expect(widget('mode.rows')?.value).toBe(2)
    expect(widget('mode.rows.1.text')?.value).toBe('b')
    expect(captureException).not.toHaveBeenCalled()
  })

  it('counts a refused switch that also writes the count once', () => {
    const { apply, write } = followed(
      'CountedComboGroup',
      ['on', 2, 'a', 'b'],
      comboOrder,
    )
    apply()
    write({ mode: 'off' })
    refuseInputChanges()

    expect(write({ mode: 'on', 'mode.rows': 2 })).toBe(1)
    expect(captureException.mock.calls).toEqual([
      mismatch('CountedComboGroup', 2, 0),
    ])
  })
  it('reports a remounted group below the count the document reached', () => {
    const { apply, write, widget } = followed(
      'GrownComboGroup',
      ['on', 2, 'a', 'b'],
      comboOrder,
    )
    apply()
    write({ mode: 'off' })
    write({ 'mode.rows': 3, 'mode.rows.2.text': 'c' })
    captureException.mockClear()

    expect(write({ mode: 'on' })).toBe(0)
    expect(widget('mode.rows')?.value).toBe(2)
    expect(captureException.mock.calls).toEqual([
      mismatch('GrownComboGroup', 3, 2, 'remote_remount'),
    ])
  })
})
