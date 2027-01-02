import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import { toLinkId } from '@comfyorg/graph-model/linkId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { TWidgetValue } from '@comfyorg/graph-model/widgets'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  appendQuarantine,
  flushProxyWidgetMigration,
  makeQuarantineEntry,
  normalizeLegacyProxyWidgetEntry,
  readHostQuarantine,
} from '@/core/graph/subgraph/migration/proxyWidgetMigration'
import {
  LGraph,
  LGraphNode,
  LiteGraph,
  SubgraphNode,
} from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode,
  resetSubgraphFixtureState,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { useLinkStore } from '@/stores/linkStore'
import { usePreviewExposureStore } from '@/stores/previewExposureStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'

vi.mock(import('@/services/litegraphService'))

beforeEach(() => {
  resetSubgraphFixtureState()
  LGraph.proxyWidgetMigrationFlush = undefined
})

function buildHost(): SubgraphNode {
  const subgraph = createTestSubgraph()
  const hostNode = createTestSubgraphNode(subgraph)
  hostNode.graph!.add(hostNode)
  return hostNode
}

function addInnerNode(
  host: SubgraphNode,
  type: string,
  build: (node: LGraphNode) => void = () => {},
): LGraphNode {
  const node = new LGraphNode(type)
  build(node)
  host.subgraph.add(node)
  return node
}

function buildTwoHosts(): { first: SubgraphNode; second: SubgraphNode } {
  const first = buildHost()
  const second = createTestSubgraphNode(first.subgraph)
  second.graph!.add(second)
  return { first, second }
}

function migrateEntry(
  hostNode: SubgraphNode,
  sourceNode: LGraphNode,
  widgetName: string,
  hostWidgetValues?: readonly unknown[],
): void {
  hostNode.properties.proxyWidgets = [[String(sourceNode.id), widgetName]]
  flushProxyWidgetMigration({ hostNode, hostWidgetValues })
}

function getPromotedInputValue(
  host: SubgraphNode,
  name: string,
): TWidgetValue | undefined {
  const input = host.inputs.find((input) => input.name === name)
  if (!input?.widgetId) return undefined
  return useWidgetValueStore().getWidget(input.widgetId)?.value
}

function addPrimitiveWithTargets(
  host: SubgraphNode,
  args: {
    primitiveType?: string
    primitiveValue?: number
    targetCount: number
    outputType?: string
    targetSlotType?: string
  },
): { primitive: LGraphNode; targets: LGraphNode[] } {
  const outputType = args.outputType ?? 'INT'
  const targetSlotType = args.targetSlotType ?? outputType
  const primitive = new LGraphNode('PrimitiveNode', 'PrimitiveNode')
  primitive.addOutput('value', outputType)
  primitive.addWidget('number', 'value', args.primitiveValue ?? 42, () => {})
  host.subgraph.add(primitive)

  const targets: LGraphNode[] = []
  for (let i = 0; i < args.targetCount; i++) {
    const target = new LGraphNode(`Target${i}`)
    const slot = target.addInput('value', targetSlotType)
    slot.widget = { name: 'value' }
    target.addWidget('number', 'value', 0, () => {})
    host.subgraph.add(target)
    primitive.connect(0, target, 0)
    targets.push(target)
  }
  return { primitive, targets }
}

describe('flushProxyWidgetMigration', () => {
  describe('no-op cases', () => {
    it('returns an empty result when no proxyWidgets are present', () => {
      const host = buildHost()

      flushProxyWidgetMigration({ hostNode: host })

      expect(host.properties.proxyWidgets).toBeUndefined()
    })

    it('tolerates a malformed proxyWidgets payload and returns empty', () => {
      const host = buildHost()
      host.properties.proxyWidgets = '{not json}'

      expect(() => flushProxyWidgetMigration({ hostNode: host })).not.toThrow()
      expect(host.properties.proxyWidgetErrorQuarantine).toBeUndefined()
    })
  })

  describe('value-widget repair', () => {
    it('alreadyLinked: hydrates real promoted widget without mutating the interior widget', () => {
      const subgraph = createTestSubgraph({
        inputs: [{ name: 'seed', type: 'INT' }],
      })
      const host = createTestSubgraphNode(subgraph)
      host.graph!.add(host)
      const inner = addInnerNode(host, 'Inner', (n) => {
        const slot = n.addInput('seed', 'INT')
        const innerWidget = n.addWidget('number', 'seed', 0, () => {})
        slot.widget = { name: innerWidget.name }
      })
      subgraph.inputNode.slots[0].connect(inner.inputs[0], inner)

      host.properties.proxyWidgets = [[String(inner.id), 'seed']]
      flushProxyWidgetMigration({
        hostNode: host,
        hostWidgetValues: ['99'],
      })

      expect(getPromotedInputValue(host, 'seed')).toBe(99)
      const innerWidget = inner.widgets!.find((w) => w.name === 'seed')!
      expect(innerWidget.value).toBe(0)
    })

    it('createSubgraphInput: uses disambiguator for duplicate nested widget names', () => {
      const rootGraph = new LGraph()
      const innerSubgraph = createTestSubgraph({ rootGraph })
      const firstText = new LGraphNode('CLIPTextEncode')
      const firstSlot = firstText.addInput('text', 'STRING')
      firstSlot.widget = { name: 'text' }
      firstText.addWidget('text', 'text', '11111111111', () => {})
      innerSubgraph.add(firstText)

      const secondText = new LGraphNode('CLIPTextEncode')
      const secondSlot = secondText.addInput('text', 'STRING')
      secondSlot.widget = { name: 'text' }
      secondText.addWidget('text', 'text', '22222222222', () => {})
      innerSubgraph.add(secondText)

      const nestedHost = createTestSubgraphNode(innerSubgraph, {
        parentGraph: rootGraph,
      })
      nestedHost.properties.proxyWidgets = [
        [String(firstText.id), 'text'],
        [String(secondText.id), 'text'],
      ]
      flushProxyWidgetMigration({ hostNode: nestedHost })

      const outerSubgraph = createTestSubgraph({ rootGraph })
      outerSubgraph.add(nestedHost)
      const outerHost = createTestSubgraphNode(outerSubgraph, {
        parentGraph: rootGraph,
      })
      outerHost.properties.proxyWidgets = [
        [String(nestedHost.id), 'text', String(secondText.id)],
      ]

      flushProxyWidgetMigration({ hostNode: outerHost })

      expect(getPromotedInputValue(outerHost, 'text')).toBe('22222222222')
    })

    it('alreadyLinked: leaves widget value unchanged when host value is a sparse hole', () => {
      const subgraph = createTestSubgraph({
        inputs: [{ name: 'seed', type: 'INT' }],
      })
      const host = createTestSubgraphNode(subgraph)
      host.graph!.add(host)
      const inner = addInnerNode(host, 'Inner', (n) => {
        const slot = n.addInput('seed', 'INT')
        const innerWidget = n.addWidget('number', 'seed', 7, () => {})
        slot.widget = { name: innerWidget.name }
      })
      subgraph.inputNode.slots[0].connect(inner.inputs[0], inner)

      host.properties.proxyWidgets = [[String(inner.id), 'seed']]
      const sparse: unknown[] = []
      flushProxyWidgetMigration({
        hostNode: host,
        hostWidgetValues: sparse,
      })

      expect(getPromotedInputValue(host, 'seed')).toBe(7)
    })

    it('alreadyLinked: applies a null host value instead of treating it as a hole', () => {
      const subgraph = createTestSubgraph({
        inputs: [{ name: 'seed', type: 'INT' }],
      })
      const host = createTestSubgraphNode(subgraph)
      host.graph!.add(host)
      const inner = addInnerNode(host, 'Inner', (n) => {
        const slot = n.addInput('seed', 'INT')
        const innerWidget = n.addWidget('number', 'seed', 7, () => {})
        slot.widget = { name: innerWidget.name }
      })
      subgraph.inputNode.slots[0].connect(inner.inputs[0], inner)

      host.properties.proxyWidgets = [[String(inner.id), 'seed']]
      flushProxyWidgetMigration({
        hostNode: host,
        hostWidgetValues: [null],
      })

      expect(getPromotedInputValue(host, 'seed')).toBeNull()
    })

    it('createSubgraphInput: keeps the source value when JSON saved the legacy hole as null', () => {
      const host = buildHost()
      const inner = addInnerNode(host, 'Inner', (n) => {
        const seed = n.addInput('seed', 'INT')
        seed.widget = { name: 'seed' }
        n.addWidget('number', 'seed', 7, () => {})
        const steps = n.addInput('steps', 'INT')
        steps.widget = { name: 'steps' }
        n.addWidget('number', 'steps', 8, () => {})
      })
      const sparse: unknown[] = []
      sparse[1] = 20

      host.properties.proxyWidgets = [
        [String(inner.id), 'seed'],
        [String(inner.id), 'steps'],
      ]
      flushProxyWidgetMigration({
        hostNode: host,
        hostWidgetValues: JSON.parse(JSON.stringify(sparse)),
      })

      expect(getPromotedInputValue(host, 'seed')).toBe(7)
      expect(getPromotedInputValue(host, 'steps')).toBe(20)
    })

    it.for([
      { saved: [[null], [null]], expected: [7, 7] },
      { saved: [[20], [null]], expected: [20, 7] },
      { saved: [[null], [20]], expected: [7, 20] },
    ])(
      'createSubgraphInput: two hosts that saved $saved get $expected',
      ({ saved, expected }) => {
        const { first, second } = buildTwoHosts()
        const inner = addInnerNode(first, 'Inner', (n) => {
          const seed = n.addInput('seed', 'INT')
          seed.widget = { name: 'seed' }
          n.addWidget('number', 'seed', 7, () => {})
        })

        migrateEntry(first, inner, 'seed', saved[0])
        migrateEntry(second, inner, 'seed', saved[1])

        expect([
          getPromotedInputValue(first, 'seed'),
          getPromotedInputValue(second, 'seed'),
        ]).toEqual(expected)
      },
    )

    it('createSubgraphInput: creates exactly one new SubgraphInput linked to the source widget', () => {
      const host = buildHost()
      const inner = addInnerNode(host, 'Inner', (n) => {
        const slot = n.addInput('seed', 'INT')
        slot.widget = { name: 'seed' }
        n.addWidget('number', 'seed', 0, () => {})
      })

      const inputCountBefore = host.subgraph.inputs.length
      host.properties.proxyWidgets = [[String(inner.id), 'seed']]
      flushProxyWidgetMigration({ hostNode: host })

      expect(host.subgraph.inputs).toHaveLength(inputCountBefore + 1)
      const created = host.subgraph.inputs.at(-1)
      expect(created?._widget).toBeDefined()
    })

    it('createSubgraphInput: preserves the source slot label', () => {
      const host = buildHost()
      const inner = addInnerNode(host, 'Inner', (n) => {
        const slot = n.addInput('text', 'STRING')
        slot.label = 'renamed_from_sidepanel'
        slot.widget = { name: 'text' }
        n.addWidget('text', 'text', '', () => {})
      })

      host.properties.proxyWidgets = [[String(inner.id), 'text']]
      flushProxyWidgetMigration({ hostNode: host })

      const promotedInput = host.inputs.find((input) => input.name === 'text')
      expect(promotedInput?.label).toBe('renamed_from_sidepanel')
      expect(
        promotedInput?.widgetId
          ? useWidgetValueStore().getWidget(promotedInput.widgetId)?.label
          : undefined,
      ).toBe('renamed_from_sidepanel')
    })

    it('createSubgraphInput: quarantines missingSubgraphInput when source widget has no backing input slot', () => {
      const host = buildHost()
      const inner = addInnerNode(host, 'Inner', (n) => {
        n.addWidget('number', 'seed', 0, () => {})
      })

      const inputCountBefore = host.subgraph.inputs.length
      host.properties.proxyWidgets = [[String(inner.id), 'seed']]
      flushProxyWidgetMigration({ hostNode: host })

      expect(host.subgraph.inputs).toHaveLength(inputCountBefore)
      expect(readHostQuarantine(host)).toEqual([
        expect.objectContaining({
          originalEntry: [String(inner.id), 'seed'],
          reason: 'missingSubgraphInput',
        }),
      ])
    })
  })

  describe('primitive fan-out repair', () => {
    it('repairs 1 primitive fanned out to 3 targets into a single SubgraphInput', () => {
      const host = buildHost()
      const { primitive, targets } = addPrimitiveWithTargets(host, {
        targetCount: 3,
      })

      const inputCountBefore = host.subgraph.inputs.length
      host.properties.proxyWidgets = [[String(primitive.id), 'value']]
      flushProxyWidgetMigration({ hostNode: host })

      expect(host.subgraph.inputs).toHaveLength(inputCountBefore + 1)
      for (const target of targets) {
        const slot = target.inputs[0]
        expect(slot.link).not.toBeNull()
        const link = host.subgraph.links.get(slot.link!)
        expect(link?.origin_id).not.toBe(primitive.id)
      }
    })

    it('coalesces duplicate cohort entries pointing at the same primitive', () => {
      const host = buildHost()
      const { primitive, targets } = addPrimitiveWithTargets(host, {
        targetCount: 2,
      })

      host.properties.proxyWidgets = [
        [String(primitive.id), 'value'],
        [String(primitive.id), 'value'],
      ]
      flushProxyWidgetMigration({ hostNode: host })

      for (const target of targets) {
        const slot = target.inputs[0]
        const link = host.subgraph.links.get(slot.link!)
        expect(link?.origin_id).not.toBe(primitive.id)
      }
    })

    it('host value wins over primitive widget value', () => {
      const host = buildHost()
      const { primitive } = addPrimitiveWithTargets(host, {
        targetCount: 2,
        primitiveValue: 11,
      })

      host.properties.proxyWidgets = [[String(primitive.id), 'value']]
      flushProxyWidgetMigration({
        hostNode: host,
        hostWidgetValues: [123],
      })

      expect(getPromotedInputValue(host, 'value')).toBe(123)
    })

    it('seeds value from the primitive widget when no host value is supplied', () => {
      const host = buildHost()
      const { primitive } = addPrimitiveWithTargets(host, {
        targetCount: 1,
        primitiveValue: 11,
      })

      host.properties.proxyWidgets = [[String(primitive.id), 'value']]
      flushProxyWidgetMigration({ hostNode: host })

      expect(getPromotedInputValue(host, 'value')).toBe(11)
    })

    it('seeds value from the primitive widget when JSON saved the legacy hole as null', () => {
      const host = buildHost()
      const { primitive } = addPrimitiveWithTargets(host, {
        primitiveValue: 11,
        targetCount: 1,
      })

      host.properties.proxyWidgets = [[String(primitive.id), 'value']]
      flushProxyWidgetMigration({ hostNode: host, hostWidgetValues: [null] })

      expect(getPromotedInputValue(host, 'value')).toBe(11)
    })

    it.for([
      { saved: [[], []], expected: [11, 11] },
      { saved: [[null], [null]], expected: [11, 11] },
      { saved: [[20], [null]], expected: [20, 11] },
      { saved: [[null], [20]], expected: [11, 20] },
    ])(
      'seeds two hosts that saved $saved with $expected',
      ({ saved, expected }) => {
        const { first, second } = buildTwoHosts()
        const { primitive } = addPrimitiveWithTargets(first, {
          primitiveValue: 11,
          targetCount: 1,
        })

        migrateEntry(first, primitive, 'value', saved[0])
        migrateEntry(second, primitive, 'value', saved[1])

        expect([
          getPromotedInputValue(first, 'value'),
          getPromotedInputValue(second, 'value'),
        ]).toEqual(expected)
      },
    )

    it('quarantines an unlinked primitive node with no fan-out', () => {
      const host = buildHost()
      const primitive = new LGraphNode('Primitive', 'PrimitiveNode')
      primitive.addOutput('value', '*')
      host.subgraph.add(primitive)

      host.properties.proxyWidgets = [[String(primitive.id), 'value']]
      flushProxyWidgetMigration({ hostNode: host })

      expect(readHostQuarantine(host)).toEqual([
        expect.objectContaining({
          originalEntry: [String(primitive.id), 'value'],
          reason: 'unlinkedSourceWidget',
        }),
      ])
    })

    it('quarantines all cohort entries when a target slot type is incompatible', () => {
      const host = buildHost()
      const { primitive, targets } = addPrimitiveWithTargets(host, {
        targetCount: 1,
      })
      targets[0].inputs[0].type = 'STRING'

      const inputCountBefore = host.subgraph.inputs.length
      host.properties.proxyWidgets = [[String(primitive.id), 'value']]
      flushProxyWidgetMigration({ hostNode: host })

      expect(host.subgraph.inputs).toHaveLength(inputCountBefore)
      expect(readHostQuarantine(host)).toEqual([
        expect.objectContaining({
          originalEntry: [String(primitive.id), 'value'],
          reason: 'primitiveBypassFailed',
        }),
      ])
    })

    it('keeps surviving primitive targets when one fan-out link is dangling', () => {
      const host = buildHost()
      const { primitive } = addPrimitiveWithTargets(host, { targetCount: 1 })

      const danglingLinkId = toLinkId(999_999)
      expect(host.subgraph.links.has(danglingLinkId)).toBe(false)
      const hostScope = graphScopeOf(host.subgraph)
      useLinkStore().registerLink(hostScope, {
        id: danglingLinkId,
        graphId: hostScope.owningGraphId,
        originNodeId: primitive.id,
        originSlot: 0,
        targetNodeId: toNodeId(999_999),
        targetSlot: 0,
        type: '*',
      })

      host.properties.proxyWidgets = [[String(primitive.id), 'value']]
      flushProxyWidgetMigration({ hostNode: host })

      expect(readHostQuarantine(host)).toEqual([
        expect.objectContaining({
          originalEntry: [String(primitive.id), 'value'],
          reason: 'primitiveBypassFailed',
        }),
      ])
    })

    it('keeps independent values across two hosts of the same subgraph', () => {
      const subgraph = createTestSubgraph()
      const hostA = createTestSubgraphNode(subgraph)
      const hostB = createTestSubgraphNode(subgraph)
      hostA.graph!.add(hostA)
      hostB.graph!.add(hostB)

      const primitive = new LGraphNode('PrimitiveNode', 'PrimitiveNode')
      primitive.addOutput('value', 'INT')
      primitive.addWidget('number', 'value', 0, () => {})
      subgraph.add(primitive)

      const target = new LGraphNode('Target')
      const slot = target.addInput('value', 'INT')
      slot.widget = { name: 'value' }
      target.addWidget('number', 'value', 0, () => {})
      subgraph.add(target)
      primitive.connect(0, target, 0)

      hostA.properties.proxyWidgets = [[String(primitive.id), 'value']]
      hostB.properties.proxyWidgets = [[String(primitive.id), 'value']]

      flushProxyWidgetMigration({
        hostNode: hostA,
        hostWidgetValues: [11],
      })
      flushProxyWidgetMigration({
        hostNode: hostB,
        hostWidgetValues: [22],
      })

      expect(hostA.properties.proxyWidgetErrorQuarantine).toBeUndefined()
      expect(hostB.properties.proxyWidgetErrorQuarantine).toBeUndefined()

      expect(getPromotedInputValue(hostA, 'value')).toBe(11)
      expect(getPromotedInputValue(hostB, 'value')).toBe(22)
    })
  })

  describe('preview exposure migration', () => {
    it('adds an exposure for a $$-prefixed preview source', () => {
      const host = buildHost()
      const inner = addInnerNode(host, 'Inner', (n) => {
        n.addWidget('text', '$$canvas-image-preview', '', () => {})
      })

      host.properties.proxyWidgets = [
        [String(inner.id), '$$canvas-image-preview'],
      ]
      flushProxyWidgetMigration({ hostNode: host })

      const exposures = usePreviewExposureStore().getExposures(
        host.rootGraph.id,
        String(host.id),
      )
      expect(exposures).toHaveLength(1)
      expect(exposures[0].sourcePreviewName).toBe('$$canvas-image-preview')
      expect(exposures[0].sourceNodeId).toBe(String(inner.id))
    })

    it('exposes legacy video and animation preview entries once under the canvas preview name before the previews are drawn', () => {
      const host = buildHost()
      const inner = addInnerNode(host, 'Inner')

      host.properties.proxyWidgets = [
        [String(inner.id), 'video-preview'],
        [String(inner.id), '$$comfy_animation_preview'],
      ]
      flushProxyWidgetMigration({ hostNode: host })

      expect(
        usePreviewExposureStore().getExposures(
          host.rootGraph.id,
          String(host.id),
        ),
      ).toEqual([
        expect.objectContaining({
          sourceNodeId: String(inner.id),
          sourcePreviewName: '$$canvas-image-preview',
        }),
      ])
      expect(host.properties.proxyWidgetErrorQuarantine).toBeUndefined()
    })

    it('classifies type:preview serialize:false widgets as preview exposure', () => {
      const host = buildHost()
      const inner = addInnerNode(host, 'Inner', (n) => {
        const widget = n.addWidget('text', 'videopreview', '', () => {})
        widget.type = 'preview'
        widget.serialize = false
      })

      host.properties.proxyWidgets = [[String(inner.id), 'videopreview']]
      flushProxyWidgetMigration({ hostNode: host })

      const exposures = usePreviewExposureStore().getExposures(
        host.rootGraph.id,
        String(host.id),
      )
      expect(exposures).toEqual([
        expect.objectContaining({
          sourceNodeId: String(inner.id),
          sourcePreviewName: 'videopreview',
        }),
      ])
    })

    it('produces a unique name on collision via nextUniqueName', () => {
      const host = buildHost()
      const innerA = addInnerNode(host, 'InnerA', (n) => {
        n.addWidget('text', '$$canvas-image-preview', '', () => {})
      })
      const innerB = addInnerNode(host, 'InnerB', (n) => {
        n.addWidget('text', '$$canvas-image-preview', '', () => {})
      })

      const store = usePreviewExposureStore()
      const locator = String(host.id)
      store.addExposure(host.rootGraph.id, locator, {
        sourceNodeId: String(innerA.id),
        sourcePreviewName: '$$canvas-image-preview',
      })

      host.properties.proxyWidgets = [
        [String(innerB.id), '$$canvas-image-preview'],
      ]
      flushProxyWidgetMigration({ hostNode: host })

      const exposures = store.getExposures(host.rootGraph.id, locator)
      expect(exposures).toHaveLength(2)
      const newExposure = exposures.find(
        (e) => e.sourceNodeId === String(innerB.id),
      )
      expect(newExposure?.name).toBe('$$canvas-image-preview_1')
    })

    it('reuses an existing exposure for the same source preview', () => {
      const host = buildHost()
      const inner = addInnerNode(host, 'Inner', (n) => {
        n.addWidget('text', '$$canvas-image-preview', '', () => {})
      })

      const store = usePreviewExposureStore()
      const locator = String(host.id)
      store.addExposure(host.rootGraph.id, locator, {
        sourceNodeId: String(inner.id),
        sourcePreviewName: '$$canvas-image-preview',
      })

      host.properties.proxyWidgets = [
        [String(inner.id), '$$canvas-image-preview'],
      ]
      flushProxyWidgetMigration({ hostNode: host })

      expect(store.getExposures(host.rootGraph.id, locator)).toHaveLength(1)
    })
  })

  describe('quarantine accumulation', () => {
    it('restores a quarantined numeric string as a number', () => {
      const subgraph = createTestSubgraph({
        inputs: [{ name: 'seed', type: 'INT' }],
      })
      const inner = new LGraphNode('Inner')
      const slot = inner.addInput('seed', 'INT')
      const widget = inner.addWidget('number', 'seed', 0, () => {})
      slot.widget = { name: widget.name }
      subgraph.add(inner)
      subgraph.inputNode.slots[0].connect(inner.inputs[0], inner)
      const host = createTestSubgraphNode(subgraph)
      host.graph!.add(host)

      appendQuarantine(host, [
        makeQuarantineEntry({
          originalEntry: ['-1', 'seed'],
          reason: 'missingSourceNode',
          hostValue: '42',
        }),
      ])

      expect(getPromotedInputValue(host, 'seed')).toBe(42)
    })

    it('quarantines entries whose source node has disappeared', () => {
      const host = buildHost()
      host.properties.proxyWidgets = [['9999', 'seed']]

      flushProxyWidgetMigration({ hostNode: host })

      expect(readHostQuarantine(host)).toEqual([
        {
          originalEntry: ['9999', 'seed'],
          reason: 'missingSourceNode',
          attemptedAtVersion: 1,
        },
      ])
    })

    it('quarantines entries whose source widget is missing on the source node', () => {
      const host = buildHost()
      const inner = addInnerNode(host, 'Inner')
      host.properties.proxyWidgets = [[String(inner.id), 'nonexistent']]

      flushProxyWidgetMigration({ hostNode: host })

      expect(readHostQuarantine(host)).toEqual([
        expect.objectContaining({
          originalEntry: [String(inner.id), 'nonexistent'],
          reason: 'missingSourceWidget',
        }),
      ])
    })

    it('preserves the host value on the quarantine row when one was supplied', () => {
      const host = buildHost()
      host.properties.proxyWidgets = [['9999', 'seed']]

      flushProxyWidgetMigration({
        hostNode: host,
        hostWidgetValues: [42],
      })

      expect(readHostQuarantine(host)).toEqual([
        expect.objectContaining({
          originalEntry: ['9999', 'seed'],
          reason: 'missingSourceNode',
          hostValue: 42,
        }),
      ])
    })

    it('round-trips appended entries via the public read helper', () => {
      const host = buildHost()
      host.properties.proxyWidgets = [['9999', 'seed']]
      flushProxyWidgetMigration({ hostNode: host })
      const first = readHostQuarantine(host)
      expect(first).toHaveLength(1)

      host.properties.proxyWidgets = [['9999', 'seed', 'inner-leaf']]
      flushProxyWidgetMigration({ hostNode: host })

      const after = readHostQuarantine(host)
      expect(after).toHaveLength(2)
      expect(after.map((e) => e.originalEntry)).toEqual([
        ['9999', 'seed'],
        ['9999', 'seed', 'inner-leaf'],
      ])
    })

    it('deduplicates entries with identical originalEntry tuples on re-flush', () => {
      const host = buildHost()
      host.properties.proxyWidgets = [['9999', 'seed']]
      flushProxyWidgetMigration({ hostNode: host })
      const firstQuarantine = readHostQuarantine(host)
      expect(firstQuarantine).toHaveLength(1)

      host.properties.proxyWidgets = [['9999', 'seed']]
      flushProxyWidgetMigration({ hostNode: host })

      expect(readHostQuarantine(host)).toEqual(firstQuarantine)
    })
  })

  describe('idempotency', () => {
    it('clears properties.proxyWidgets after a successful flush', () => {
      const host = buildHost()
      const inner = addInnerNode(host, 'Inner', (n) => {
        n.addWidget('text', '$$canvas-image-preview', '', () => {})
      })
      host.properties.proxyWidgets = [
        [String(inner.id), '$$canvas-image-preview'],
      ]

      flushProxyWidgetMigration({ hostNode: host })

      expect(host.properties.proxyWidgets).toBeUndefined()
    })

    it('re-running flush over a fully migrated host produces no further mutations', () => {
      const host = buildHost()
      const inner = addInnerNode(host, 'Inner', (n) => {
        n.addWidget('text', '$$canvas-image-preview', '', () => {})
      })
      host.properties.proxyWidgets = [
        [String(inner.id), '$$canvas-image-preview'],
      ]

      flushProxyWidgetMigration({ hostNode: host })

      const exposuresAfterFirst = usePreviewExposureStore()
        .getExposures(host.rootGraph.id, String(host.id))
        .map((e) => ({ ...e }))
      expect(exposuresAfterFirst).toHaveLength(1)

      flushProxyWidgetMigration({ hostNode: host })

      expect(host.properties.proxyWidgetErrorQuarantine).toBeUndefined()
      expect(
        usePreviewExposureStore().getExposures(
          host.rootGraph.id,
          String(host.id),
        ),
      ).toEqual(exposuresAfterFirst)
    })
  })

  describe('mixed cohort', () => {
    it('migrates a mixed value+preview cohort in one flush, preserving entry order', () => {
      const host = buildHost()
      const inner = addInnerNode(host, 'Inner', (n) => {
        const slot = n.addInput('seed', 'INT')
        slot.widget = { name: 'seed' }
        n.addWidget('number', 'seed', 0, () => {})
        n.addWidget('text', '$$canvas-image-preview', '', () => {})
      })

      const subgraphInputCountBefore = host.subgraph.inputs.length
      host.properties.proxyWidgets = [
        [String(inner.id), 'seed'],
        [String(inner.id), '$$canvas-image-preview'],
      ]
      flushProxyWidgetMigration({
        hostNode: host,
        hostWidgetValues: [99],
      })

      expect(host.subgraph.inputs).toHaveLength(subgraphInputCountBefore + 1)
      expect(host.subgraph.inputs.find((i) => i.name === 'seed')).toBeDefined()
      const exposures = usePreviewExposureStore().getExposures(
        host.rootGraph.id,
        String(host.id),
      )
      expect(exposures).toHaveLength(1)
      expect(exposures[0].sourcePreviewName).toBe('$$canvas-image-preview')
    })

    it('preserves sparse holes when supplied widgets_values is missing an index', () => {
      const host = buildHost()
      const inner = addInnerNode(host, 'Inner', (n) => {
        const slotA = n.addInput('a', 'INT')
        slotA.widget = { name: 'a' }
        n.addWidget('number', 'a', 0, () => {})
        const slotB = n.addInput('b', 'INT')
        slotB.widget = { name: 'b' }
        n.addWidget('number', 'b', 0, () => {})
      })

      host.properties.proxyWidgets = [
        [String(inner.id), 'a'],
        [String(inner.id), 'b'],
      ]
      const sparse: unknown[] = []
      sparse[1] = 'second-value'
      flushProxyWidgetMigration({
        hostNode: host,
        hostWidgetValues: sparse,
      })

      expect(host.subgraph.inputs.find((i) => i.name === 'a')).toBeDefined()
      expect(host.subgraph.inputs.find((i) => i.name === 'b')).toBeDefined()
    })
  })

  describe('integration with LGraph.configure', () => {
    it('runs through LGraph.configure when the migration hook is wired', () => {
      const host = buildHost()
      const inner = addInnerNode(host, 'Inner', (n) => {
        n.addWidget('text', '$$canvas-image-preview', '', () => {})
      })
      host.properties.proxyWidgets = [
        [String(inner.id), '$$canvas-image-preview'],
      ]

      const serialized = host.rootGraph.serialize()
      LGraph.proxyWidgetMigrationFlush = (hostNode, nodeData) =>
        flushProxyWidgetMigration({
          hostNode,
          hostWidgetValues: nodeData?.widgets_values,
        })

      const reloadedGraph = new LGraph()
      serialized.id = reloadedGraph.id
      const subgraph = host.subgraph
      const instanceData = host.serialize()
      LiteGraph.registerNodeType(
        subgraph.id,
        class TestSubgraphNode extends SubgraphNode {
          constructor() {
            super(reloadedGraph, subgraph, instanceData)
          }
        },
      )
      reloadedGraph.configure(serialized)

      const reloadedHost = reloadedGraph.getNodeById(host.id)
      expect(reloadedHost?.properties.proxyWidgets).toBeUndefined()
      expect(
        usePreviewExposureStore().getExposures(
          reloadedGraph.id,
          String(host.id),
        ),
      ).toEqual([
        expect.objectContaining({
          sourceNodeId: String(inner.id),
          sourcePreviewName: '$$canvas-image-preview',
        }),
      ])
    })
  })
})

describe('normalizeLegacyProxyWidgetEntry', () => {
  function createHostWithInnerWidget(widgetName: string) {
    const subgraph = createTestSubgraph()
    const innerNode = new LGraphNode('InnerNode')
    const input = innerNode.addInput('value', 'number')
    innerNode.addWidget('number', widgetName, 0, () => {})
    input.widget = { name: widgetName }
    subgraph.add(innerNode)

    const hostNode = createTestSubgraphNode(subgraph)
    hostNode.graph!.add(hostNode)

    return { innerNode, hostNode }
  }

  it('returns entry unchanged when it already resolves', () => {
    const { hostNode, innerNode } = createHostWithInnerWidget('seed')

    const result = normalizeLegacyProxyWidgetEntry(
      hostNode,
      String(innerNode.id),
      'seed',
    )

    expect(result).toEqual({
      sourceNodeId: String(innerNode.id),
      sourceWidgetName: 'seed',
    })
  })

  it('returns entry unchanged with disambiguator when it already resolves', () => {
    const { hostNode, innerNode } = createHostWithInnerWidget('seed')

    const result = normalizeLegacyProxyWidgetEntry(
      hostNode,
      String(innerNode.id),
      'seed',
      String(innerNode.id),
    )

    expect(result).toEqual({
      sourceNodeId: String(innerNode.id),
      sourceWidgetName: 'seed',
      disambiguatingSourceNodeId: String(innerNode.id),
    })
  })

  it('strips a single legacy prefix from widget name', () => {
    const innerSubgraph = createTestSubgraph()
    const samplerNode = new LGraphNode('Sampler')
    const samplerInput = samplerNode.addInput('seed', 'number')
    samplerNode.addWidget('number', 'noise_seed', 42, () => {})
    samplerInput.widget = { name: 'noise_seed' }
    innerSubgraph.add(samplerNode)

    const hostNode = createTestSubgraphNode(innerSubgraph)
    hostNode.graph!.add(hostNode)

    const prefixedName = `${samplerNode.id}: noise_seed`
    const result = normalizeLegacyProxyWidgetEntry(
      hostNode,
      String(samplerNode.id),
      prefixedName,
    )

    expect(result.sourceWidgetName).toBe('noise_seed')
    expect(result.disambiguatingSourceNodeId).toBe(String(samplerNode.id))
  })

  it('strips legacy prefix and surfaces it as disambiguator even when the bare name does not resolve', () => {
    const { hostNode, innerNode } = createHostWithInnerWidget('seed')

    const result = normalizeLegacyProxyWidgetEntry(
      hostNode,
      String(innerNode.id),
      '999: nonexistent_widget',
    )

    expect(result).toEqual({
      sourceNodeId: String(innerNode.id),
      sourceWidgetName: 'nonexistent_widget',
      disambiguatingSourceNodeId: '999',
    })
  })
})
