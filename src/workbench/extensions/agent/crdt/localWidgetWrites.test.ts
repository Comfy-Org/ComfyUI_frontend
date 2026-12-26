import { describe, expect, it } from 'vitest'

import type { GraphOperation } from './graphOperations'
import { LocalWidgetWrites } from './localWidgetWrites'

function setWidget(value: unknown, widget = 'text'): GraphOperation {
  return { op: 'set_widget', node_id: 7, widget, value }
}

function setInteriorWidget(
  value: unknown,
  path: [string, ...string[]] = ['3', '7'],
): GraphOperation {
  return {
    op: 'set_widget',
    node_id: Number(path.at(-1)),
    widget: 'steps',
    value,
    path,
    inner_widget: 'steps',
  }
}

function setTitle(value: string, field = 'title'): GraphOperation {
  return { op: 'set_node_field', node_id: 7, field, value } as GraphOperation
}

const SAMPLER = { definitionId: 'def', nodeId: '7' }
const resolveSampler = (path: readonly string[]) =>
  path.at(-1) === '7' ? SAMPLER : null

describe('LocalWidgetWrites', () => {
  it.for([
    {
      name: 'holds a differing doc value while the write is out',
      noted: [setWidget('hello')],
      docValue: 'stale',
      held: true,
    },
    {
      name: 'settles on the doc value the write carried',
      noted: [setWidget('hello')],
      docValue: 'hello',
      held: false,
    },
    {
      name: 'compares by value, not identity',
      noted: [setWidget([1, 2])],
      docValue: [1, 2],
      held: false,
    },
    {
      name: 'keeps only the latest local value of a register',
      noted: [setWidget('hel'), setWidget('hello')],
      docValue: 'hel',
      held: true,
    },
    {
      name: 'ignores registers nothing local wrote',
      noted: [setWidget('hello', 'seed')],
      docValue: 'anything',
      held: false,
    },
    {
      name: 'keeps interior writes off top-level registers',
      noted: [
        {
          op: 'set_widget',
          node_id: 7,
          widget: 'text',
          value: 'hello',
          path: ['host'],
          inner_widget: 'text',
        } satisfies GraphOperation,
      ],
      docValue: 'anything',
      held: false,
    },
    {
      name: 'ignores other op kinds',
      noted: [
        {
          op: 'delete_node',
          node_id: 7,
          removed_links: [],
        } satisfies GraphOperation,
      ],
      docValue: 'anything',
      held: false,
    },
  ])('$name', ({ noted, docValue, held }) => {
    const writes = new LocalWidgetWrites()
    writes.note(noted)
    expect(writes.holds('7', 'text', docValue)).toBe(held)
  })

  it('lifts the hold once, then lets every later value through', () => {
    const writes = new LocalWidgetWrites()
    writes.note([setWidget('hello')])
    expect(writes.holds('7', 'text', 'hello')).toBe(false)
    expect(writes.holds('7', 'text', 'agent')).toBe(false)
  })

  it('settles by the settled op only when it carried the latest local value', () => {
    const writes = new LocalWidgetWrites()
    writes.note([setWidget('hel'), setWidget('hello')])
    writes.settle([setWidget('hel')])
    expect(writes.holds('7', 'text', 'agent')).toBe(true)
    writes.settle([setWidget('hello')])
    expect(writes.holds('7', 'text', 'agent')).toBe(false)
  })

  it('returns a settled write only when its hold turned a frame away', () => {
    const writes = new LocalWidgetWrites()
    writes.note([setWidget('hello'), setWidget(5, 'seed')])
    expect(writes.holds('7', 'text', 'agent')).toBe(true)
    expect(writes.settle([setWidget('hello'), setWidget(5, 'seed')])).toEqual([
      setWidget('hello'),
    ])
    expect(writes.settle([setWidget('hello')])).toEqual([])
  })

  it('does not count a document check as a turned-away frame', () => {
    const writes = new LocalWidgetWrites()
    writes.note([setWidget('hello')])
    writes.settleAgainst(() => 'stale')
    expect(writes.settle([setWidget('hello')])).toEqual([])
  })

  it('settles against the document only the registers it has caught up on', () => {
    const writes = new LocalWidgetWrites()
    writes.note([setWidget('hello'), setWidget(5, 'seed')])
    writes.settleAgainst((_nodeId, widget) => (widget === 'seed' ? 5 : 'stale'))
    expect(writes.holds('7', 'seed', 9)).toBe(false)
    expect(writes.holds('7', 'text', 'agent')).toBe(true)
  })

  it('holds an interior register for its definition and interior node', () => {
    const writes = new LocalWidgetWrites()
    writes.note([setInteriorWidget(42)], resolveSampler)
    expect(writes.holdsInterior(SAMPLER, 'steps', 30)).toBe(true)
    expect(writes.holdsInterior(SAMPLER, 'cfg', 30)).toBe(false)
    expect(
      writes.holdsInterior({ definitionId: 'other', nodeId: '7' }, 'steps', 30),
    ).toBe(false)
    expect(writes.holds('7', 'steps', 30)).toBe(false)
  })

  it('does not track an interior write whose path reaches no live interior', () => {
    const writes = new LocalWidgetWrites()
    writes.note([setInteriorWidget(42)], () => null)
    writes.note([setInteriorWidget(42)])
    expect(writes.holdsInterior(SAMPLER, 'steps', 30)).toBe(false)
  })

  it('keeps one register for writes routed through different hosts', () => {
    const writes = new LocalWidgetWrites()
    writes.note(
      [setInteriorWidget(41, ['3', '7']), setInteriorWidget(42, ['4', '7'])],
      resolveSampler,
    )
    expect(writes.settle([setInteriorWidget(41, ['3', '7'])])).toEqual([])
    expect(writes.holdsInterior(SAMPLER, 'steps', 41)).toBe(true)
    writes.settle([setInteriorWidget(42, ['4', '7'])])
    expect(writes.holdsInterior(SAMPLER, 'steps', 30)).toBe(false)
  })

  it('lifts an interior hold when a frame carries the local value', () => {
    const writes = new LocalWidgetWrites()
    writes.note([setInteriorWidget(42)], resolveSampler)
    expect(writes.holdsInterior(SAMPLER, 'steps', 42)).toBe(false)
    expect(writes.holdsInterior(SAMPLER, 'steps', 30)).toBe(false)
  })

  it('settles an interior write against its own register, not top-level values', () => {
    const writes = new LocalWidgetWrites()
    writes.note([setInteriorWidget(42)], resolveSampler)
    writes.settleAgainst(() => 42)
    expect(writes.holdsInterior(SAMPLER, 'steps', 30)).toBe(true)
    writes.settleAgainst(
      () => undefined,
      (register) => (register.nodeId === '7' ? 42 : undefined),
    )
    expect(writes.holdsInterior(SAMPLER, 'steps', 30)).toBe(false)
  })

  it('settles an interior write by its op', () => {
    const writes = new LocalWidgetWrites()
    writes.note([setInteriorWidget(42)], resolveSampler)
    expect(writes.holdsInterior(SAMPLER, 'steps', 30)).toBe(true)
    expect(writes.settle([setInteriorWidget(42)])).toEqual([
      setInteriorWidget(42),
    ])
    expect(writes.holdsInterior(SAMPLER, 'steps', 30)).toBe(false)
  })

  it('remembers the definition an interior write reached after it settles', () => {
    const writes = new LocalWidgetWrites()
    writes.note([setInteriorWidget(42)], resolveSampler)
    writes.settle([setInteriorWidget(42)])
    expect(writes.notedDefinition(setInteriorWidget(42))).toBe('def')
    expect(writes.notedDefinition(setWidget('hello'))).toBeUndefined()
  })

  it('releases the writes of a deleted interior and only those', () => {
    const writes = new LocalWidgetWrites()
    const other = { definitionId: 'def', nodeId: '8' }
    writes.note(
      [setInteriorWidget(42), setInteriorWidget(43, ['3', '8'])],
      (path) => (path.at(-1) === '8' ? other : resolveSampler(path)),
    )
    writes.releaseInterior(SAMPLER)
    // A node later built under the same live id takes the document's value.
    expect(writes.holdsInterior(SAMPLER, 'steps', 33)).toBe(false)
    expect(writes.settle([setInteriorWidget(42)])).toEqual([])
    expect(writes.holdsInterior(other, 'steps', 33)).toBe(true)
  })

  it('forgets every register on clear', () => {
    const writes = new LocalWidgetWrites()
    writes.note([setWidget('hello'), setInteriorWidget(42)], resolveSampler)
    writes.clear()
    expect(writes.holds('7', 'text', 'agent')).toBe(false)
    expect(writes.holdsInterior(SAMPLER, 'steps', 30)).toBe(false)
    expect(writes.notedDefinition(setInteriorWidget(42))).toBeUndefined()
  })

  describe('node titles', () => {
    it('holds a differing document title while a rename is out', () => {
      const writes = new LocalWidgetWrites()
      writes.note([setTitle('Mine')])
      expect(writes.holdsField('7', 'title', 'Theirs')).toBe(true)
      // A widget of the same name is a different register.
      expect(writes.holds('7', 'title', 'Theirs')).toBe(false)
      expect(writes.holdsField('7', 'title', 'Mine')).toBe(false)
      expect(writes.holdsField('7', 'title', 'Theirs')).toBe(false)
    })

    it('settles on the rename and reports it as turned away', () => {
      const writes = new LocalWidgetWrites()
      writes.note([setTitle('Mine')])
      expect(writes.holdsField('7', 'title', 'Theirs')).toBe(true)
      expect(writes.settle([setTitle('Mine')])).toEqual([setTitle('Mine')])
      expect(writes.holdsField('7', 'title', 'Theirs')).toBe(false)
    })

    it('settles against the document title', () => {
      const writes = new LocalWidgetWrites()
      writes.note([setTitle('Mine'), setWidget('hello')])
      writes.settleAgainst(
        () => 'hello',
        undefined,
        (nodeId, field) => (nodeId === '7' && field === 'title' ? 'Mine' : 0),
      )
      expect(writes.holdsField('7', 'title', 'Theirs')).toBe(false)
      expect(writes.holds('7', 'text', 'stale')).toBe(false)
    })

    it('does not hold the other node fields', () => {
      const writes = new LocalWidgetWrites()
      writes.note([setTitle('x', 'flags.collapsed')])
      expect(writes.holdsField('7', 'flags.collapsed', true)).toBe(false)
    })
  })
})
