import { assert, describe, expect, it, onTestFinished, vi } from 'vitest'
import { reportError } from '@comfyorg/telemetry/reportError'

import { useToast } from '@/components/ui/toast/toastStore'
import type { ISlotType } from '@comfyorg/graph-model/interfaces'
import {
  LGraph,
  LGraphCanvas,
  LGraphNode,
  LiteGraph
} from '@/lib/litegraph/src/litegraph'
import type { LLink } from '@/lib/litegraph/src/LLink'
import type {
  ClipboardItems,
  ISerialisedNode,
  SerialisableGraph
} from '@comfyorg/graph-model/serialisation'
import { toRerouteId } from '@comfyorg/graph-model/rerouteId'
import { createMockCanvasRenderingContext2D } from '@/utils/__tests__/canvasTestUtils'
import { createUuidv4 } from '@/utils/uuid'

import { workflowToClipboardItems } from './workflowToClipboardItems'

vi.mock(import('@/services/litegraphService'))
vi.mock(import('@comfyorg/telemetry/reportError'), { spy: true })

describe('workflow clipboard insertion', () => {
  it.for(['root', 'interior'])(
    'refuses a stale legacy type in the %s before inserting any clipboard item',
    (location) => {
      const nodeType = 'test/stale-legacy-paste'
      LiteGraph.registerNodeType(nodeType, class extends LGraphNode {})
      const graph = new LGraph()
      const retained = new LGraphNode('Retained')
      graph.add(retained)
      const canvas = createCanvas(graph)
      onTestFinished(() => canvas.unbindEvents())
      canvas.selectItems([retained])
      const before = graph.serialize()
      const legacy = serialisedNode(2, 'workflow>Unavailable', [210, 20])
      const items: ClipboardItems = {
        nodes: [serialisedNode(1, nodeType, [10, 20])]
      }
      if (location === 'root') items.nodes?.push(legacy)
      else
        items.subgraphs = [
          {
            ...workflow(nodeType),
            name: 'Legacy interior',
            inputNode: { id: -10, bounding: [0, 0, 75, 100] },
            outputNode: { id: -20, bounding: [700, 0, 75, 100] },
            nodes: [legacy]
          }
        ]

      const result = canvas._deserializeItems(items, {})

      expect(result).toBeUndefined()
      expect(graph.serialize()).toEqual(before)
      expect([...canvas.selectedItems]).toEqual([retained])
      expect(reportError).toHaveBeenCalledWith(expect.any(Error), {
        surface: 'graph',
        errorType: 'failure_pasting_legacy_group'
      })
      expect(useToast().toasts).toEqual([
        expect.objectContaining({
          kind: 'warning',
          title:
            'This template contains legacy group nodes without their definitions. Open the original workflow and create the template again.'
        })
      ])
    }
  )

  it('pastes reroutes at their source-relative position', () => {
    const nodeType = 'test/workflow-clipboard'

    class WorkflowClipboardNode extends LGraphNode {
      constructor() {
        super('Workflow Clipboard')
        this.addInput('input', '*')
        this.addOutput('output', '*')
      }
    }

    LiteGraph.registerNodeType(nodeType, WorkflowClipboardNode)

    const graph = new LGraph()
    const canvas = createCanvas(graph)
    const items = workflowToClipboardItems(workflow(nodeType))
    assert.isDefined(items)
    const result = canvas._deserializeItems(items, { position: [100, 100] })

    expect(result?.reroutes.get(toRerouteId(1))?.pos).toEqual([200, 140])
  })

  it('does not resolve source link ids against the destination graph', () => {
    const nodeType = 'test/workflow-clipboard-existing-links'
    const resolvedLinks: (LLink | null | undefined)[] = []

    class WorkflowClipboardNode extends LGraphNode {
      constructor() {
        super('Workflow Clipboard')
        this.addInput('input', '*')
        this.addOutput('output', '*')
      }

      override onConnectionsChange(
        _type: ISlotType,
        _slot: number,
        _connected: boolean,
        link?: LLink | null
      ): void {
        resolvedLinks.push(link)
      }
    }

    LiteGraph.registerNodeType(nodeType, WorkflowClipboardNode)

    const graph = new LGraph()
    const origin = LiteGraph.createNode(nodeType)!
    const target = LiteGraph.createNode(nodeType)!
    graph.add(origin)
    graph.add(target)
    const existingLink = origin.connect(0, target, 0)!
    resolvedLinks.length = 0

    const items = workflowToClipboardItems(workflow(nodeType))
    assert.isDefined(items)
    createCanvas(graph)._deserializeItems(items, { position: [100, 100] })

    expect(resolvedLinks).not.toContain(existingLink)
  })

  it('re-points input links when configure reorders serialized inputs', () => {
    const nodeType = 'test/workflow-clipboard-reordered-inputs'

    class ReorderingNode extends LGraphNode {
      constructor() {
        super('Reordering')
        this.addInput('model', '*')
        this.addInput('clip', '*')
        this.addOutput('output', '*')
      }

      /** Mirrors ComfyUI nodes reordering serialized inputs to definition order. */
      override configure(info: ISerialisedNode): void {
        const byName = new Map(info.inputs?.map((input) => [input.name, input]))
        info.inputs = this.inputs.map(({ name }) => byName.get(name)!)
        super.configure(info)
      }
    }

    LiteGraph.registerNodeType(nodeType, ReorderingNode)

    const graph = new LGraph()
    createCanvas(graph)._deserializeItems(reorderedInputsWorkflow(nodeType), {
      position: [100, 100]
    })

    const target = graph.nodes.find((node) => node.title === 'Target')!
    expect(target.inputs.map(({ name }) => name)).toEqual(['model', 'clip'])
    expect(target.inputs[0].link).toBeNull()
    expect(target.inputs[1].link).not.toBeNull()
  })
})

function reorderedInputsWorkflow(nodeType: string): ClipboardItems {
  const items = workflowToClipboardItems({
    id: createUuidv4(),
    revision: 0,
    version: 1,
    state: {
      lastGroupId: 0,
      lastNodeId: 2,
      lastLinkId: 1,
      lastRerouteId: 0
    },
    nodes: [
      {
        ...serialisedNode(1, nodeType, [10, 10]),
        title: 'Source',
        inputs: [
          { name: 'clip', type: '*', link: null },
          { name: 'model', type: '*', link: null }
        ]
      },
      {
        ...serialisedNode(2, nodeType, [210, 10]),
        title: 'Target',
        inputs: [
          { name: 'clip', type: '*', link: 1 },
          { name: 'model', type: '*', link: null }
        ]
      }
    ],
    links: [
      {
        id: 1,
        origin_id: 1,
        origin_slot: 0,
        target_id: 2,
        target_slot: 0,
        type: '*'
      }
    ]
  })
  assert.isDefined(items)
  return items
}

function workflow(nodeType: string): SerialisableGraph {
  return {
    id: createUuidv4(),
    revision: 0,
    version: 1,
    state: {
      lastGroupId: 0,
      lastNodeId: 2,
      lastLinkId: 1,
      lastRerouteId: 1
    },
    nodes: [
      serialisedNode(1, nodeType, [10, 10]),
      serialisedNode(2, nodeType, [210, 10])
    ],
    links: [
      {
        id: 1,
        origin_id: 1,
        origin_slot: 0,
        target_id: 2,
        target_slot: 0,
        type: '*',
        parentId: 1
      }
    ],
    reroutes: [{ id: 1, pos: [110, 50], linkIds: [1] }]
  }
}

function serialisedNode(
  id: number,
  type: string,
  pos: [number, number]
): ISerialisedNode {
  return {
    id,
    type,
    pos,
    size: [140, 80],
    flags: {},
    order: id,
    mode: 0,
    inputs: [{ name: 'input', type: '*', link: id === 2 ? 1 : null }],
    outputs: [{ name: 'output', type: '*', links: id === 1 ? [1] : [] }],
    properties: {}
  }
}

function createCanvas(graph: LGraph): LGraphCanvas {
  const element = document.createElement('canvas')
  element.width = 800
  element.height = 600
  element.getContext = vi
    .fn()
    .mockReturnValue(createMockCanvasRenderingContext2D())
  element.getBoundingClientRect = vi
    .fn()
    .mockReturnValue({ left: 0, top: 0, width: 800, height: 600 })
  return new LGraphCanvas(element, graph, { skip_render: true })
}
