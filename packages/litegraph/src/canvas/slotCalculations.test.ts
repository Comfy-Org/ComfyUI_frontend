import { TitleMode } from '@comfyorg/graph-model/globalEnums'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type {
  INodeInputSlot,
  INodeOutputSlot,
} from '@comfyorg/graph-model/slots'
import { layoutStore } from '@comfyorg/graph-state/layout/layoutStore'
import { LayoutSource } from '@comfyorg/graph-state/layout/types'
import { BUILT_IN_THEME_PRESETS } from '@comfyorg/theme-core/builtInThemePresets'
import { resolveTheme } from '@comfyorg/theme-core/resolveTheme'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it } from 'vitest'

import type { LGraph } from '#/LGraph'
import type { LGraphNode } from '#/LGraphNode'
import { LiteGraph } from '#/litegraph'
import { provideThemeTokens } from '#/themeTokens'

import {
  calculateInputSlotPosFromSlot,
  getSlotLayout,
  getSlotLayoutAtPoint,
  getSlotPosition,
} from './slotCalculations'
import type { SlotPositionContext } from './slotCalculations'

const SLOT_HEIGHT = 20
const TITLE_HEIGHT = 30

beforeEach(() => {
  const previousMode = LiteGraph.vueNodesMode
  return () => {
    LiteGraph.vueNodesMode = previousMode
    provideThemeTokens(undefined)
  }
})

function useClassicTheme() {
  const tokens = resolveTheme(BUILT_IN_THEME_PRESETS.classic).cssTokens
  provideThemeTokens(() => tokens)
}

function makeContext(
  overrides: Partial<SlotPositionContext> = {},
): SlotPositionContext {
  return {
    nodeX: 100,
    nodeY: 200,
    nodeWidth: 180,
    nodeHeight: 120,
    collapsed: false,
    inputs: [],
    outputs: [],
    ...overrides,
  }
}

function publishAnchors(
  node: LGraphNode,
  anchors: {
    input?: [number, { x: number; y: number }][]
    output?: [number, { x: number; y: number }][]
  },
) {
  layoutStore.setDerivedSlotAnchors('root-graph', node.id, {
    input: new Map(anchors.input),
    output: new Map(anchors.output),
  })
}

function makeInput(overrides: Partial<INodeInputSlot> = {}): INodeInputSlot {
  return { name: 'input', type: 'INT', ...overrides } as INodeInputSlot
}

function makeOutput(overrides: Partial<INodeOutputSlot> = {}): INodeOutputSlot {
  return { name: 'output', type: 'INT', ...overrides } as INodeOutputSlot
}

function makeNode(
  overrides: Partial<{
    inputs: INodeInputSlot[]
    outputs: INodeOutputSlot[]
    collapsed: boolean
    titleMode: TitleMode
    type: string
    id: number
    position: [number, number]
    size: [number, number]
    renderingSize: [number, number]
  }> = {},
): LGraphNode {
  const position = overrides.position ?? [100, 200]
  const size = overrides.size ?? [180, 120]
  return fromPartial<LGraphNode>({
    id: toNodeId(overrides.id ?? 1),
    pos: position,
    size,
    renderingSize: overrides.renderingSize ?? size,
    flags: { collapsed: overrides.collapsed ?? false },
    title_mode: overrides.titleMode ?? TitleMode.NORMAL_TITLE,
    type: overrides.type ?? 'TestNode',
    _collapsed_width: 80,
    constructor: { slot_start_y: undefined },
    inputs: overrides.inputs ?? [],
    outputs: overrides.outputs ?? [],
    widgets: [],
    graph: { rootGraph: { id: 'root-graph' } },
  })
}

describe('calculateInputSlotPosFromSlot', () => {
  describe('collapsed node', () => {
    it('returns node origin offset upward by half title height', () => {
      const input = makeInput()
      const ctx = makeContext({ collapsed: true })
      const [x, y] = calculateInputSlotPosFromSlot(ctx, input)
      expect(x).toBe(100)
      expect(y).toBe(200 - TITLE_HEIGHT * 0.5)
    })
  })

  describe('hard-coded slot position', () => {
    it('returns node origin plus the hard-coded offset', () => {
      const input = makeInput({ pos: [10, 25] })
      const ctx = makeContext()
      const [x, y] = calculateInputSlotPosFromSlot(ctx, input)
      expect(x).toBe(110)
      expect(y).toBe(225)
    })
  })

  describe('default vertical layout', () => {
    it('places the first input slot at the correct x and y', () => {
      const input = makeInput()
      const ctx = makeContext({ inputs: [input] })
      const [x, y] = calculateInputSlotPosFromSlot(ctx, input)
      expect(x).toBe(100 + SLOT_HEIGHT * 0.5)
      expect(y).toBeCloseTo(200 + 0.7 * SLOT_HEIGHT)
    })

    it('places subsequent slots below the first', () => {
      const first = makeInput({ name: 'a' })
      const second = makeInput({ name: 'b' })
      const ctx = makeContext({ inputs: [first, second] })
      const [, y1] = calculateInputSlotPosFromSlot(ctx, first)
      const [, y2] = calculateInputSlotPosFromSlot(ctx, second)
      expect(y2).toBeCloseTo(y1 + SLOT_HEIGHT)
    })

    it('respects slotStartY offset', () => {
      const input = makeInput()
      const base = makeContext({ inputs: [input] })
      const withOffset = makeContext({ inputs: [input], slotStartY: 40 })
      const [, yBase] = calculateInputSlotPosFromSlot(base, input)
      const [, yOffset] = calculateInputSlotPosFromSlot(withOffset, input)
      expect(yOffset).toBeCloseTo(yBase + 40)
    })

    it('excludes widget input slots from vertical ordering', () => {
      const widget = makeInput({ name: 'widget', widget: { name: 'widget' } })
      const regular = makeInput({ name: 'regular' })
      const ctx = makeContext({
        inputs: [widget, regular],
        widgets: [{ name: 'widget' }],
      })
      const [, yRegular] = calculateInputSlotPosFromSlot(ctx, regular)
      expect(yRegular).toBeCloseTo(200 + 0.7 * SLOT_HEIGHT)
    })

    it('uses the legacy fallback position for a widget input itself', () => {
      const widget = makeInput({ name: 'widget', widget: { name: 'widget' } })
      const ctx = makeContext({
        inputs: [makeInput(), widget],
        widgets: [{ name: 'widget' }],
      })

      const [, y] = calculateInputSlotPosFromSlot(ctx, widget)

      expect(y).toBeCloseTo(200 - 0.3 * SLOT_HEIGHT)
    })

    it('uses the node origin for a detached input', () => {
      const detached = makeInput()
      const ctx = makeContext({ inputs: [makeInput(), makeInput()] })

      const position = calculateInputSlotPosFromSlot(ctx, detached)

      expect(position).toEqual([100, 200])
    })

    it('skips empty entries in a sparse inputs array', () => {
      const regular = makeInput({ name: 'regular' })
      const inputs = [makeInput({ name: 'first' })] as INodeInputSlot[]
      inputs[2] = regular
      const ctx = makeContext({ inputs })

      const [, y] = calculateInputSlotPosFromSlot(ctx, regular)

      expect(y).toBeCloseTo(200 + 1.7 * SLOT_HEIGHT)
    })

    it('does not throw when an earlier input is undefined', () => {
      const regular = makeInput({ name: 'regular' })
      const inputs = [
        undefined as unknown as INodeInputSlot,
        makeInput({ name: 'second' }),
        regular,
      ]
      const ctx = makeContext({ inputs })

      const [, y] = calculateInputSlotPosFromSlot(ctx, regular)

      expect(y).toBeCloseTo(200 + 1.7 * SLOT_HEIGHT)
    })

    it('excludes slots with hard-coded positions from vertical ordering', () => {
      const fixed = makeInput({ name: 'fixed', pos: [0, 50] })
      const regular = makeInput({ name: 'regular' })
      const ctx = makeContext({ inputs: [fixed, regular] })
      const [, y] = calculateInputSlotPosFromSlot(ctx, regular)
      expect(y).toBeCloseTo(200 + 0.7 * SLOT_HEIGHT)
    })
  })
})

describe('getSlotPosition — legacy fallback (vueNodesMode disabled)', () => {
  beforeEach(() => {
    LiteGraph.vueNodesMode = false
  })

  it('calculates input slot position from node.pos', () => {
    const input = makeInput()
    const node = makeNode({ inputs: [input] })
    const [x, y] = getSlotPosition(node, 0, true)
    expect(x).toBe(100 + SLOT_HEIGHT * 0.5)
    expect(y).toBeCloseTo(200 + 0.7 * SLOT_HEIGHT)
  })

  it('calculates output slot position from node.pos', () => {
    const output = makeOutput()
    const node = makeNode({ outputs: [output] })
    const [x, y] = getSlotPosition(node, 0, false)
    expect(x).toBeCloseTo(100 + 180 + 1 - SLOT_HEIGHT * 0.5)
    expect(y).toBeCloseTo(200 + 0.7 * SLOT_HEIGHT)
  })

  it('returns node origin offset upward when node is collapsed and requesting input', () => {
    const input = makeInput()
    const node = makeNode({ inputs: [input], collapsed: true })
    const [x, y] = getSlotPosition(node, 0, true)
    expect(x).toBe(100)
    expect(y).toBe(200 - TITLE_HEIGHT * 0.5)
  })

  it('returns node origin offset right when node is collapsed and requesting output', () => {
    const output = makeOutput()
    const node = makeNode({ outputs: [output], collapsed: true })
    const [x, y] = getSlotPosition(node, 0, false)
    expect(x).toBe(180)
    expect(y).toBe(200 - TITLE_HEIGHT * 0.5)
  })

  it('returns node origin for out-of-range input slot index', () => {
    const node = makeNode()
    const [x, y] = getSlotPosition(node, 5, true)
    expect(x).toBe(100)
    expect(y).toBe(200)
  })
})

describe('Vue slot geometry', () => {
  beforeEach(() => {
    LiteGraph.vueNodesMode = true
    layoutStore.resetForTests()
  })

  it('combines derived slot anchors with the current node position', () => {
    const node = makeNode({
      inputs: [makeInput()],
      position: [300, 400],
    })
    publishAnchors(node, { input: [[0, { x: 0, y: 73 }]] })

    expect(getSlotPosition(node, 0, true)).toEqual([300, 473])
    const graph = fromPartial<LGraph>({
      _nodes: [node],
      rootGraph: { id: 'root-graph' },
    })
    expect(getSlotLayoutAtPoint(graph, { x: 300, y: 473 }, node)).toEqual(
      getSlotLayout(node, 0, true),
    )

    node.pos[0] = 450
    node.pos[1] = 500
    expect(getSlotPosition(node, 0, true)).toEqual([450, 573])
  })

  it('skips empty input entries when placing unanchored Vue slots', () => {
    const inputs = [
      undefined as unknown as INodeInputSlot,
      makeInput({ name: 'a' }),
      makeInput({ name: 'b' }),
    ]
    const node = makeNode({ inputs, position: [300, 400] })
    const dense = makeNode({
      inputs: [makeInput({ name: 'a' }), makeInput({ name: 'b' })],
      position: [300, 400],
    })

    expect(getSlotPosition(node, 1, true)).toEqual(
      getSlotPosition(dense, 0, true),
    )
    expect(getSlotPosition(node, 2, true)).toEqual(
      getSlotPosition(dense, 1, true),
    )
  })

  it('places slots below the Vue header before the node publishes anchors', () => {
    const node = makeNode({
      inputs: [makeInput()],
      outputs: [makeOutput()],
      position: [300, 400],
      size: [240, 160],
    })

    expect(getSlotPosition(node, 0, true)).toEqual([300, 412])
    expect(getSlotPosition(node, 0, false)).toEqual([540, 412])

    node.pos[0] = 320
    node.pos[1] = 450
    node.size[0] = 300

    expect(getSlotPosition(node, 0, true)).toEqual([320, 462])
    expect(getSlotPosition(node, 0, false)).toEqual([620, 462])
  })

  it('finds an anchored slot immediately outside node bounds', () => {
    const node = makeNode({ inputs: [makeInput()], position: [300, 400] })
    publishAnchors(node, { input: [[0, { x: -6, y: 14 }]] })
    const graph = fromPartial<LGraph>({
      _nodes: [node],
      rootGraph: { id: 'root-graph' },
    })

    expect(getSlotLayoutAtPoint(graph, { x: 284, y: 414 })).toEqual(
      getSlotLayout(node, 0, true),
    )
  })

  it('finds protruding slots without relying on nearby node bounds', () => {
    const node = makeNode({ inputs: [makeInput()], position: [300, 400] })
    publishAnchors(node, { input: [[0, { x: -6, y: 14 }]] })
    const overlappingNode = makeNode({ position: [280, 390] })
    const graph = fromPartial<LGraph>({
      _nodes: [node, overlappingNode],
      rootGraph: { id: 'root-graph' },
    })

    expect(getSlotLayoutAtPoint(graph, { x: 284, y: 414 })).toEqual(
      getSlotLayout(node, 0, true),
    )
  })

  it('prefers the top rendered slot when nodes overlap', () => {
    const topNode = makeNode({ id: 1, inputs: [makeInput()] })
    const laterNode = makeNode({ id: 2, inputs: [makeInput()] })
    const graph = fromPartial<LGraph>({
      _nodes: [topNode, laterNode],
      rootGraph: { id: 'root-graph' },
    })
    for (const [node, zIndex] of [
      [topNode, 2],
      [laterNode, 1],
    ] as const) {
      layoutStore.applyOperation({
        type: 'createNode',
        graphId: 'root-graph',
        nodeId: node.id,
        layout: {
          id: node.id,
          position: { x: 100, y: 200 },
          size: { width: 180, height: 120 },
          zIndex,
          visible: true,
          bounds: { x: 100, y: 200, width: 180, height: 120 },
        },
        timestamp: 0,
        source: LayoutSource.Canvas,
      })
    }

    expect(getSlotLayoutAtPoint(graph, { x: 100, y: 214 })?.nodeId).toBe(
      topNode.id,
    )
  })

  it('uses widget slot visual positions for connected and unconnected inputs', () => {
    const widgetInput = makeInput({
      widget: { name: 'widget' },
      pos: [10, 88],
    })
    const node = makeNode({
      inputs: [widgetInput],
      position: [300, 400],
      size: [240, 160],
    })
    const graph = fromPartial<LGraph>({ nodes: [node] })

    expect(getSlotPosition(node, 0, true)).toEqual([300, 486])
    expect(getSlotLayoutAtPoint(graph, { x: 300, y: 486 }, node)).toEqual(
      getSlotLayout(node, 0, true),
    )
  })

  it('centres collapsed slots on the Vue header at the rendered collapsed width', () => {
    const node = makeNode({
      inputs: [makeInput()],
      outputs: [makeOutput()],
      collapsed: true,
      position: [300, 400],
      renderingSize: [80, 28],
    })

    expect(getSlotPosition(node, 0, true)).toEqual([300, 384])
    expect(getSlotPosition(node, 0, false)).toEqual([380, 384])
  })

  it('places collapsed and unanchored slots by the active theme geometry', () => {
    useClassicTheme()
    const collapsed = makeNode({
      inputs: [makeInput()],
      collapsed: true,
      position: [300, 400],
      renderingSize: [80, 30],
    })
    const unanchored = makeNode({
      inputs: [makeInput()],
      position: [300, 400],
      size: [240, 160],
    })

    expect(getSlotPosition(collapsed, 0, true)).toEqual([300, 385])
    expect(getSlotPosition(unanchored, 0, true)).toEqual([310, 414])
  })

  it('insets unanchored reroute slots by the active theme slot inset', () => {
    useClassicTheme()
    const reroute = makeNode({
      inputs: [makeInput()],
      outputs: [makeOutput()],
      titleMode: TitleMode.NO_TITLE,
      type: 'Reroute',
      position: [300, 400],
      size: [240, 160],
    })

    expect(getSlotPosition(reroute, 0, true)).toEqual([310, 380])
    expect(getSlotPosition(reroute, 0, false)).toEqual([530, 380])
  })

  it('ignores expanded slot anchors after the node collapses', () => {
    const node = makeNode({
      inputs: [makeInput()],
      outputs: [makeOutput()],
      collapsed: true,
      position: [300, 400],
      renderingSize: [80, 28],
    })
    publishAnchors(node, {
      input: [[0, { x: 0, y: 73 }]],
      output: [[0, { x: 180, y: 73 }]],
    })

    expect(getSlotPosition(node, 0, true)).toEqual([300, 384])
    expect(getSlotPosition(node, 0, false)).toEqual([380, 384])
  })

  it('accounts for headerless and reroute node structure', () => {
    const headerless = makeNode({
      inputs: [makeInput()],
      titleMode: TitleMode.NO_TITLE,
      position: [300, 400],
      size: [240, 160],
    })
    const reroute = makeNode({
      outputs: [makeOutput()],
      titleMode: TitleMode.NO_TITLE,
      type: 'Reroute',
      position: [300, 400],
      size: [240, 160],
    })

    expect(getSlotPosition(headerless, 0, true)).toEqual([300, 384])
    expect(getSlotPosition(reroute, 0, false)).toEqual([540, 380])
  })
})
