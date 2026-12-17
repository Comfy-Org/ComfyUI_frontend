import { fromPartial } from '@total-typescript/shoehorn'
import { assert, describe, expect, it, onTestFinished, vi } from 'vitest'

import type {
  IContextMenuOptions,
  IContextMenuValue,
  INodeInputSlot,
  IWidget
} from '@/lib/litegraph/src/litegraph'

import type { CanvasPointerEvent } from '@comfyorg/graph-model/events'

import { resolveNodeDefText } from '@/i18n'
import { graphMenuHooks } from '@/lib/litegraph/src/canvas/graphMenuHooks'
import { withNodeMenuSource } from '@/lib/litegraph/src/canvas/nodeMenuSource'
import {
  LGraph,
  LGraphCanvas,
  LGraphNode,
  LiteGraph
} from '@/lib/litegraph/src/litegraph'
import { getNodeRepairItems } from '@/platform/graphRepair/repairMenu'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useExtensionStore } from '@/platform/extensions/stores/extensionStore'
import {
  createMockCanvasRenderingContext2D,
  createTestCanvas
} from '@/utils/__tests__/canvasTestUtils'

import {
  translateContextMenuItems,
  useContextMenuTranslation
} from './useContextMenuTranslation'

vi.mock(import('@/i18n'), () => ({
  resolveNodeDefText: vi.fn(),
  st: (key: string, fallback: string) =>
    key === 'contextMenu.Clone' ? 'Klonen' : fallback,
  t: (key: string) => key,
  te: (key: string) => key === 'contextMenu.Clone'
}))

vi.mock(import('@/platform/graphRepair/repairMenu'), { spy: true })

vi.mock(import('@/scripts/appInstance'), () => ({
  useApp: () =>
    fromPartial({
      collectCanvasMenuItems: () => [{ content: 'Canvas API item' }],
      collectNodeMenuItems: () => [{ content: 'Node API item' }]
    })
}))

describe('translateContextMenuItems', () => {
  it.for([
    ['Convert seed to input', 'Convert Seed label to input'],
    ['Convert seed to widget', 'Convert Seed label to widget']
  ])('prefers a label over the internal name in %s', ([content, expected]) => {
    const values = [fromPartial<IContextMenuValue>({ content })]
    const options = fromPartial<IContextMenuOptions>({
      extra: {
        inputs: [
          fromPartial<INodeInputSlot>({ name: 'seed', label: 'Seed label' })
        ],
        widgets: [fromPartial<IWidget>({ name: 'seed' })]
      }
    })

    translateContextMenuItems(values, options)

    expect(values[0].content).toBe(expected)
  })

  it('translates an item once when a submenu prepares it again', () => {
    const values = [
      fromPartial<IContextMenuValue>({ content: 'Convert a to input' })
    ]
    const options = fromPartial<IContextMenuOptions>({
      extra: {
        widgets: [
          fromPartial<IWidget>({ name: 'a', label: 'b' }),
          fromPartial<IWidget>({ name: 'b', label: 'c' })
        ]
      }
    })

    translateContextMenuItems(values, options)
    translateContextMenuItems(values, options)

    expect(values[0].content).toBe('Convert b to input')
  })

  it('translates submenu items with the menu inputs', () => {
    const values = [
      fromPartial<IContextMenuValue>({
        content: 'Inputs',
        submenu: { options: [{ content: 'Convert seed to input' }] }
      })
    ]
    const options = fromPartial<IContextMenuOptions>({
      extra: {
        inputs: [
          fromPartial<INodeInputSlot>({ name: 'seed', label: 'Seed label' })
        ]
      }
    })

    translateContextMenuItems(values, options)

    expect(values[0].submenu?.options).toEqual([
      { content: 'Convert Seed label to input' }
    ])
  })

  it('reads labels from the parent menu when the submenu has no node', () => {
    const values = [
      fromPartial<IContextMenuValue>({ content: 'Convert seed to widget' })
    ]
    const options = fromPartial<IContextMenuOptions>({
      parentMenu: {
        options: {
          extra: {
            widgets: [fromPartial<IWidget>({ name: 'seed', label: 'Seed' })]
          }
        }
      }
    })

    translateContextMenuItems(values, options)

    expect(values[0].content).toBe('Convert Seed to widget')
  })

  it('keeps primitive combo options and translates the items after them', () => {
    const clone = fromPartial<IContextMenuValue>({ content: 'Clone' })
    const values = [1, 2.5, 0, true, 'euler', null, clone] as unknown as (
      | IContextMenuValue
      | string
      | null
    )[]

    expect(() =>
      translateContextMenuItems(values, fromPartial<IContextMenuOptions>({}))
    ).not.toThrow()

    expect(values).toEqual([
      1,
      2.5,
      0,
      true,
      'euler',
      null,
      { content: 'Klonen' }
    ])
  })
})

describe('useContextMenuTranslation', () => {
  function installMenuHooks() {
    const prototype = LGraphCanvas.prototype
    const canvasMenu = Object.getOwnPropertyDescriptor(
      prototype,
      'getCanvasMenuOptions'
    )
    assert.exists(canvasMenu)
    onTestFinished(() => {
      Object.defineProperty(prototype, 'getCanvasMenuOptions', canvasMenu)
      delete graphMenuHooks.canvasMenuItems
      delete graphMenuHooks.nodeMenuItems
      delete graphMenuHooks.prepareMenu
      delete graphMenuHooks.showMenu
      delete graphMenuHooks.transformCanvasMenu
    })
    useContextMenuTranslation()
  }

  it('translates a LiteGraph.ContextMenu an extension constructs without options', () => {
    installMenuHooks()

    const menu = new LiteGraph.ContextMenu([{ content: 'Clone' }, 'Second'])
    onTestFinished(() => menu.close())

    expect(menu.root.textContent).toContain('Klonen')
    expect(menu.root.textContent).toContain('Second')
  })

  it('shows a node type title under its display name', () => {
    installMenuHooks()
    vi.mocked(resolveNodeDefText).mockImplementation((_field, name) =>
      name === 'KSampler' ? 'K采样器' : name
    )

    const menu = new LiteGraph.ContextMenu(['Clone'], { title: 'KSampler' })
    onTestFinished(() => menu.close())

    expect(menu.root.textContent).toContain('K采样器')
  })

  it('adds extension API items to the node menu the Vue node menu collects', () => {
    installMenuHooks()
    const canvas = createTestCanvas(
      new LGraph(),
      createMockCanvasRenderingContext2D()
    )

    const nodeItems = withNodeMenuSource(
      canvas,
      () => [],
      () => canvas.getNodeMenuOptions(new LGraphNode('Node'))
    ).map((i) => i?.content)

    expect(nodeItems.at(-1)).toBe('Node API item')
  })

  it('adds extension API items to the canvas and node menus', () => {
    installMenuHooks()
    const canvas = createTestCanvas(
      new LGraph(),
      createMockCanvasRenderingContext2D()
    )

    const canvasItems = canvas.getCanvasMenuOptions().map((i) => i?.content)
    const nodeItems = canvas
      .getNodeMenuOptions(new LGraphNode('Node'))
      .map((i) => i?.content)

    expect(canvasItems.at(-1)).toBe('Canvas API item')
    expect(nodeItems.at(-1)).toBe('Node API item')
  })

  it.for([
    {
      menu: 'the LiteGraph node menu',
      collect: (canvas: LGraphCanvas, node: LGraphNode) =>
        canvas.getNodeMenuOptions(node)
    },
    {
      menu: 'a node menu collected for Nodes 2.0',
      collect: (canvas: LGraphCanvas, node: LGraphNode) =>
        withNodeMenuSource(
          canvas,
          () => [],
          () => canvas.getNodeMenuOptions(node)
        )
    },
    {
      menu: 'a node menu the node supplies itself in Nodes 2.0',
      collect: (canvas: LGraphCanvas, node: LGraphNode) => {
        node.getMenuOptions = () => []
        return withNodeMenuSource(
          canvas,
          () => [],
          () => canvas.getNodeMenuOptions(node)
        )
      }
    }
  ])('adds one Repair section to $menu', ({ collect }) => {
    installMenuHooks()
    vi.mocked(getNodeRepairItems).mockReturnValue([
      { id: 'convert', label: 'Convert', action: vi.fn() }
    ])
    const graph = new LGraph()
    const canvas = createTestCanvas(graph, createMockCanvasRenderingContext2D())
    useCanvasStore().canvas = canvas
    const node = new LGraphNode('Custom node')
    graph.add(node)

    const contents = collect(canvas, node).map((item) => item?.content)

    expect(contents.filter((content) => content === 'Convert')).toHaveLength(1)
  })

  it('lets an extension transform the canvas menu items a later getCanvasMenuOptions patch adds, at menu open only', () => {
    installMenuHooks()
    const transform = vi.fn((items: (IContextMenuValue | string | null)[]) =>
      items.map((item) =>
        typeof item !== 'string' && item?.content === 'Workflow Image'
          ? { ...item, content: 'Workflow Image (routed)' }
          : item
      )
    )
    const disabledTransform = vi.fn(
      (items: (IContextMenuValue | string | null)[]) => items
    )
    const extensionStore = useExtensionStore()
    extensionStore.registerExtension({
      name: 'transformer',
      transformCanvasMenu: transform
    })
    extensionStore.registerExtension({
      name: 'disabled',
      transformCanvasMenu: disabledTransform
    })
    extensionStore.loadDisabledExtensionNames(['disabled'])
    const patched = LGraphCanvas.prototype.getCanvasMenuOptions
    LGraphCanvas.prototype.getCanvasMenuOptions = function () {
      return [...patched.call(this), null, { content: 'Workflow Image' }]
    }
    const shownLabels: (string | undefined)[][] = []
    graphMenuHooks.showMenu = (values) => {
      shownLabels.push(
        values.map((item) => (typeof item === 'string' ? item : item?.content))
      )
      return true
    }
    const canvas = createTestCanvas(
      new LGraph(),
      createMockCanvasRenderingContext2D()
    )

    canvas.getCanvasMenuOptions()
    expect(transform).not.toHaveBeenCalled()

    canvas.processContextMenu(
      undefined,
      fromPartial<CanvasPointerEvent>({ canvasX: 0, canvasY: 0 })
    )

    expect(transform).toHaveBeenCalledOnce()
    expect(disabledTransform).not.toHaveBeenCalled()
    expect(shownLabels).toEqual([
      expect.arrayContaining(['Workflow Image (routed)'])
    ])
  })

  it('leaves slot menus to the node menu, without the canvas menu transform', () => {
    installMenuHooks()
    const transform = vi.fn(
      (items: (IContextMenuValue | string | null)[]) => items
    )
    useExtensionStore().registerExtension({
      name: 'transformer',
      transformCanvasMenu: transform
    })
    const graph = new LGraph()
    const node = new LGraphNode('Node')
    node.addInput('in', 'INT')
    graph.add(node)
    const canvas = createTestCanvas(graph, createMockCanvasRenderingContext2D())
    const [x, y] = node.getInputPos(0)

    canvas.processContextMenu(
      node,
      fromPartial<CanvasPointerEvent>({ canvasX: x, canvasY: y })
    )
    expect(transform).not.toHaveBeenCalled()

    canvas.processContextMenu(
      undefined,
      fromPartial<CanvasPointerEvent>({ canvasX: 0, canvasY: 0 })
    )
    expect(transform).toHaveBeenCalledOnce()
  })
})
