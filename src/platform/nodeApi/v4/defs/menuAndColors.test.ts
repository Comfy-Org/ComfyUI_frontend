import { reportError } from '@comfyorg/telemetry/reportError'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi
} from 'vitest'

import { LGraph, LGraphCanvas, LiteGraph } from '@/lib/litegraph/src/litegraph'
import type {
  IContextMenuValue,
  LGraphNode
} from '@/lib/litegraph/src/litegraph'

import { createComfyApi } from '@/platform/nodeApi/v4/comfyApi'
import type { ComfyApiHost } from '@/platform/nodeApi/v4/comfyApi'
import type {
  DefRegistry,
  NodeDefBuilder,
  NodeHandle,
  NodeMenuItem,
  PackHandle
} from '@/platform/nodeApi/v4/types'
import { getExtensionMenuSection } from '@/lib/litegraph/src/types/nodeMenu'
import { hostNodeDef, registerHostType } from './__fixtures__/hostNodeTypes'
import { PACK_MENU_ITEM_LIMIT } from './nodeMenu'
import { expectRefusal } from '@/platform/nodeApi/v4/__tests__/refusal'
import { registerTestPack } from '@/platform/nodeApi/v4/__tests__/testPack'

const TYPE = 'Pack/Probe'

describe('node menus and colors', () => {
  let graph: LGraph
  let defs: DefRegistry
  let host: ComfyApiHost
  let api: ReturnType<typeof createComfyApi>

  let packId: PackHandle

  beforeEach(() => {
    graph = new LGraph()
    api = createComfyApi({ getGraph: () => graph })
    packId = registerTestPack(api)
    defs = api.comfy.defs
    host = api.host
    registerHostType(host.nodeTypeHooks, hostNodeDef(TYPE))
  })

  function extend(apply: (builder: NodeDefBuilder) => void) {
    const stop = defs.extend(packId, TYPE, apply)
    onTestFinished(stop)
    return stop
  }

  function withItems(...items: NodeMenuItem[]) {
    return extend((builder) => {
      for (const item of items) builder.addMenuItem(item)
    })
  }

  function withUntypedItems(...items: object[]) {
    return extend((builder) => {
      for (const item of items) {
        Reflect.apply(builder.addMenuItem, builder, [item])
      }
    })
  }

  function added(): LGraphNode {
    const node = LiteGraph.createNode(TYPE)
    assert(node)
    graph.add(node)
    return node
  }

  function menuOf(node: LGraphNode): IContextMenuValue[] {
    return host.nodeTypeHooks.getNodeMenuItems(node)
  }

  function click(entry: IContextMenuValue | undefined) {
    assert(entry?.callback)
    void Reflect.apply(entry.callback, null, [])
  }

  describe('addMenuItem', () => {
    it('adds an entry that runs with the node', () => {
      const run = vi.fn()
      withItems({ label: 'Reset', run })
      const node = added()

      const [entry] = menuOf(node)
      click(entry)

      expect(entry.content).toBe('Reset')
      expect(run).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ id: String(node.id) })
      )
    })

    it('labels an entry from the node, and shows it only when asked to', () => {
      const shown: NodeHandle[] = []
      withUntypedItems(
        {
          label: (node: NodeHandle) => `Reset ${node.getTitle()}`,
          when: (node: NodeHandle) => {
            shown.push(node)
            return node.getTitle() === 'Shown'
          },
          run: () => {}
        },
        {
          label: 'Truthy is not true',
          when: () => 'yes',
          run: () => {}
        }
      )
      const node = added()

      expect(menuOf(node)).toEqual([])

      node.title = 'Shown'

      expect(menuOf(node).map((entry) => entry.content)).toEqual([
        'Reset Shown'
      ])
      expect(shown).toHaveLength(2)
    })

    it('opens a submenu whose entries run with the node', () => {
      const run = vi.fn()
      withItems({ label: 'Pick', items: () => [{ label: 'First', run }] })
      const node = added()

      const [entry] = menuOf(node)
      const options = entry.submenu?.options ?? []
      const [child] = options.filter(
        (option): option is IContextMenuValue =>
          typeof option === 'object' && option !== null
      )
      click(child)

      expect(entry).toMatchObject({ content: 'Pick', has_submenu: true })
      expect(child.content).toBe('First')
      expect(run).toHaveBeenCalledOnce()
    })

    it('builds a submenu from the node, and leaves out an empty one', () => {
      const run = vi.fn()
      withItems(
        { label: 'Empty', items: () => [] },
        { label: 'Filled', items: (node) => [{ label: node.type ?? '', run }] }
      )

      const entries = menuOf(added())

      expect(entries.map((entry) => entry.content)).toEqual(['Filled'])
      expect(entries[0].submenu?.options).toEqual([
        expect.objectContaining({ content: TYPE })
      ])
    })

    it('orders a pack’s entries segment by segment, numbers by value, ties as added', () => {
      withItems(
        { label: 'ten', order: '10', run: () => {} },
        { label: 'none', run: () => {} },
        { label: 'early', order: '-1', run: () => {} },
        { label: 'also none', order: '0', run: () => {} },
        { label: 'two', order: ['2'], run: () => {} }
      )

      expect(menuOf(added()).map((entry) => entry.content)).toEqual([
        'early',
        'none',
        'also none',
        'two',
        'ten'
      ])
    })

    it('groups entries by the first of two or more segments, a section for each group', () => {
      withItems(
        { label: 'seed 2', order: 'seed/2', run: () => {} },
        { label: 'plain', run: () => {} },
        { label: 'tools', order: ['tools', '1'], run: () => {} },
        { label: 'seed 10', order: 'seed/10', run: () => {} }
      )

      const entries = menuOf(added())

      expect(entries.map((entry) => entry.content)).toEqual([
        'plain',
        'seed 2',
        'seed 10',
        'tools'
      ])
      expect(new Set(entries.map(getExtensionMenuSection)).size).toBe(3)
      expect(getExtensionMenuSection(entries[1])).toBe(
        getExtensionMenuSection(entries[2])
      )
    })

    it('gives each pack its own section, packs by display name, and orders only within a pack', () => {
      const zeta = registerTestPack(api, {
        segment: 'ComfyUI-Zeta',
        id: 'zeta-pack',
        version: '1.0.0'
      })
      const alpha = registerTestPack(api, {
        segment: 'alpha-nodes',
        id: 'alpha-pack',
        version: '1.0.0'
      })
      onTestFinished(
        defs.extend(zeta, TYPE, (builder) =>
          builder.addMenuItem({ label: 'Z first', order: '-5', run() {} })
        )
      )
      onTestFinished(
        defs.extend(alpha, TYPE, (builder) =>
          builder.addMenuItem({ label: 'A late', order: '9', run() {} })
        )
      )

      const entries = menuOf(added())

      expect(entries.map((entry) => entry.content)).toEqual([
        'A late',
        'Z first'
      ])
      expect(getExtensionMenuSection(entries[0])).not.toBe(
        getExtensionMenuSection(entries[1])
      )
    })

    it(`collapses a pack with more than ${PACK_MENU_ITEM_LIMIT} entries into one submenu named after the pack`, () => {
      const run = vi.fn()
      withItems(
        ...Array.from({ length: PACK_MENU_ITEM_LIMIT }, (_, index) => ({
          label: `item ${index}`,
          order: `main/${index}`,
          run
        })),
        { label: 'Pick', order: 'more/1', items: () => [{ label: 'One', run }] }
      )

      const [entry, ...rest] = menuOf(added())
      const options = (entry.submenu?.options ?? []).map((option) =>
        option && typeof option === 'object' ? option : undefined
      )

      expect(rest).toEqual([])
      expect(entry).toMatchObject({ content: 'test-pack', has_submenu: true })
      expect(options.map((option) => option?.content)).toEqual([
        'item 0',
        'item 1',
        'item 2',
        'item 3',
        'item 4',
        undefined,
        'Pick › One'
      ])
      click(options[6])
      expect(run).toHaveBeenCalledOnce()
    })

    it(`keeps a pack with ${PACK_MENU_ITEM_LIMIT} entries inline`, () => {
      withItems(
        ...Array.from({ length: PACK_MENU_ITEM_LIMIT }, (_, index) => ({
          label: `item ${index}`,
          run: () => {}
        }))
      )

      expect(menuOf(added())).toHaveLength(PACK_MENU_ITEM_LIMIT)
    })

    it('gives no entries for a node outside a graph', () => {
      withItems({ label: 'Reset', run: () => {} })
      const node = LiteGraph.createNode(TYPE)
      assert(node)

      expect(menuOf(node)).toEqual([])

      graph.add(node)

      expect(menuOf(node)).toHaveLength(1)
    })

    it('reports an entry whose label, test or submenu fails, and shows the others', () => {
      const broken = new Error('label failed')
      withUntypedItems(
        {
          label: () => {
            throw broken
          },
          run: () => {}
        },
        { label: () => 5, run: () => {} },
        { label: 'Bad items', items: () => 'x' },
        { label: 'Kept', run: () => {} }
      )

      expect(menuOf(added()).map((entry) => entry.content)).toEqual(['Kept'])
      expect(reportError).toHaveBeenCalledWith(
        broken,
        expect.objectContaining({ tags: { event: 'addMenuItem' } })
      )
      expect(reportError).toHaveBeenCalledTimes(3)
    })

    it('reports an entry whose test rejects, once, and does not show it', async () => {
      const broken = new Error('when rejected')
      withUntypedItems({
        label: 'Async',
        when: () => Promise.reject(broken),
        run: () => {}
      })
      const node = added()

      expect(menuOf(node)).toEqual([])
      expect(menuOf(node)).toEqual([])
      await Promise.resolve()

      expect(reportError).toHaveBeenCalledExactlyOnceWith(
        broken,
        expect.objectContaining({ tags: { event: 'addMenuItem' } })
      )
    })

    it('reports an entry that throws when run', () => {
      const broken = new Error('run failed')
      withItems({
        label: 'Run',
        run: () => {
          throw broken
        }
      })

      click(menuOf(added())[0])

      expect(reportError).toHaveBeenCalledWith(
        broken,
        expect.objectContaining({ tags: { event: 'addMenuItem' } })
      )
    })

    it('does not run an entry for a node removed since the menu opened', () => {
      const run = vi.fn()
      withItems({ label: 'Run', run })
      const node = added()
      const [entry] = menuOf(node)

      graph.remove(node)
      click(entry)

      expect(run).not.toHaveBeenCalled()
    })

    it.for([
      {
        name: 'an entry',
        item: (run: () => void) => ({ label: 'Run', run }),
        entryOf: (menu: IContextMenuValue[]) => menu[0]
      },
      {
        name: 'a submenu entry',
        item: (run: () => void) => ({
          label: 'Pick',
          items: () => [{ label: 'First', run }]
        }),
        entryOf: (menu: IContextMenuValue[]) =>
          (menu[0]?.submenu?.options ?? []).find(
            (option): option is IContextMenuValue =>
              typeof option === 'object' && option !== null
          )
      }
    ])(
      'does not run $name of an extension disposed since the menu opened',
      ({ item, entryOf }) => {
        const run = vi.fn()
        const stop = withItems(item(run))
        const entry = entryOf(menuOf(added()))

        stop()
        click(entry)

        expect(run).not.toHaveBeenCalled()
      }
    )

    it('asks for the submenu each time the menu opens', () => {
      const items = [{ label: 'First', run: () => {} }]
      withItems({ label: 'Pick', items: () => items })
      const node = added()

      expect(menuOf(node)[0].submenu?.options).toHaveLength(1)
      items.push({ label: 'Second', run: () => {} })

      expect(menuOf(node)[0].submenu?.options).toHaveLength(2)
    })

    it('removes its entries when the extension is unsubscribed', () => {
      const stop = withItems({ label: 'Gone', run: () => {} })
      withItems({ label: 'Kept', run: () => {} })

      stop()

      expect(menuOf(added()).map((entry) => entry.content)).toEqual(['Kept'])
    })

    it.for([
      { name: 'a value that is not an object', item: 'Reset' },
      { name: 'an unknown field', item: { label: 'x', run() {}, icon: 'i' } },
      { name: 'a label that is a number', item: { label: 5, run() {} } },
      {
        name: 'a test that is not a function',
        item: { label: 'x', when: true, run() {} }
      },
      { name: 'a run that is not a function', item: { label: 'x', run: 'go' } },
      { name: 'neither run nor items', item: { label: 'x' } },
      {
        name: 'both run and items, the combined form',
        item: { label: 'x', run() {}, items: () => [] }
      },
      {
        name: 'a static items list',
        item: { label: 'x', items: [{ label: 'y', run() {} }] }
      },
      {
        name: 'an order that is a number, as it was before 4.0',
        item: { label: 'x', order: 1, run() {} }
      },
      {
        name: 'an order with an empty segment',
        item: { label: 'x', order: 'seed//2', run() {} }
      },
      {
        name: 'an empty list as an order',
        item: { label: 'x', order: [], run() {} }
      },
      {
        name: 'a list order holding a number',
        item: { label: 'x', order: ['seed', 2], run() {} }
      },
      { name: 'items that are an object', item: { label: 'x', items: {} } }
    ])('refuses $name and adds nothing', ({ item }) => {
      let refusal: unknown
      extend((builder) => {
        try {
          Reflect.apply(builder.addMenuItem, builder, [item])
        } catch (error) {
          refusal = error
        }
        builder.addMenuItem({ label: 'Control', run: () => {} })
      })

      expect(refusal).toBeInstanceOf(TypeError)
      expect(menuOf(added()).map((entry) => entry.content)).toEqual(['Control'])
    })
  })

  describe('type colors', () => {
    beforeEach(() => {
      const before = { ...LGraphCanvas.link_type_colors }
      return () => {
        for (const key of Object.keys(LGraphCanvas.link_type_colors)) {
          if (!Object.hasOwn(before, key))
            delete LGraphCanvas.link_type_colors[key]
        }
        Object.assign(LGraphCanvas.link_type_colors, before)
      }
    })

    it.for([5, '', null])('refuses %j as a type to read', (type) => {
      expectRefusal(
        () => Reflect.apply(defs.typeColor, defs, [type]),
        'typeColor'
      )
    })

    it('reads the color of a type, and nothing for a type nothing colors', () => {
      LGraphCanvas.link_type_colors.COLORED = '#123'
      LGraphCanvas.link_type_colors.CLEARED = ''

      expect(defs.typeColor('COLORED')).toBe('#123')
      expect(defs.typeColor('CLEARED')).toBeUndefined()
      expect(defs.typeColor('UNKNOWN')).toBeUndefined()
      expect(defs.typeColor('__proto__')).toBeUndefined()
    })

    it('has no way to color a type: a pack colors its own types in CSS', () => {
      expect(defs).not.toHaveProperty('setTypeColor')
    })
  })

  describe('node colors', () => {
    it('gives the colors of a named entry, frozen', () => {
      const red = defs.nodeColor('red')

      expect(red).toEqual({
        color: LGraphCanvas.node_colors.red.color,
        bgColor: LGraphCanvas.node_colors.red.bgcolor,
        groupColor: LGraphCanvas.node_colors.red.groupcolor
      })
      expect(Object.isFrozen(red)).toBe(true)
    })

    it.for(['ultraviolet', 'constructor', '__proto__'])(
      'gives nothing for %s',
      (name) => {
        expect(defs.nodeColor(name)).toBeUndefined()
      }
    )

    it.for([5, '', undefined])('refuses %j as a name', (name) => {
      expectRefusal(
        () => Reflect.apply(defs.nodeColor, defs, [name]),
        'nodeColor'
      )
    })
  })

  describe('type compatibility', () => {
    it.for([
      { output: 'IMAGE', input: 'IMAGE', compatible: true },
      { output: 'IMAGE', input: '*', compatible: true },
      { output: 'IMAGE', input: 'IMAGE,MASK', compatible: true },
      { output: 'IMAGE', input: 'LATENT', compatible: false }
    ])(
      'answers $compatible for $output into $input',
      ({ output, input, compatible }) => {
        expect(defs.isTypeCompatible(output, input)).toBe(compatible)
      }
    )

    it.for([
      [5, 'IMAGE'],
      ['IMAGE', undefined]
    ])('refuses %j and %j', ([output, input]) => {
      expectRefusal(
        () => Reflect.apply(defs.isTypeCompatible, defs, [output, input]),
        'isTypeCompatible'
      )
    })
  })
})
