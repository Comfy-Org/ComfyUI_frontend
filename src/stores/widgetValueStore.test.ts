import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import type { WidgetState } from '@comfyorg/graph-model/widgetState'
import type { WidgetValue } from '@comfyorg/graph-model/widgetValue'
import { describe, expect, it, vi } from 'vitest'

import { onGraphIntent } from '@/lib/litegraph/src/graphIntents'
import type { GraphIntentEvent } from '@/lib/litegraph/src/graphIntents'
import type { WidgetVisibilityComponent } from '@/types/widgetVisibility'
import type { UUID } from '@/utils/uuid'

import { useWidgetFolderLockStore } from './widgetFolderLockStore'
import { stripGraphPrefix, useWidgetValueStore } from './widgetValueStore'

function state<T>(
  type: string,
  value: T,
  extra: Partial<Omit<WidgetState<T>, 'type' | 'value'>> = {},
): Omit<WidgetState<T>, 'nodeId' | 'name' | 'y'> & { y?: number } {
  return { type, value, options: {}, ...extra }
}

function visibility(
  surfaces: WidgetVisibilityComponent['surfaces'],
  suppression: WidgetVisibilityComponent['suppression'] = {
    byExtension: false,
    byConnection: false,
    byUser: false,
  },
): WidgetVisibilityComponent {
  return { surfaces, suppression }
}

describe('useWidgetValueStore', () => {
  const graphA = 'graph-a' as UUID
  const graphB = 'graph-b' as UUID
  const seedA = widgetId(graphA, toNodeId('node-1'), 'seed')
  const seedB = widgetId(graphB, toNodeId('node-1'), 'seed')

  describe('folder lock components', () => {
    it('keeps host, interior, and graph locks independent through rename and unlock', () => {
      const store = useWidgetValueStore()
      const interior = widgetId(graphA, toNodeId('subgraph:node-1'), 'seed')
      const renamed = widgetId(graphA, toNodeId('node-1'), 'model')
      store.registerWidget(seedA, state('combo', 'MOSS/image/a.safetensors'))
      useWidgetFolderLockStore().set(seedA, { directory: ['MOSS', 'image'] })
      useWidgetFolderLockStore().set(interior, { directory: ['SDXL'] })
      useWidgetFolderLockStore().set(seedB, { directory: ['Flux'] })

      store.renameWidget(seedA, renamed)
      expect(useWidgetFolderLockStore().get(seedA)).toBeUndefined()
      expect(useWidgetFolderLockStore().get(renamed)).toEqual({
        directory: ['MOSS', 'image'],
      })
      useWidgetFolderLockStore().set(renamed, undefined)

      expect(useWidgetFolderLockStore().get(renamed)).toBeUndefined()
      expect(useWidgetFolderLockStore().get(interior)).toEqual({
        directory: ['SDXL'],
      })
      expect(useWidgetFolderLockStore().get(seedB)).toEqual({
        directory: ['Flux'],
      })
      expect(store.getWidget(renamed)?.value).toBe('MOSS/image/a.safetensors')
    })

    it.for([
      {
        name: 'widget deletion',
        remove: (store: ReturnType<typeof useWidgetValueStore>, id: WidgetId) =>
          store.deleteWidget(id),
      },
      {
        name: 'node deletion',
        remove: (store: ReturnType<typeof useWidgetValueStore>) =>
          store.clearNode(graphA, toNodeId('node-1')),
      },
      {
        name: 'graph clearing',
        remove: (store: ReturnType<typeof useWidgetValueStore>) =>
          store.clearGraph(graphA),
      },
      {
        name: 'discarding a detached node',
        remove: (store: ReturnType<typeof useWidgetValueStore>) =>
          store.releaseNodeWidgets(graphA, toNodeId('node-1'), {
            discardValues: true,
          }),
      },
      {
        name: 'widget type replacement',
        remove: (store: ReturnType<typeof useWidgetValueStore>, id: WidgetId) =>
          store.registerWidget(id, state('string', 'text')),
      },
    ])(
      'removes folder scope on $name without affecting another graph',
      ({ remove }) => {
        const store = useWidgetValueStore()
        store.registerWidget(seedA, state('combo', 'MOSS/a.safetensors'))
        useWidgetFolderLockStore().set(seedA, { directory: ['MOSS'] })
        useWidgetFolderLockStore().set(seedB, { directory: ['Flux'] })

        remove(store, seedA)

        expect(useWidgetFolderLockStore().get(seedA)).toBeUndefined()
        expect(useWidgetFolderLockStore().get(seedB)).toEqual({
          directory: ['Flux'],
        })
      },
    )

    it('preserves scope while a deleted node is retained for undo', () => {
      const store = useWidgetValueStore()
      store.registerWidget(seedA, state('combo', 'MOSS/a.safetensors'))
      useWidgetFolderLockStore().set(seedA, { directory: ['MOSS'] })

      store.releaseNodeWidgets(graphA, toNodeId('node-1'), {
        discardValues: false,
      })
      store.registerWidget(seedA, state('combo', 'ignored'))

      expect(useWidgetFolderLockStore().get(seedA)).toEqual({
        directory: ['MOSS'],
      })
    })
  })

  describe('widgetState.value access', () => {
    it('getWidget returns undefined for unregistered widget', () => {
      const store = useWidgetValueStore()
      expect(store.getWidget(seedA)).toBeUndefined()
    })

    it('does not create state while reading missing widgets', () => {
      const store = useWidgetValueStore()
      const onMutation = vi.fn()
      store.$subscribe(onMutation, { flush: 'sync' })

      expect(store.getWidget(seedA)).toBeUndefined()
      expect(store.getWidgetRenderState(seedA)).toBeUndefined()
      expect(store.getNodeWidgetIds(graphA, toNodeId('node-1'))).toEqual([])

      expect(onMutation).not.toHaveBeenCalled()
    })

    it('widgetState.value can be read and written directly', () => {
      const store = useWidgetValueStore()
      const registered = store.registerWidget(seedA, state('number', 100))!
      expect(registered.value).toBe(100)

      registered.value = 200
      expect(store.getWidget(seedA)?.value).toBe(200)
    })

    it('stores different value types', () => {
      const store = useWidgetValueStore()
      store.registerWidget(
        widgetId(graphA, toNodeId('node-1'), 'text'),
        state('string', 'hello'),
      )
      store.registerWidget(
        widgetId(graphA, toNodeId('node-1'), 'number'),
        state('number', 42),
      )
      store.registerWidget(
        widgetId(graphA, toNodeId('node-1'), 'boolean'),
        state('toggle', true),
      )
      store.registerWidget(
        widgetId(graphA, toNodeId('node-1'), 'array'),
        state('combo', [1, 2, 3]),
      )

      expect(
        store.getWidget(widgetId(graphA, toNodeId('node-1'), 'text'))?.value,
      ).toBe('hello')
      expect(
        store.getWidget(widgetId(graphA, toNodeId('node-1'), 'number'))?.value,
      ).toBe(42)
      expect(
        store.getWidget(widgetId(graphA, toNodeId('node-1'), 'boolean'))?.value,
      ).toBe(true)
      expect(
        store.getWidget(widgetId(graphA, toNodeId('node-1'), 'array'))?.value,
      ).toEqual([1, 2, 3])
    })
  })

  describe('widget registration', () => {
    it('registers a widget with minimal properties', () => {
      const store = useWidgetValueStore()
      const registered = store.registerWidget(seedA, state('number', 12345))!

      expect(registered.nodeId).toBe('node-1')
      expect(registered.name).toBe('seed')
      expect(registered.type).toBe('number')
      expect(registered.value).toBe(12345)
      expect(registered.disabled).toBeUndefined()
      expect(registered.serialize).toBeUndefined()
      expect(registered.options).toEqual({})
      expect(registered.y).toBe(0)
    })

    it('registers explicit widget layout y', () => {
      const store = useWidgetValueStore()
      const registered = store.registerWidget(
        seedA,
        state('number', 12345, { y: 42 }),
      )!

      expect(registered.y).toBe(42)
    })

    it('refreshes metadata without overwriting the current value', () => {
      const store = useWidgetValueStore()
      const first = store.registerWidget(seedA, state('number', 11))!
      first.value = 99

      const second = store.registerWidget(
        seedA,
        state('number', 11, {
          label: 'Updated seed',
          options: { min: 4 },
          disabled: true,
        }),
      )!
      expect(second).toBe(first)
      expect(second.value).toBe(99)
      expect(second.label).toBe('Updated seed')
      expect(second.options).toEqual({ min: 4 })
      expect(second.disabled).toBe(true)
    })

    it('replaces a stale entry when the widget type changes', () => {
      const store = useWidgetValueStore()
      const first = store.registerWidget(seedA, state('number', 5))!
      first.value = 42

      // After a subgraph convert the graphId:nodeId:name key can be reused by a
      // different widget. A type mismatch means it is not the same widget, so
      // the live type/value must win rather than the stale entry (BUG: a text
      // widget rendered as int until reload).
      const reconciled = store.registerWidget(seedA, state('string', 'hello'))!
      expect(reconciled.type).toBe('string')
      expect(reconciled.value).toBe('hello')
      expect(store.getWidget(seedA)?.type).toBe('string')
    })

    it('keeps the incumbent value on a same-type re-registration without announcing the init value', () => {
      const store = useWidgetValueStore()
      store.registerWidget(seedA, state('number', 20))
      const intents: GraphIntentEvent[] = []
      const unsubscribe = onGraphIntent((event) => intents.push(event))

      const registered = store.registerWidget(seedA, state('number', 10))!
      unsubscribe()

      expect(registered.value).toBe(20)
      expect(intents).toEqual([])
    })

    it('does not accept caller-owned identity during re-registration', () => {
      const store = useWidgetValueStore()
      store.registerWidget(seedA, state('number', 5))
      const stale = state('number', 10, { name: 'wrong' })
      Object.assign(stale, { nodeId: toNodeId('wrong') })

      const registered = store.registerWidget(seedA, stale)!

      expect(registered.nodeId).toBe(toNodeId('node-1'))
      expect(registered.name).toBe('wrong')
    })

    it('clears omitted render state when a widget id is recycled', () => {
      const store = useWidgetValueStore()
      store.registerWidget(seedA, state('number', 5), {
        tooltip: 'old',
      })

      store.registerWidget(seedA, state('string', 'new'))

      expect(store.getWidgetRenderState(seedA)).toEqual({})
    })

    it('refreshes byExtension and preserves byConnection on re-registration', () => {
      const store = useWidgetValueStore()
      store.registerWidget(
        seedA,
        state('number', 5),
        {},
        visibility(
          { canvas: 'shown', vueNode: 'shown', panel: 'shown' },
          { byExtension: true, byConnection: true, byUser: false },
        ),
      )

      store.registerWidget(
        seedA,
        state('number', 10),
        {},
        visibility({ canvas: 'never', vueNode: 'never', panel: 'never' }),
      )

      expect(store.getWidgetVisibility(seedA)).toEqual({
        surfaces: { canvas: 'never', vueNode: 'never', panel: 'never' },
        suppression: { byExtension: false, byConnection: true, byUser: false },
      })
    })

    it('resets visibility when the widget type changes', () => {
      const store = useWidgetValueStore()
      store.registerWidget(
        seedA,
        state('number', 5),
        {},
        visibility(
          { canvas: 'shown', vueNode: 'shown', panel: 'shown' },
          { byExtension: true, byConnection: true, byUser: false },
        ),
      )

      store.registerWidget(
        seedA,
        state('string', 'new'),
        {},
        visibility({ canvas: 'never', vueNode: 'never', panel: 'never' }),
      )

      expect(store.getWidgetVisibility(seedA)).toEqual({
        surfaces: { canvas: 'never', vueNode: 'never', panel: 'never' },
        suppression: { byExtension: false, byConnection: false, byUser: false },
      })
    })

    it.for([
      { nextType: 'number', nextValue: 10 },
      { nextType: 'string', nextValue: 'new' },
    ] as const)(
      "keeps a user's Hide when the widget re-registers as $nextType",
      ({ nextType, nextValue }) => {
        const store = useWidgetValueStore()
        store.registerWidget(
          seedA,
          state('number', 5),
          {},
          visibility(
            { canvas: 'shown', vueNode: 'shown', panel: 'shown' },
            { byExtension: false, byConnection: false, byUser: true },
          ),
        )

        store.registerWidget(
          seedA,
          state(nextType, nextValue),
          {},
          visibility({ canvas: 'shown', vueNode: 'shown', panel: 'shown' }),
        )

        expect(store.getWidgetVisibility(seedA)?.suppression.byUser).toBe(true)
      },
    )

    it('registers a widget with all properties', () => {
      const store = useWidgetValueStore()
      const registered = store.registerWidget(
        seedA,
        state('string', 'test', {
          label: 'Prompt Text',
          disabled: true,
          serialize: false,
          options: { multiline: true },
        }),
      )!

      expect(registered.label).toBe('Prompt Text')
      expect(registered.disabled).toBe(true)
      expect(registered.serialize).toBe(false)
      expect(registered.options).toEqual({ multiline: true })
    })
  })

  describe('widget getters', () => {
    it('getWidget returns widget state', () => {
      const store = useWidgetValueStore()
      store.registerWidget(seedA, state('number', 100))

      const registered = store.getWidget(seedA)
      expect(registered).toBeDefined()
      expect(registered?.name).toBe('seed')
      expect(registered?.value).toBe(100)
    })

    it('getNodeWidgets returns widgets in registration order', () => {
      const store = useWidgetValueStore()
      store.registerWidget(
        widgetId(graphA, toNodeId('node-1'), 'seed'),
        state('number', 1),
      )
      store.registerWidget(
        widgetId(graphA, toNodeId('node-1'), 'steps'),
        state('number', 20),
      )
      store.registerWidget(
        widgetId(graphA, toNodeId('node-2'), 'cfg'),
        state('number', 7),
      )

      const widgets = store.getNodeWidgets(graphA, toNodeId('node-1'))
      expect(widgets.map((w) => w.name)).toEqual(['seed', 'steps'])
    })

    it('getNodeWidgetIds returns the explicit node widget order', () => {
      const store = useWidgetValueStore()
      const seed = widgetId(graphA, toNodeId('node-1'), 'seed')
      const steps = widgetId(graphA, toNodeId('node-1'), 'steps')
      const cfg = widgetId(graphA, toNodeId('node-1'), 'cfg')
      store.registerWidget(seed, state('number', 1))
      store.registerWidget(steps, state('number', 20))
      store.registerWidget(cfg, state('number', 7))

      store.setNodeWidgetOrder(graphA, toNodeId('node-1'), [cfg, seed])

      expect(store.getNodeWidgetIds(graphA, toNodeId('node-1'))).toEqual([
        cfg,
        seed,
        steps,
      ])
      expect(
        store.getNodeWidgets(graphA, toNodeId('node-1')).map((w) => w.name),
      ).toEqual(['cfg', 'seed', 'steps'])
    })

    it('ignores widget IDs from other nodes when setting order', () => {
      const store = useWidgetValueStore()
      const seed = widgetId(graphA, toNodeId('node-1'), 'seed')
      const other = widgetId(graphA, toNodeId('node-2'), 'cfg')
      store.registerWidget(seed, state('number', 1))
      store.registerWidget(other, state('number', 7))

      store.setNodeWidgetOrder(graphA, toNodeId('node-1'), [other, seed])

      expect(store.getNodeWidgetIds(graphA, toNodeId('node-1'))).toEqual([seed])
    })

    it('replaces order using retained widget state', () => {
      const store = useWidgetValueStore()
      const seed = widgetId(graphA, toNodeId('node-1'), 'seed')
      const steps = widgetId(graphA, toNodeId('node-1'), 'steps')
      store.registerWidget(seed, state('number', 1))
      store.registerWidget(steps, state('number', 20))
      store.removeNodeWidgetOrder(seed)

      store.replaceNodeWidgetOrder(graphA, toNodeId('node-1'), [seed])

      expect(store.getNodeWidgetIds(graphA, toNodeId('node-1'))).toEqual([seed])
      expect(store.getWidget(steps)?.value).toBe(20)
    })
  })

  describe('widget rename', () => {
    it('moves state, render state, and visibility together', () => {
      const store = useWidgetValueStore()
      const renamed = widgetId(graphA, toNodeId('node-1'), 'renamed')
      const registered = store.registerWidget(
        seedA,
        state('number', 1),
        { tooltip: 'seed' },
        visibility(
          { canvas: 'shown', vueNode: 'shown', panel: 'never' },
          { byExtension: true, byConnection: false, byUser: false },
        ),
      )
      const render = store.getWidgetRenderState(seedA)
      const component = store.getWidgetVisibility(seedA)

      expect(store.renameWidget(seedA, renamed)).toBe(registered)
      expect(store.getWidget(seedA)).toBeUndefined()
      expect(store.getWidgetRenderState(seedA)).toBeUndefined()
      expect(store.getWidgetVisibility(seedA)).toBeUndefined()
      expect(store.getWidget(renamed)).toBe(registered)
      expect(store.getWidgetRenderState(renamed)).toBe(render)
      expect(store.getWidgetVisibility(renamed)).toBe(component)
    })

    it('announces subsequent changes under the new name', () => {
      const store = useWidgetValueStore()
      const renamed = widgetId(graphA, toNodeId('node-1'), 'renamed')
      const intents: GraphIntentEvent[] = []
      store.registerWidget(seedA, state('number', 1))
      const unsubscribe = onGraphIntent((event) => intents.push(event))

      const widget = store.renameWidget(seedA, renamed)!
      widget.value = 2
      unsubscribe()

      expect(intents).toEqual([
        {
          type: 'set_widget',
          source: 'local',
          graphId: graphA,
          nodeId: toNodeId('node-1'),
          name: 'renamed',
          value: 2,
          previous: 1,
        },
      ])
    })

    it('rejects an occupied destination without changing either widget', () => {
      const store = useWidgetValueStore()
      const nodeId = toNodeId('node-1')
      const steps = widgetId(graphA, nodeId, 'steps')
      const seedState = store.registerWidget(seedA, state('number', 1), {
        tooltip: 'seed',
      })
      const stepsState = store.registerWidget(steps, state('number', 20), {
        tooltip: 'steps',
      })
      const seedRenderState = store.getWidgetRenderState(seedA)
      const stepsRenderState = store.getWidgetRenderState(steps)

      expect(store.renameWidget(seedA, steps)).toBeUndefined()
      expect(store.getWidget(seedA)).toBe(seedState)
      expect(store.getWidget(steps)).toBe(stepsState)
      expect(store.getWidgetRenderState(seedA)).toBe(seedRenderState)
      expect(store.getWidgetRenderState(steps)).toBe(stepsRenderState)
      expect(store.getNodeWidgetIds(graphA, nodeId)).toEqual([seedA, steps])
    })

    it.for([
      {
        name: 'an invalid destination',
        oldId: seedA,
        newId: widgetId('', toNodeId('node-1'), 'renamed'),
      },
      {
        name: 'a destination in another graph',
        oldId: seedA,
        newId: widgetId(graphB, toNodeId('node-1'), 'renamed'),
      },
      {
        name: 'a destination on another node',
        oldId: seedA,
        newId: widgetId(graphA, toNodeId('node-2'), 'renamed'),
      },
      {
        name: 'a missing source',
        oldId: widgetId(graphA, toNodeId('node-1'), 'missing'),
        newId: widgetId(graphA, toNodeId('node-1'), 'renamed'),
      },
    ])('leaves sibling state unchanged for $name', ({ oldId, newId }) => {
      const store = useWidgetValueStore()
      const nodeId = toNodeId('node-1')
      const seedState = store.registerWidget(seedA, state('number', 1), {
        tooltip: 'seed',
      })
      const seedRenderState = store.getWidgetRenderState(seedA)

      expect(store.renameWidget(oldId, newId)).toBeUndefined()
      expect(store.getWidget(seedA)).toBe(seedState)
      expect(store.getWidgetRenderState(seedA)).toBe(seedRenderState)
      expect(store.getNodeWidgetIds(graphA, nodeId)).toEqual([seedA])
    })
  })

  describe('converted restored values', () => {
    const node = toNodeId('node-1')
    const width = { name: 'width', type: 'number', options: {} }
    const enabled = { name: 'enabled', type: 'toggle', options: {} }

    function restore(positional: WidgetValue[]) {
      const store = useWidgetValueStore()
      store.setNodeWidgetRestoration(graphA, node, {
        positional,
        restoreNamed: false,
      })
      return store
    }

    it('warns once per load, naming each node, input and stored value', async () => {
      const store = restore(['1536', 'false'])

      expect(store.getRestoredWidgetValue(graphA, node, width, 0)).toEqual({
        value: 1536,
      })
      store.getRestoredWidgetValue(graphA, node, width, 0)
      store.getRestoredWidgetValue(graphA, node, enabled, 1)
      await Promise.resolve()

      expect(console.warn).toHaveBeenCalledTimes(1)
      expect(vi.mocked(console.warn).mock.calls[0][1]).toEqual([
        { nodeId: node, input: 'width', stored: '1536' },
        { nodeId: node, input: 'enabled', stored: 'false' },
      ])
    })

    it('warns once per load for named restoration too', async () => {
      const store = useWidgetValueStore()
      store.setNodeWidgetRestoration(graphA, node, {
        positional: [],
        restoreNamed: true,
        named: { width: '1536', enabled: 'false' },
      })

      expect(store.getRestoredWidgetValue(graphA, node, width, 0)).toEqual({
        value: 1536,
      })
      expect(store.getRestoredWidgetValue(graphA, node, enabled, 1)).toEqual({
        value: false,
      })
      await Promise.resolve()

      expect(console.warn).toHaveBeenCalledTimes(1)
      expect(vi.mocked(console.warn).mock.calls[0][1]).toEqual([
        { nodeId: node, input: 'width', stored: '1536' },
        { nodeId: node, input: 'enabled', stored: 'false' },
      ])
    })

    it('warns again on a later load', async () => {
      const store = restore(['1536'])

      store.getRestoredWidgetValue(graphA, node, width, 0)
      await Promise.resolve()
      store.getRestoredWidgetValue(graphA, node, width, 0)
      await Promise.resolve()

      expect(console.warn).toHaveBeenCalledTimes(2)
    })

    it('warns when restoreValue converts a value', async () => {
      const store = useWidgetValueStore()
      store.registerWidget(seedA, state('number', 0))

      store.restoreValue(seedA, '42')
      await Promise.resolve()

      expect(vi.mocked(console.warn).mock.calls[0][1]).toEqual([
        { nodeId: node, input: 'seed', stored: '42' },
      ])
    })

    it('stays silent when the saved value already has the right type', async () => {
      const store = restore([1536])

      store.getRestoredWidgetValue(graphA, node, width, 0)
      await Promise.resolve()

      expect(console.warn).not.toHaveBeenCalled()
    })
  })

  describe('value mutation', () => {
    it('announces each effective write once, direct or through setValue', () => {
      const store = useWidgetValueStore()
      const widget = store.registerWidget(seedA, state('number', 100))!
      const values: unknown[][] = []
      const unsubscribe = onGraphIntent((event) => {
        if (event.type === 'set_widget')
          values.push([event.previous, event.value])
      })

      widget.value = 200
      store.setValue(seedA, 300)
      store.setValue(seedA, 300)
      unsubscribe()
      widget.value = 400

      expect(values).toEqual([
        [100, 200],
        [200, 300],
      ])
    })

    it('announces a nested write from a listener after the outer one', () => {
      const store = useWidgetValueStore()
      const widget = store.registerWidget(seedA, state('number', 100))!
      const values: unknown[] = []
      const unsubscribe = onGraphIntent((event) => {
        if (event.type !== 'set_widget') return
        values.push(event.value)
        if (event.value === 200) widget.value = 201
      })

      store.setValue(seedA, 200)
      unsubscribe()

      expect(values).toEqual([200, 201])
    })

    it('stops announcing replaced and deleted widget state', () => {
      const store = useWidgetValueStore()
      const replaced = store.registerWidget(seedA, state('number', 1))!
      const current = store.registerWidget(seedA, state('string', 'two'))!
      const values: unknown[][] = []
      const unsubscribe = onGraphIntent((event) => {
        if (event.type === 'set_widget')
          values.push([event.previous, event.value])
      })

      replaced.value = 3
      current.value = 'three'
      store.deleteWidget(seedA)
      current.value = 'four'
      unsubscribe()

      expect(values).toEqual([['two', 'three']])
    })

    it('setValue updates registered widgets and reports missing widgets', () => {
      const store = useWidgetValueStore()
      store.registerWidget(seedA, state('number', 100))

      expect(store.setValue(seedA, 200)).toBe(true)
      expect(store.getWidget(seedA)?.value).toBe(200)
      expect(
        store.setValue(widgetId(graphA, toNodeId('missing'), 'seed'), 1),
      ).toBe(false)
    })

    it('updateOptions preserves existing options and reports missing widgets', () => {
      const store = useWidgetValueStore()
      store.registerWidget(
        seedA,
        state('number', 100, { options: { min: 0, max: 10 } }),
      )

      expect(store.updateOptions(seedA, { advanced: true })).toBe(true)
      expect(store.getWidget(seedA)?.options).toEqual({
        min: 0,
        max: 10,
        advanced: true,
      })
      expect(
        store.updateOptions(widgetId(graphA, toNodeId('missing'), 'seed'), {}),
      ).toBe(false)
    })

    it('setOptions replaces options and resets omitted visibility tiers', () => {
      const store = useWidgetValueStore()
      store.registerWidget(
        seedA,
        state('number', 100, {
          options: { min: 0, hideInPanel: true, advanced: true },
        }),
      )

      expect(store.setOptions(seedA, { max: 10 })).toBe(true)
      expect(store.getWidget(seedA)?.options).toEqual({ max: 10 })
      expect(store.getWidgetVisibility(seedA)?.surfaces).toEqual({
        canvas: 'shown',
        vueNode: 'shown',
        panel: 'shown',
      })
      expect(
        store.setOptions(widgetId(graphA, toNodeId('missing'), 'seed'), {}),
      ).toBe(false)
    })

    it('maps legacy option updates to the visibility component', () => {
      const store = useWidgetValueStore()
      store.registerWidget(seedA, state('number', 100))

      expect(
        store.updateOptions(seedA, {
          hidden: true,
          hideInPanel: true,
          advanced: true,
        }),
      ).toBe(true)
      expect(store.getWidgetVisibility(seedA)).toEqual({
        surfaces: { canvas: 'shown', vueNode: 'advanced', panel: 'never' },
        suppression: { byExtension: true, byConnection: false, byUser: false },
      })
    })

    it('deleteWidget removes registered widgets from node order', () => {
      const store = useWidgetValueStore()
      const steps = widgetId(graphA, toNodeId('node-1'), 'steps')
      store.registerWidget(seedA, state('number', 100))
      store.registerWidget(steps, state('number', 20))

      expect(store.deleteWidget(seedA)).toBe(true)
      expect(store.getWidget(seedA)).toBeUndefined()
      expect(store.getWidgetRenderState(seedA)).toBeUndefined()
      expect(store.getWidgetVisibility(seedA)).toBeUndefined()
      expect(store.getNodeWidgetIds(graphA, toNodeId('node-1'))).toEqual([
        steps,
      ])
      expect(store.deleteWidget(seedA)).toBe(false)
    })

    it('removeNodeWidgetOrder drops the id from order but keeps its value', () => {
      const store = useWidgetValueStore()
      const steps = widgetId(graphA, toNodeId('node-1'), 'steps')
      store.registerWidget(seedA, state('number', 100))
      store.registerWidget(steps, state('number', 20))

      store.removeNodeWidgetOrder(seedA)

      expect(store.getNodeWidgetIds(graphA, toNodeId('node-1'))).toEqual([
        steps,
      ])
      expect(store.getWidget(seedA)?.value).toBe(100)
    })
  })

  describe('direct property mutation', () => {
    it('disabled can be set directly via getWidget', () => {
      const store = useWidgetValueStore()
      const registered = store.registerWidget(seedA, state('number', 100))!

      registered.disabled = true
      expect(store.getWidget(seedA)?.disabled).toBe(true)
    })

    it('label can be set directly via getWidget', () => {
      const store = useWidgetValueStore()
      const registered = store.registerWidget(seedA, state('number', 100))!

      registered.label = 'Random Seed'
      expect(store.getWidget(seedA)?.label).toBe('Random Seed')

      registered.label = undefined
      expect(store.getWidget(seedA)?.label).toBeUndefined()
    })
  })

  describe('graph isolation', () => {
    it('isolates widget states by graph', () => {
      const store = useWidgetValueStore()
      store.registerWidget(seedA, state('number', 1))
      store.registerWidget(seedB, state('number', 2))

      expect(store.getWidget(seedA)?.value).toBe(1)
      expect(store.getWidget(seedB)?.value).toBe(2)
    })

    it('clearGraph only removes one graph namespace', () => {
      const store = useWidgetValueStore()
      store.registerWidget(seedA, state('number', 1))
      store.registerWidget(seedB, state('number', 2))

      store.clearGraph(graphA)

      expect(store.getWidget(seedA)).toBeUndefined()
      expect(store.getWidgetRenderState(seedA)).toBeUndefined()
      expect(store.getWidgetVisibility(seedA)).toBeUndefined()
      expect(store.getWidget(seedB)?.value).toBe(2)
    })

    it('clearNode removes only the target node values, render state, and order', () => {
      const store = useWidgetValueStore()
      const sibling = widgetId(graphA, toNodeId('node-2'), 'seed')
      store.registerWidget(seedA, state('number', 1), {
        tooltip: 'seed',
      })
      store.registerWidget(sibling, state('number', 2))

      store.clearNode(graphA, toNodeId('node-1'))

      expect(store.getWidget(seedA)).toBeUndefined()
      expect(store.getWidgetRenderState(seedA)).toBeUndefined()
      expect(store.getWidgetVisibility(seedA)).toBeUndefined()
      expect(store.getNodeWidgetIds(graphA, toNodeId('node-1'))).toEqual([])
      expect(store.getWidget(sibling)?.value).toBe(2)
    })
  })

  describe('node cleanup', () => {
    it('clearNode removes widgets that left the node order or were renamed', () => {
      const store = useWidgetValueStore()
      const nodeId = toNodeId('node-1')
      const kept = widgetId(graphA, nodeId, 'kept')
      const dropped = widgetId(graphA, nodeId, 'dropped')
      const renamed = widgetId(graphA, nodeId, 'renamed')
      store.registerWidget(kept, state('number', 1))
      store.registerWidget(dropped, state('number', 2))
      store.registerWidget(seedA, state('number', 3))
      store.renameWidget(seedA, renamed)
      store.replaceNodeWidgetOrder(graphA, nodeId, [kept, renamed])

      store.clearNode(graphA, nodeId)

      expect(store.getWidget(kept)).toBeUndefined()
      expect(store.getWidget(dropped)).toBeUndefined()
      expect(store.getWidget(renamed)).toBeUndefined()
      expect(store.getWidget(seedA)).toBeUndefined()
    })

    it('clearNode does not scan the widgets of other nodes', () => {
      const store = useWidgetValueStore()
      for (let i = 0; i < 50; i++) {
        store.registerWidget(
          widgetId(graphA, toNodeId(`other-${i}`), 'seed'),
          state('number', i)
        )
      }
      store.registerWidget(seedA, state('number', 1))
      const iterated: number[] = []
      const record = function (this: Map<unknown, unknown>) {
        iterated.push(this.size)
      }
      const entries = Map.prototype.entries
      const iterator = Map.prototype[Symbol.iterator]
      const forEach = Map.prototype.forEach
      const spies = [
        vi.spyOn(Map.prototype, 'entries').mockImplementation(function (
          this: Map<unknown, unknown>
        ) {
          record.call(this)
          return entries.call(this)
        }),
        vi.spyOn(Map.prototype, Symbol.iterator).mockImplementation(function (
          this: Map<unknown, unknown>
        ) {
          record.call(this)
          return iterator.call(this)
        }),
        vi.spyOn(Map.prototype, 'forEach').mockImplementation(function (
          this: Map<unknown, unknown>,
          ...args: Parameters<Map<unknown, unknown>['forEach']>
        ) {
          record.call(this)
          return forEach.apply(this, args)
        })
      ]
      try {
        store.clearNode(graphA, toNodeId('node-1'))
      } finally {
        for (const spy of spies) spy.mockRestore()
      }

      expect(store.getWidget(seedA)).toBeUndefined()
      expect(Math.max(0, ...iterated)).toBeLessThan(50)
    })
  })

  describe('un-keyable widget ids', () => {
    // A custom node can register a widget with an empty/malformed name (spacer,
    // header, preview, button). Such an id cannot be keyed; the store must
    // decline it rather than throw and blank every widget on the node.
    const malformedIds = [
      widgetId(graphA, toNodeId('node-1'), ''), // empty name
      'no-colons' as WidgetId,
      `${graphA}:node-1` as WidgetId, // missing name segment
      `${graphA}:node-1:seed:extra` as WidgetId, // extra segment
      `:node-1:seed` as WidgetId, // empty graphId
      `${graphA}::seed` as WidgetId, // empty nodeId
    ]

    it('registerWidget declines every un-keyable id instead of throwing', () => {
      const store = useWidgetValueStore()
      for (const id of malformedIds) {
        expect(() =>
          store.registerWidget(id, state('button', null)),
        ).not.toThrow()
        expect(store.registerWidget(id, state('button', null))).toBeUndefined()
      }
    })

    it('read, update, and delete operations tolerate un-keyable ids', () => {
      const store = useWidgetValueStore()
      for (const id of malformedIds) {
        expect(store.getWidget(id)).toBeUndefined()
        expect(store.getWidgetRenderState(id)).toBeUndefined()
        expect(store.setValue(id, 1)).toBe(false)
        expect(store.deleteWidget(id)).toBe(false)
      }
    })

    it('declined operations never disturb a valid sibling on the same node', () => {
      const store = useWidgetValueStore()
      store.registerWidget(seedA, state('number', 7))

      for (const id of malformedIds) {
        store.registerWidget(id, state('button', null))
        store.setValue(id, 999)
        store.deleteWidget(id)
      }

      expect(store.getWidget(seedA)?.value).toBe(7)
      expect(store.setValue(seedA, 8)).toBe(true)
      expect(store.getWidget(seedA)?.value).toBe(8)
    })
  })
})

describe('stripGraphPrefix', () => {
  const uuidA = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890'
  const uuidB = '11111111-2222-3333-4444-555555555555'

  it('returns a bare id unchanged', () => {
    expect(stripGraphPrefix('42')).toBe('42')
  })

  it('strips a single subgraph-uuid scope prefix', () => {
    expect(stripGraphPrefix(`${uuidA}:42`)).toBe('42')
  })

  it('strips chained scope prefixes for nested subgraphs', () => {
    expect(stripGraphPrefix(`${uuidA}:${uuidB}:42`)).toBe('42')
  })

  // PM-1580: `insert_workflow`'s remapped node ids (comfy-multi-player
  // `remap.ts`'s `derivedId`, e.g. `insert:<opId>:root:node:<originalId>`)
  // carry colons that have nothing to do with subgraph scoping. Widget
  // registration (`attachNodeToStores`/`setNodeId`) always keys on the full
  // id, never a stripped one, so collapsing it here made every widget
  // lookup for such a node come back empty — nodes materialized with the
  // right position/type/links but rendered with no widgets at all.
  it('leaves a non-scoped id carrying colons for an unrelated reason intact', () => {
    const derived = 'insert:insert-workflow-op-id-padded-to-32c:root:node:9'
    expect(stripGraphPrefix(derived)).toBe(derived)
  })

  it('does not collapse two different non-scoped ids that share a trailing segment', () => {
    const a = 'insert:first-op-padded-to-32-characters0:root:node:9'
    const b = 'insert:second-op-padded-to-32-characters:root:node:9'
    expect(stripGraphPrefix(a)).not.toBe(stripGraphPrefix(b))
  })

  it('returns null for an empty id', () => {
    expect(stripGraphPrefix('')).toBeNull()
  })
})
