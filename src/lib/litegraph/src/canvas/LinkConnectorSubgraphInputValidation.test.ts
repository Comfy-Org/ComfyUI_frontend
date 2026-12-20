import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  LinkConnector,
  MovingOutputLink,
  ToOutputRenderLink,
  LGraphNode,
  LLink,
} from '@/lib/litegraph/src/litegraph'
import { ToInputFromIoNodeLink } from '@/lib/litegraph/src/canvas/ToInputFromIoNodeLink'
import type {
  CanvasPointerEvent,
  NodeInputSlot,
} from '@/lib/litegraph/src/litegraph'
import { SUBGRAPH_INPUT_ID } from '@/lib/litegraph/src/constants'
import { LinkDirection } from '@comfyorg/graph-model/globalEnums'
import { toLinkId } from '@comfyorg/graph-model/linkId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'

import { createTestSubgraph } from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { createMockNodeInputSlot } from '@/utils/__tests__/litegraphTestUtils'
import { createMockCanvasPointerEvent } from '@/utils/__tests__/canvasTestUtils'

type MockPointerEvent = CanvasPointerEvent
type MockRenderLink = ToOutputRenderLink

describe('LinkConnector SubgraphInput connection validation', () => {
  let connector: LinkConnector
  const mockSetConnectingLinks = vi.fn()

  beforeEach(() => {
    connector = new LinkConnector(mockSetConnectingLinks)
  })
  describe('Link disconnection validation', () => {
    it('should properly cleanup a moved input link', () => {
      const subgraph = createTestSubgraph({
        inputs: [{ name: 'number_input', type: 'number' }],
      })

      const fromTargetNode = new LGraphNode('TargetNode')
      fromTargetNode.addInput('number_in', 'number')
      subgraph.add(fromTargetNode)

      const toTargetNode = new LGraphNode('TargetNode')
      toTargetNode.addInput('number_in', 'number')
      subgraph.add(toTargetNode)

      const startLink = subgraph.inputNode.slots[0].connect(
        fromTargetNode.inputs[0],
        fromTargetNode,
      )

      fromTargetNode.onConnectionsChange = vi.fn()
      toTargetNode.onConnectionsChange = vi.fn()

      const renderLink = new ToInputFromIoNodeLink(
        subgraph,
        subgraph.inputNode,
        subgraph.inputNode.slots[0],
        undefined,
        LinkDirection.CENTER,
        startLink,
      )
      renderLink.connectToInput(
        toTargetNode,
        toTargetNode.inputs[0],
        connector.events,
      )

      expect(fromTargetNode.inputs[0].link).toBeNull()
      expect(toTargetNode.inputs[0].link).not.toBeNull()
      expect(toTargetNode.onConnectionsChange).toHaveBeenCalledTimes(1)
      expect(fromTargetNode.onConnectionsChange).toHaveBeenCalledTimes(1)
    })
    it('should allow reconnection to same target', () => {
      const subgraph = createTestSubgraph({
        inputs: [{ name: 'number_input', type: 'number' }],
      })

      const node = new LGraphNode('TargetNode')
      node.addInput('number_in', 'number')
      subgraph.add(node)

      const link = subgraph.inputNode.slots[0].connect(node.inputs[0], node)

      const renderLink = new ToInputFromIoNodeLink(
        subgraph,
        subgraph.inputNode,
        subgraph.inputNode.slots[0],
        undefined,
        LinkDirection.CENTER,
        link,
      )
      renderLink.connectToInput(node, node.inputs[0], connector.events)
      expect(node.inputs[0].link).not.toBeNull()
    })
  })

  describe('MovingOutputLink validation', () => {
    it('should implement canConnectToSubgraphInput method', () => {
      const subgraph = createTestSubgraph({
        inputs: [{ name: 'number_input', type: 'number' }],
      })

      const sourceNode = new LGraphNode('SourceNode')
      sourceNode.addOutput('number_out', 'number')
      subgraph.add(sourceNode)

      const targetNode = new LGraphNode('TargetNode')
      targetNode.addInput('number_in', 'number')
      subgraph.add(targetNode)

      const link = new LLink(
        toLinkId(1),
        'number',
        sourceNode.id,
        0,
        targetNode.id,
        0,
      )
      subgraph.links.set(link.id, link)

      const movingLink = new MovingOutputLink(subgraph, link)

      expect(typeof movingLink.canConnectToSubgraphInput).toBe('function')
    })

    it('should validate type compatibility correctly', () => {
      const subgraph = createTestSubgraph({
        inputs: [{ name: 'number_input', type: 'number' }],
      })

      const sourceNode = new LGraphNode('SourceNode')
      sourceNode.addOutput('number_out', 'number')
      sourceNode.addOutput('string_out', 'string')
      subgraph.add(sourceNode)

      const targetNode = new LGraphNode('TargetNode')
      targetNode.addInput('number_in', 'number')
      targetNode.addInput('string_in', 'string')
      subgraph.add(targetNode)

      const validLink = new LLink(
        toLinkId(1),
        'number',
        sourceNode.id,
        0,
        targetNode.id,
        0,
      )
      subgraph.links.set(validLink.id, validLink)
      const validMovingLink = new MovingOutputLink(subgraph, validLink)

      const invalidLink = new LLink(
        toLinkId(2),
        'string',
        sourceNode.id,
        1,
        targetNode.id,
        1,
      )
      subgraph.links.set(invalidLink.id, invalidLink)
      const invalidMovingLink = new MovingOutputLink(subgraph, invalidLink)

      const numberInput = subgraph.inputs[0]

      expect(validMovingLink.canConnectToSubgraphInput(numberInput)).toBe(true)
      expect(invalidMovingLink.canConnectToSubgraphInput(numberInput)).toBe(
        false,
      )
    })

    it('should handle wildcard types', () => {
      const subgraph = createTestSubgraph({
        inputs: [{ name: 'wildcard_input', type: '*' }],
      })

      const sourceNode = new LGraphNode('SourceNode')
      sourceNode.addOutput('number_out', 'number')
      subgraph.add(sourceNode)

      const targetNode = new LGraphNode('TargetNode')
      targetNode.addInput('number_in', 'number')
      subgraph.add(targetNode)

      const link = new LLink(
        toLinkId(1),
        'number',
        sourceNode.id,
        0,
        targetNode.id,
        0,
      )
      subgraph.links.set(link.id, link)
      const movingLink = new MovingOutputLink(subgraph, link)

      const wildcardInput = subgraph.inputs[0]

      expect(movingLink.canConnectToSubgraphInput(wildcardInput)).toBe(true)
    })
  })

  describe('ToOutputRenderLink validation', () => {
    it('should implement canConnectToSubgraphInput method', () => {
      const subgraph = createTestSubgraph()
      const node = new LGraphNode('TestNode')
      node.id = toNodeId(1)
      node.addInput('test_in', 'number')
      subgraph.add(node)

      const slot = node.inputs[0] as NodeInputSlot
      const renderLink = new ToOutputRenderLink(subgraph, node, slot)

      expect(typeof renderLink.canConnectToSubgraphInput).toBe('function')
    })
  })

  describe('dropOnIoNode validation', () => {
    it('should prevent invalid connections when dropping on SubgraphInputNode', () => {
      const subgraph = createTestSubgraph({
        inputs: [{ name: 'number_input', type: 'number' }],
      })

      const sourceNode = new LGraphNode('SourceNode')
      sourceNode.addOutput('string_out', 'string')
      subgraph.add(sourceNode)

      const targetNode = new LGraphNode('TargetNode')
      targetNode.addInput('string_in', 'string')
      subgraph.add(targetNode)

      const link = new LLink(
        toLinkId(1),
        'string',
        sourceNode.id,
        0,
        targetNode.id,
        0,
      )
      subgraph.links.set(link.id, link)
      const movingLink = new MovingOutputLink(subgraph, link)

      connector.renderLinks.push(movingLink)
      connector.state.connectingTo = 'output'

      const mockEvent: MockPointerEvent = createMockCanvasPointerEvent(100, 100)

      const mockGetSlotInPosition = vi.fn().mockReturnValue(subgraph.inputs[0])
      subgraph.inputNode.getSlotInPosition = mockGetSlotInPosition

      const connectSpy = vi.spyOn(movingLink, 'connectToSubgraphInput')

      connector.dropOnIoNode(subgraph.inputNode, mockEvent)

      expect(console.warn).toHaveBeenCalledWith(
        'Invalid connection type',
        'string',
        '->',
        'number',
      )
      expect(connectSpy).not.toHaveBeenCalled()
    })

    it('should allow valid connections when dropping on SubgraphInputNode', () => {
      const subgraph = createTestSubgraph({
        inputs: [{ name: 'number_input', type: 'number' }],
      })

      const sourceNode = new LGraphNode('SourceNode')
      sourceNode.addOutput('number_out', 'number')
      subgraph.add(sourceNode)

      const targetNode = new LGraphNode('TargetNode')
      targetNode.addInput('number_in', 'number')
      subgraph.add(targetNode)

      const link = new LLink(
        toLinkId(1),
        'number',
        sourceNode.id,
        0,
        targetNode.id,
        0,
      )
      subgraph.links.set(link.id, link)
      const movingLink = new MovingOutputLink(subgraph, link)

      connector.renderLinks.push(movingLink)
      connector.state.connectingTo = 'output'

      const mockEvent: MockPointerEvent = createMockCanvasPointerEvent(100, 100)

      const mockGetSlotInPosition = vi.fn().mockReturnValue(subgraph.inputs[0])
      subgraph.inputNode.getSlotInPosition = mockGetSlotInPosition

      const connectSpy = vi.spyOn(movingLink, 'connectToSubgraphInput')

      connector.dropOnIoNode(subgraph.inputNode, mockEvent)

      expect(connectSpy).toHaveBeenCalledWith(
        subgraph.inputs[0],
        connector.events,
      )
    })
  })

  describe('dropping moved output links on the empty subgraph input', () => {
    it('connects every same-type link to the one widgetless input it creates', () => {
      const subgraph = createTestSubgraph({
        inputs: [{ name: 'seed', type: 'STRING' }],
      })
      const widgetNode = new LGraphNode('WidgetNode')
      const widgetSlot = widgetNode.addInput('text', 'STRING')
      widgetSlot.widget = {
        name: widgetNode.addWidget('text', 'text', '', () => {}).name,
      }
      subgraph.add(widgetNode)
      subgraph.inputs[0].connect(widgetSlot, widgetNode)

      const source = new LGraphNode('Source')
      source.addOutput('image', 'IMAGE')
      subgraph.add(source)
      const targets = ['A', 'B'].map((title) => {
        const node = new LGraphNode(title)
        node.addInput('image', 'IMAGE')
        subgraph.add(node)
        source.connect(0, node, 0)
        return node
      })

      connector.moveOutputLink(subgraph, source, source.outputs[0])
      vi.spyOn(subgraph.inputNode, 'getSlotInPosition').mockReturnValue(
        subgraph.inputNode.emptySlot,
      )
      connector.dropOnIoNode(
        subgraph.inputNode,
        createMockCanvasPointerEvent(0, 0),
      )

      const imageIndex = subgraph.inputs.findIndex(
        (input) => input.name === 'image',
      )
      expect(subgraph.inputs.map((input) => input.name)).toEqual([
        'image',
        'seed',
      ])
      expect(
        targets.map((node) => {
          const link = subgraph.getLink(node.inputs[0].link)
          return [link?.origin_id, link?.origin_slot]
        }),
      ).toEqual([
        [SUBGRAPH_INPUT_ID, imageIndex],
        [SUBGRAPH_INPUT_ID, imageIndex],
      ])
    })
  })

  describe('isSubgraphInputValidDrop', () => {
    it('should check if render links can connect to SubgraphInput', () => {
      const subgraph = createTestSubgraph({
        inputs: [{ name: 'number_input', type: 'number' }],
      })

      const sourceNode = new LGraphNode('SourceNode')
      sourceNode.addOutput('number_out', 'number')
      sourceNode.addOutput('string_out', 'string')
      subgraph.add(sourceNode)

      const targetNode = new LGraphNode('TargetNode')
      targetNode.addInput('number_in', 'number')
      targetNode.addInput('string_in', 'string')
      subgraph.add(targetNode)

      const validLink = new LLink(
        toLinkId(1),
        'number',
        sourceNode.id,
        0,
        targetNode.id,
        0,
      )
      const invalidLink = new LLink(
        toLinkId(2),
        'string',
        sourceNode.id,
        1,
        targetNode.id,
        1,
      )
      subgraph.links.set(validLink.id, validLink)
      subgraph.links.set(invalidLink.id, invalidLink)

      const validMovingLink = new MovingOutputLink(subgraph, validLink)
      const invalidMovingLink = new MovingOutputLink(subgraph, invalidLink)

      const subgraphInput = subgraph.inputs[0]

      connector.renderLinks.length = 0
      connector.renderLinks.push(invalidMovingLink)
      expect(connector.isSubgraphInputValidDrop(subgraphInput)).toBe(false)

      connector.renderLinks.length = 0
      connector.renderLinks.push(validMovingLink)
      expect(connector.isSubgraphInputValidDrop(subgraphInput)).toBe(true)

      connector.renderLinks.length = 0
      connector.renderLinks.push(invalidMovingLink, validMovingLink)
      expect(connector.isSubgraphInputValidDrop(subgraphInput)).toBe(true)
    })

    it('should handle render links without canConnectToSubgraphInput method', () => {
      const subgraph = createTestSubgraph({
        inputs: [{ name: 'number_input', type: 'number' }],
      })

      const mockLink: Partial<MockRenderLink> = {
        fromSlot: createMockNodeInputSlot({ type: 'number' }),
      }

      connector.renderLinks.push(mockLink as MockRenderLink)

      const subgraphInput = subgraph.inputs[0]

      expect(connector.isSubgraphInputValidDrop(subgraphInput)).toBe(false)
    })
  })
})
