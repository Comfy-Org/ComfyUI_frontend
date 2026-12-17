import { reportError } from '@comfyorg/telemetry/reportError'
import { assert, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

import {
  liveNode,
  setupRealGraph,
  state
} from '@/platform/extApi/__tests__/realGraph'
import type { DispatchResult, NodeId } from '@/platform/extApi/types'
import {
  batch,
  linkEdits,
  nodeEdits,
  provideDocumentReaders,
  slotEdits,
  widgetEdits
} from '@/platform/nodeApi/shared/edits'
import {
  nodeReads,
  slotReads,
  widgetReads
} from '@/platform/nodeApi/shared/reads'
import { runningAs } from '@/platform/nodeApi/shared/runningAs'
import { ChangeTracker } from '@/scripts/changeTracker'

vi.mock(import('@vueuse/router'), () => ({ useRouteHash: () => ref('') }))
vi.mock(import('@/scripts/app'))
vi.mock(import('@/scripts/api'))

async function setup() {
  const real = await setupRealGraph()
  provideDocumentReaders((uid) => real.runtime.getDocumentReader(uid))
  return real
}

function slotOf(nodeId: NodeId, side: 'input' | 'output', name: string) {
  const id = slotReads.find(nodeId, side, name)
  assert(id)
  return id
}

function widgetOf(nodeId: NodeId) {
  const id = widgetReads.find(nodeId, 'steps')
  assert(id)
  return id
}

function loose(fn: unknown) {
  assert(typeof fn === 'function')
  return (...args: unknown[]): unknown => Reflect.apply(fn, undefined, args)
}

function unlessString(bad: unknown): unknown {
  return typeof bad === 'string' ? 1 : bad
}

function filled(bad: unknown): unknown {
  return typeof bad === 'object' && bad !== null ? { other: 1 } : bad
}

function reportsOf(errorType: string) {
  return vi
    .mocked(reportError)
    .mock.calls.filter(([, options]) => options.errorType === errorType)
}

type Ids = { readonly sourceId: NodeId; readonly targetId: NodeId }

describe('the id functions on a real graph and tracker', () => {
  it.for<{ name: string; edit: (ids: Ids) => DispatchResult<unknown> }>([
    {
      name: 'nodes.setTitle',
      edit: (ids) => nodeEdits.setTitle(ids.sourceId, 'Renamed')
    },
    {
      name: 'nodes.setMode',
      edit: (ids) => nodeEdits.setMode(ids.sourceId, 'bypass')
    },
    {
      name: 'nodes.setCollapsed',
      edit: (ids) => nodeEdits.setCollapsed(ids.sourceId, true)
    },
    {
      name: 'nodes.setColor',
      edit: (ids) => nodeEdits.setColor(ids.sourceId, '#123456')
    },
    {
      name: 'nodes.setBgColor',
      edit: (ids) => nodeEdits.setBgColor(ids.sourceId, '#654321')
    },
    {
      name: 'nodes.setPosition',
      edit: (ids) => nodeEdits.setPosition(ids.sourceId, { x: 300, y: 40 })
    },
    {
      name: 'nodes.setSize',
      edit: (ids) =>
        nodeEdits.setSize(ids.sourceId, { width: 400, height: 300 })
    },
    {
      name: 'nodes.fitHeight',
      edit: (ids) => nodeEdits.fitHeight(ids.sourceId)
    },
    {
      name: 'nodes.setProperty',
      edit: (ids) => nodeEdits.setProperty(ids.sourceId, 'mood', 'bold')
    },
    {
      name: 'nodes.deleteLegacyProperty',
      edit: (ids) => nodeEdits.deleteLegacyProperty(ids.sourceId, 'mood')
    },
    { name: 'nodes.remove', edit: (ids) => nodeEdits.remove(ids.sourceId) },
    {
      name: 'nodes.add',
      edit: () => nodeEdits.add('ModelNode', { title: 'New' })
    },
    {
      name: 'widgets.setValue',
      edit: (ids) => widgetEdits.setValue(widgetOf(ids.sourceId), 7)
    },
    {
      name: 'widgets.remove',
      edit: (ids) => widgetEdits.remove(widgetOf(ids.sourceId))
    },
    {
      name: 'slots.add',
      edit: (ids) =>
        slotEdits.add(ids.sourceId, 'input', { name: 'extra', type: 'MODEL' })
    },
    {
      name: 'slots.remove',
      edit: (ids) => slotEdits.remove(slotOf(ids.sourceId, 'input', 'model'))
    },
    {
      name: 'slots.patch',
      edit: (ids) =>
        slotEdits.patch(slotOf(ids.sourceId, 'input', 'model'), {
          name: 'base'
        })
    },
    {
      name: 'links.connect',
      edit: (ids) =>
        linkEdits.connect(
          slotOf(ids.sourceId, 'output', 'MODEL'),
          slotOf(ids.targetId, 'input', 'model')
        )
    }
  ])('applies $name as one undo step that undo reverts', async ({ edit }) => {
    const { tracker, sourceId, targetId } = await setup()
    const before = state()

    const result = edit({ sourceId, targetId })

    expect(result.ok).toBe(true)
    expect(tracker.undoQueue).toHaveLength(1)
    await tracker.undo()
    expect(ChangeTracker.graphEqual(state(), before)).toBe(true)
  })

  it('gives the new node and slot ids as value, and reads see each write', async () => {
    const { sourceId } = await setup()

    const added = nodeEdits.add('ModelNode', { title: 'New' })
    const slot = slotEdits.add(sourceId, 'output', {
      name: 'extra',
      type: 'MODEL'
    })

    assert(added.ok && added.value && slot.ok)
    expect(added.createdNodes).toEqual({})
    expect(nodeReads.get(added.value)?.title).toBe('New')
    expect(slot.value).toBe(slotReads.find(sourceId, 'output', 'extra'))
  })

  it('gives the new slot id when V1 code adds another slot as it is added', async () => {
    const { sourceId } = await setup()
    liveNode(sourceId).onInputAdded = function () {
      if (!this.inputs.some(({ name }) => name === 'auto')) {
        this.addInput('auto', 'INT')
      }
    }

    const added = slotEdits.add(sourceId, 'input', {
      name: 'extra',
      type: 'MODEL'
    })

    assert(added.ok)
    expect(added.value).toBe(slotReads.find(sourceId, 'input', 'extra'))
  })

  it('breaks a link with links.disconnect as one undo step', async () => {
    const { tracker, sourceId, targetId } = await setup()
    const input = slotOf(targetId, 'input', 'model')
    linkEdits.connect(slotOf(sourceId, 'output', 'MODEL'), input)

    expect(linkEdits.disconnect(input).ok).toBe(true)
    expect(nodeReads.get(targetId)?.inputs[0].isConnected).toBe(false)
    expect(tracker.undoQueue).toHaveLength(2)
  })

  it('writes a widget label and option without a saved change', async () => {
    const { tracker, sourceId } = await setup()
    const widget = widgetOf(sourceId)

    expect(widgetEdits.setLabel(widget, 'Steps').ok).toBe(true)
    expect(widgetEdits.setOption(widget, 'max', 40).ok).toBe(true)

    const live = liveNode(sourceId).widgets?.find(
      ({ name }) => name === 'steps'
    )
    expect([live?.label, live?.options.max]).toEqual(['Steps', 40])
    expect(tracker.undoQueue).toHaveLength(0)
  })

  it('makes no undo step for a write equal to the state', async () => {
    const { tracker, sourceId } = await setup()

    expect(nodeEdits.setTitle(sourceId, 'Model Node').ok).toBe(true)
    expect(tracker.undoQueue).toHaveLength(0)
  })

  it('refuses a type LiteGraph does not know with unknown_node_type', async () => {
    const { tracker } = await setup()

    expect(nodeEdits.add('NoSuchType')).toMatchObject({
      ok: false,
      reason: 'unknown_node_type',
      stage: 'check'
    })
    expect(tracker.undoQueue).toHaveLength(0)
  })

  it.for([undefined, 'not-an-id', 42, {}])(
    'returns a refusal and throws nothing for %o in each parameter',
    async (bad) => {
      const { tracker, sourceId } = await setup()
      const widget = widgetOf(sourceId)
      const slot = slotOf(sourceId, 'input', 'model')
      const calls: [unknown, unknown[]][] = [
        [nodeEdits.add, [bad]],
        [nodeEdits.add, ['ModelNode', bad === undefined ? 1 : filled(bad)]],
        [nodeEdits.remove, [bad]],
        [nodeEdits.setTitle, [bad, 'x']],
        [nodeEdits.setTitle, [sourceId, unlessString(bad)]],
        [nodeEdits.setMode, [sourceId, bad]],
        [nodeEdits.setCollapsed, [sourceId, bad]],
        [nodeEdits.setColor, [sourceId, unlessString(bad ?? 1)]],
        [nodeEdits.setPosition, [sourceId, bad]],
        [nodeEdits.setSize, [sourceId, bad]],
        [nodeEdits.fitHeight, [bad]],
        [nodeEdits.setProperty, [sourceId, unlessString(bad), 1]],
        [
          nodeEdits.setProperty,
          [sourceId, 'mood', bad === undefined ? () => 1 : { bad: () => 1 }]
        ],
        [nodeEdits.deleteLegacyProperty, [sourceId, unlessString(bad)]],
        [widgetEdits.setValue, [bad, 1]],
        [widgetEdits.setLabel, [widget, unlessString(bad ?? 1)]],
        [widgetEdits.setOption, [widget, unlessString(bad), 1]],
        [widgetEdits.remove, [bad]],
        [slotEdits.add, [sourceId, bad, { name: 'x', type: 'MODEL' }]],
        [slotEdits.add, [sourceId, 'input', bad]],
        [slotEdits.remove, [bad]],
        [slotEdits.patch, [slot, filled(unlessString(bad))]],
        [linkEdits.connect, [bad, slot]],
        [linkEdits.connect, [slotOf(sourceId, 'output', 'MODEL'), bad]],
        [linkEdits.disconnect, [bad]]
      ]
      const before = state()

      for (const [fn, args] of calls) {
        expect(() => loose(fn)(...args)).not.toThrow()
        expect(loose(fn)(...args)).toMatchObject({ ok: false, stage: 'check' })
      }
      expect(state()).toEqual(before)
      expect(tracker.undoQueue).toHaveLength(0)
    }
  )

  it('reports a bad argument once per pack and member', async () => {
    const { sourceId } = await setup()
    const before = reportsOf('node_api_invalid_edit').length

    runningAs({ kind: 'user', packId: 'argument-pack' }, () => {
      loose(nodeEdits.setTitle)(sourceId, 1)
      loose(nodeEdits.setTitle)(sourceId, 2)
    })

    expect(reportsOf('node_api_invalid_edit').length - before).toBe(1)
  })
})

describe('comfy.batch', () => {
  it('makes three functions one step, and a read inside sees an earlier write', async () => {
    const { tracker, sourceId, targetId } = await setup()
    let seen: string | undefined

    const value = batch(() => {
      nodeEdits.setTitle(sourceId, 'One')
      seen = nodeReads.get(sourceId)?.title
      nodeEdits.setTitle(targetId, 'Two')
      nodeEdits.setPosition(sourceId, { x: 5, y: 5 })
      return 'done'
    })

    expect([value, seen]).toEqual(['done', 'One'])
    expect(tracker.undoQueue).toHaveLength(1)
  })

  it('nests into the outer step', async () => {
    const { tracker, sourceId, targetId } = await setup()

    batch(() => {
      nodeEdits.setTitle(sourceId, 'Outer')
      batch(() => nodeEdits.setTitle(targetId, 'Inner'))
    })

    expect(tracker.undoQueue).toHaveLength(1)
  })

  it('passes a pack throw through after the step closes, keeping earlier writes', async () => {
    const { tracker, sourceId } = await setup()

    expect(() =>
      batch(() => {
        nodeEdits.setTitle(sourceId, 'Kept')
        throw new Error('pack failed')
      })
    ).toThrow('pack failed')
    expect(liveNode(sourceId).title).toBe('Kept')
    expect(tracker.undoQueue).toHaveLength(1)
  })

  it.for([
    { name: 'an async function', fn: async () => 'ran' },
    { name: 'a value that is not a function', fn: 'ran' }
  ])('refuses $name with undefined, running nothing', async ({ fn }) => {
    await setup()

    expect(loose(batch)(fn)).toBeUndefined()
  })
})

describe('values a pack keeps', () => {
  it('stores a copy, so a later change to the pack object changes neither the graph nor the step', async () => {
    const { tracker, sourceId } = await setup()
    const property = { level: 1 }
    const option = { nested: 1 }
    nodeEdits.setProperty(sourceId, 'obj', property)
    widgetEdits.setOption(widgetOf(sourceId), 'cfg', option)

    property.level = 2
    option.nested = 2

    const node = liveNode(sourceId)
    expect(node.properties.obj).toEqual({ level: 1 })
    expect(
      node.widgets?.find(({ name }) => name === 'steps')?.options
    ).toMatchObject({
      cfg: { nested: 1 }
    })
    expect(tracker.activeState.nodes).toEqual(state().nodes)
  })
})

describe('option keys', () => {
  it('refuses an option named __proto__ and leaves the options as they were', async () => {
    const { sourceId } = await setup()
    const widget = liveNode(sourceId).widgets?.find(
      ({ name }) => name === 'steps'
    )
    assert(widget)

    const result = widgetEdits.setOption(widgetOf(sourceId), '__proto__', {
      polluted: true
    })

    expect(result).toMatchObject({ ok: false, reason: 'invalid_edit' })
    expect(Object.getPrototypeOf(widget.options)).toBe(Object.prototype)
  })
})

describe('refusal reports', () => {
  it('reports a refused edit once for each pack that makes it, under that pack', async () => {
    const { runtime, sourceId } = await setup()
    const packs = ['pack-a', 'pack-b']
    for (const packId of packs) runtime.packContext(packId)
    const before = reportsOf('ext_api_pack_failure').length

    const results = [...packs, ...packs].map((packId) =>
      runningAs({ kind: 'user', packId }, () =>
        nodeEdits.setProperty(sourceId, 'cnr_id', packId)
      )
    )

    expect(results.every((result) => !result.ok)).toBe(true)
    expect(
      reportsOf('ext_api_pack_failure')
        .slice(before)
        .map(([, options]) => options.tags?.pack_id)
    ).toEqual(packs)
  })
})

describe('locks, rows 1 to 6', () => {
  it.for([
    { kind: 'presentation' as const },
    { kind: 'question' as const },
    { kind: 'prompt' as const },
    { kind: 'execution' as const }
  ])(
    'refuses an edit inside a $kind callback, reported once per pack and kind',
    async ({ kind }) => {
      const { tracker, sourceId } = await setup()
      const before = reportsOf('node_api_edit_not_allowed').length
      const mark = { kind, packId: `pack-${kind}` }

      const results = [1, 2].map(() =>
        runningAs(mark, () => nodeEdits.setTitle(sourceId, 'Locked'))
      )

      expect(results).toMatchObject([
        { ok: false, reason: 'edit_not_allowed', stage: 'check' },
        { ok: false, reason: 'edit_not_allowed', stage: 'check' }
      ])
      expect(liveNode(sourceId).title).toBe('Model Node')
      expect(tracker.undoQueue).toHaveLength(0)
      expect(reportsOf('node_api_edit_not_allowed').length - before).toBe(1)
    }
  )

  it('refuses batch, centerOn and select inside a locked callback', async () => {
    const { document, sourceId } = await setup()
    const ran = vi.fn()

    runningAs({ kind: 'presentation', packId: 'view-pack' }, () => {
      expect(batch(ran)).toBeUndefined()
      expect(nodeReads.centerOn(sourceId)).toBe(false)
      expect(document.select([sourceId])).toBe(false)
    })
    expect(ran).not.toHaveBeenCalled()
    batch(ran)
    expect(ran).toHaveBeenCalledOnce()
  })

  it('refuses a command run inside a locked callback before its handler runs', async () => {
    const { runtime, tracker, sourceId } = await setup()
    const ctx = runtime.packContext('cmd-pack')
    const handler = vi.fn(() => {
      nodeEdits.setTitle(sourceId, 'From command')
    })
    ctx.commands.register({
      id: 'cmd-pack.rename',
      label: 'Rename',
      run: handler
    })
    const before = reportsOf('node_api_edit_not_allowed').length

    const ran = await runningAs(
      { kind: 'presentation', packId: 'cmd-pack' },
      () => ctx.commands.run('cmd-pack.rename')
    )

    expect(ran).toBe(false)
    expect(handler).not.toHaveBeenCalled()
    expect(liveNode(sourceId).title).toBe('Model Node')
    expect(tracker.undoQueue).toHaveLength(0)
    expect(reportsOf('node_api_edit_not_allowed').length - before).toBe(1)
    await expect(ctx.commands.run('cmd-pack.rename')).resolves.toBe(true)
    expect(liveNode(sourceId).title).toBe('From command')
  })

  it('keeps the lock when a user action runs inside a locked callback', async () => {
    const { sourceId } = await setup()

    const result = runningAs(
      { kind: 'presentation', packId: 'nest-pack' },
      () =>
        runningAs({ kind: 'user', packId: 'nest-pack' }, () =>
          nodeEdits.setTitle(sourceId, 'Nested')
        )
    )

    expect(result).toMatchObject({ ok: false, reason: 'edit_not_allowed' })
    expect(liveNode(sourceId).title).toBe('Model Node')
  })

  it('refuses an edit a connection rule makes, and still uses its answer', async () => {
    const { runtime, document, sourceId, targetId } = await setup()
    const results: DispatchResult<unknown>[] = []
    runtime.packContext('rule-pack').rules.registerConnectionRule(() => {
      results.push(nodeEdits.setTitle(sourceId, 'In a rule'))
      return false
    })
    const slot = { slot: 'model' }

    const allowed = runtime.registries.evaluateConnectionRules({
      doc: document,
      source: { nodeId: sourceId, type: 'ModelNode', slot, slotType: 'MODEL' },
      target: { nodeId: targetId, type: 'ModelNode', slot, slotType: 'MODEL' }
    })

    expect(allowed).toBe(false)
    expect(results).toMatchObject([{ ok: false, reason: 'edit_not_allowed' }])
  })

  it('applies an edit a locked callback defers with queueMicrotask', async () => {
    const { sourceId } = await setup()

    runningAs({ kind: 'presentation', packId: 'defer-pack' }, () =>
      queueMicrotask(() => nodeEdits.setTitle(sourceId, 'Deferred'))
    )
    await Promise.resolve()

    expect(liveNode(sourceId).title).toBe('Deferred')
  })

  it('makes a menu run with ten edits one undo step', async () => {
    const { runtime, document, tracker, sourceId } = await setup()
    runtime.packContext('menu-pack').menus.addAction({
      target: 'canvas',
      id: 'ten',
      label: 'Ten edits',
      run: () => {
        for (let step = 0; step < 10; step++) {
          nodeEdits.setPosition(sourceId, { x: step, y: step })
        }
      }
    })
    const [action] = runtime.registries.collectMenuActions('canvas', {
      doc: document,
      selectedNodeIds: []
    })

    await action.run?.()

    expect(tracker.undoQueue).toHaveLength(1)
  })

  it('applies a requested edit from an execution callback as one step with one record', async () => {
    const { runtime, tracker, sourceId, targetId } = await setup()
    const uid = runtime.getActiveDocumentReader()?.info.uid
    assert(uid)
    const writer = runtime
      .packContext('exec-pack')
      .present.getEphemeralWriter(uid)
    const before = reportsOf('ext_api_requested_edit').length

    runningAs({ kind: 'execution', packId: 'exec-pack' }, () =>
      writer?.requestEdit(uid, 'reset', (tx) => {
        nodeEdits.setTitle(sourceId, 'By function')
        tx.node(targetId).title('By builder')
      })
    )
    await Promise.resolve()

    expect([liveNode(sourceId).title, liveNode(targetId).title]).toEqual([
      'By function',
      'By builder'
    ])
    expect(tracker.undoQueue).toHaveLength(1)
    expect(reportsOf('ext_api_requested_edit').length - before).toBe(1)
  })
})

describe('edit preflight for JavaScript packs', () => {
  it('refuses writes to a removed widget and preserves undo history', async () => {
    const { sourceId, tracker } = await setup()
    const id = widgetOf(sourceId)
    expect(widgetEdits.remove(id).ok).toBe(true)
    expect(widgetReads.get(id)).toBeUndefined()
    const before = state()
    const steps = tracker.undoQueue.length
    expect(widgetEdits.setValue(id, 63)).toMatchObject({
      ok: false,
      reason: 'entity_not_found',
      stage: 'check'
    })
    expect(state()).toEqual(before)
    expect(tracker.undoQueue).toHaveLength(steps)
  })

  it('preflights removal before a later write to the same widget', async () => {
    const { sourceId, document, tracker } = await setup()
    const before = state()
    const result = document.dispatch([
      { op: 'removeWidget', nodeId: sourceId, name: 'steps' },
      { op: 'setWidgetValues', nodeId: sourceId, values: { steps: 63 } }
    ])
    expect(result).toMatchObject({
      ok: false,
      failedIndex: 1,
      reason: 'entity_not_found',
      stage: 'check'
    })
    expect(state()).toEqual(before)
    expect(tracker.undoQueue).toHaveLength(0)
  })

  it('refuses unreadable input without propagating an exception', async () => {
    const { sourceId, document } = await setup()
    const position = {
      get x(): number {
        throw new Error('missing coordinate')
      },
      y: 3
    }
    const refusal = { ok: false, reason: 'invalid_edit', stage: 'check' }
    expect(nodeEdits.setPosition(sourceId, position)).toMatchObject(refusal)
    expect(loose(document.dispatch)(null)).toMatchObject(refusal)
    expect(
      loose(document.dispatch)([
        { op: 'moveNodes', moves: [{ nodeId: sourceId, position }] }
      ])
    ).toMatchObject(refusal)
  })

  it.for([
    { op: 'typo' },
    { op: 'constructor' },
    { op: 'setNodeFields', title: 123 },
    { op: 'setNodeFields', mode: 'bogus' },
    {
      op: 'patchSlot',
      side: 'upper',
      slot: { index: 0 },
      patch: { name: 'abc' }
    },
    { op: 'setProperty', name: 'foo', value: { bar: Infinity } },
    { op: 'setWidgetValues', values: null }
  ])(
    'rejects malformed $op before writing any part of the list',
    async (bad) => {
      const { sourceId, document, tracker } = await setup()
      const before = state()
      const first = {
        op: 'setNodeFields',
        nodeId: sourceId,
        title: 'should not apply'
      }
      const result = loose(document.dispatch)([
        first,
        { nodeId: sourceId, ...bad }
      ])
      expect(result).toMatchObject({
        ok: false,
        reason: 'invalid_edit',
        failedIndex: 1,
        stage: 'check'
      })
      expect(state()).toEqual(before)
      expect(tracker.undoQueue).toHaveLength(0)
    }
  )
})

it('copies reactive coordinates and properties before publishing each commit', async () => {
  const { sourceId, document } = await setup()
  const listener = vi.fn()
  document.onCommit(listener)
  const point = ref({ x: 404, y: 505 })
  expect(nodeEdits.setPosition(sourceId, point.value).ok).toBe(true)
  expect(listener).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ changedNodeIds: [sourceId] })
  )
  const value = ref({ color: 'red' })
  expect(nodeEdits.setProperty(sourceId, 'light', value.value).ok).toBe(true)
  value.value.color = 'green'
  expect(listener).toHaveBeenCalledTimes(2)
  expect(liveNode(sourceId).properties.light).toEqual({ color: 'red' })
})

it('accepts the bounds returned by a document as either position or size', async () => {
  const { sourceId, document } = await setup()
  const bounds = document.measureNodesBounds([sourceId])
  assert(bounds)
  expect(nodeEdits.setPosition(sourceId, bounds).ok).toBe(true)
  expect(nodeEdits.setSize(sourceId, bounds).ok).toBe(true)
})

it('refuses a throwing prototype getter and an unreadable callback', async () => {
  const { sourceId } = await setup()
  class Unreadable {
    get x(): number {
      throw new Error('read denied')
    }
    y = 3
  }
  const bad = new Proxy(vi.fn(), {
    get() {
      throw new Error('read denied')
    }
  })
  expect(nodeEdits.setPosition(sourceId, new Unreadable())).toMatchObject({
    ok: false,
    reason: 'invalid_edit'
  })
  expect(batch(bad)).toBeUndefined()
})

it('reports unreadable fields once per pack and member', async () => {
  const { sourceId } = await setup()
  const before = reportsOf('node_api_invalid_edit').length
  const point = {
    get x(): number {
      throw new Error('bad x')
    },
    y: 1
  }
  runningAs({ kind: 'user', packId: 'getter-test' }, () => {
    nodeEdits.setPosition(sourceId, point)
    nodeEdits.setPosition(sourceId, point)
  })
  expect(reportsOf('node_api_invalid_edit').length - before).toBe(1)
})

it('rejects invalid dimensions and positions with valid live ids before making changes', async () => {
  const { sourceId: nodeId, document, tracker } = await setup()
  const before = state()
  const first = {
    op: 'setNodeFields' as const,
    nodeId,
    title: 'should not apply'
  }
  const move = {
    op: 'moveNodes' as const,
    moves: [{ nodeId, position: { x: NaN, y: 25 } }]
  }
  const resize = {
    op: 'resizeNodes' as const,
    resizes: [{ nodeId, size: { width: 20, height: -1 } }]
  }
  for (const bad of [move, resize]) {
    expect(document.dispatch([first, bad])).toMatchObject({
      ok: false,
      stage: 'check',
      reason: 'invalid_edit',
      failedIndex: 1
    })
    expect(state()).toEqual(before)
    expect(tracker.undoQueue).toHaveLength(0)
  }
})

it('records the normalized widget value the host actually applied', async () => {
  const { sourceId, document, runtime } = await setup()
  runtime.packContext('normalize').rules.registerWidgetNormalizer(() => 99)
  const listener = vi.fn()
  document.onCommit(listener)
  expect(widgetEdits.setValue(widgetOf(sourceId), 44).ok).toBe(true)
  expect(liveNode(sourceId).widgets?.[0]?.value).toBe(99)
  expect(listener).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      ops: [
        expect.objectContaining({
          op: 'setWidgetValues',
          values: { steps: 99 }
        })
      ]
    })
  )
})
