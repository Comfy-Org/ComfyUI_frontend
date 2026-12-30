import {
  linksMap,
  nodesMap,
  OPAQUE_WIDGETS_KEY,
} from '@comfyorg/comfy-multi-player'
import { describe, expect, it, onTestFinished } from 'vitest'
import * as Y from 'yjs'

import { DocChangeCollector } from './docChangeCollector'

function docNode(fields: Record<string, unknown> = {}): Y.Map<unknown> {
  return new Y.Map<unknown>(
    Object.entries({ type: 'Test', pos: [0, 0], ...fields }),
  )
}

function setup() {
  const doc = new Y.Doc()
  const collector = new DocChangeCollector(doc)
  onTestFinished(() => {
    collector.destroy()
    doc.destroy()
  })
  doc.transact(() => {
    nodesMap(doc).set('1', docNode({ widgets: new Y.Map([['seed', 1]]) }))
    nodesMap(doc).set('2', docNode())
  })
  collector.take()
  return { doc, collector }
}

describe('DocChangeCollector', () => {
  it('records node adds, updates and deletes by document key', () => {
    const { doc, collector } = setup()

    doc.transact(() => {
      nodesMap(doc).set('3', docNode())
      nodesMap(doc).set('2', docNode({ type: 'Other' }))
      nodesMap(doc).delete('1')
    })

    expect([...collector.take().nodes]).toEqual([
      ['3', 'add'],
      ['2', 'update'],
      ['1', 'delete'],
    ])
  })

  it('keeps only the effective action for a node id touched repeatedly before a take', () => {
    const { doc, collector } = setup()

    doc.transact(() => {
      nodesMap(doc).set('3', docNode())
      nodesMap(doc).set('3', docNode({ type: 'Other' }))
      nodesMap(doc).delete('3')
      nodesMap(doc).set('2', docNode({ type: 'Other' }))
      nodesMap(doc).delete('2')
    })
    doc.transact(() => nodesMap(doc).set('4', docNode()))
    doc.transact(() => nodesMap(doc).delete('4'))

    expect([...collector.take().nodes]).toEqual([
      ['2', 'delete'],
      ['4', 'delete'],
    ])
  })

  it('records named widget edits per node and a replaced storage as all', () => {
    const { doc, collector } = setup()

    doc.transact(() => {
      const widgets = nodesMap(doc).get('1')?.get('widgets')
      if (!(widgets instanceof Y.Map)) throw new Error('named storage')
      widgets.set('steps', 20)
      widgets.set('seed', 2)
    })
    expect(collector.take().widgets).toEqual(
      new Map([['1', new Set(['steps', 'seed'])]]),
    )

    doc.transact(() => {
      nodesMap(doc).get('2')?.set(OPAQUE_WIDGETS_KEY, [1, 2])
    })
    expect(collector.take().widgets).toEqual(new Map([['2', 'all']]))

    doc.transact(() => {
      const opaque = new Y.Array<unknown>()
      nodesMap(doc).get('2')?.set(OPAQUE_WIDGETS_KEY, opaque)
    })
    collector.take()
    doc.transact(() => {
      const opaque = nodesMap(doc).get('2')?.get(OPAQUE_WIDGETS_KEY)
      if (!(opaque instanceof Y.Array)) throw new Error('opaque storage')
      opaque.push([7])
    })
    expect(collector.take().widgets).toEqual(new Map([['2', 'all']]))
  })

  it('flags a node for field resync only when a synced field changes', () => {
    const { doc, collector } = setup()

    doc.transact(() => {
      nodesMap(doc).get('1')?.set('pos', [10, 10])
      nodesMap(doc).get('2')?.set('title', 'Renamed')
    })

    const changes = collector.take()
    expect(changes.resyncNodes).toEqual(new Map([['2', new Set(['title'])]]))
    expect(changes.nodes.size).toBe(0)
  })

  it('flags a node for field resync when one flag register changes inside its nested flags map', () => {
    const { doc, collector } = setup()
    doc.transact(() => {
      nodesMap(doc)
        .get('1')
        ?.set('flags', new Y.Map([['pinned', true]]))
    })
    collector.take()

    doc.transact(() => {
      const flags = nodesMap(doc).get('1')?.get('flags')
      if (!(flags instanceof Y.Map)) throw new Error('nested flags')
      flags.set('collapsed', true)
    })

    const changes = collector.take()
    expect(changes.resyncNodes).toEqual(
      new Map([['1', new Set(['flags.collapsed'])]]),
    )
    expect(changes.widgets.size).toBe(0)
  })

  it('collects only surviving peer additions from a fresh definition', () => {
    const { doc, collector } = setup()
    const host = new Y.Doc()
    onTestFinished(() => host.destroy())
    const nodes = new Y.Map([
      ['seed', docNode()],
      ['peer', docNode()],
    ])
    const links = new Y.Map([
      ['original', 1],
      ['accepted', 2],
    ])
    host.getMap('definitions').set(
      'def',
      new Y.Map<unknown>([
        ['nodes', nodes],
        ['links', links],
      ]),
    )
    const stamps = host.getMap('__stamps')
    stamps.set(JSON.stringify(['interior_node_order', 'def', 'peer']), [
      1,
      'a',
      'op1',
    ])
    stamps.set(JSON.stringify(['interior_node_order', 'def', 'removed']), [
      2,
      'a',
      'op2',
    ])
    stamps.set(JSON.stringify(['interior_link_order', 'def', 'accepted']), [
      3,
      'a',
      'op3',
    ])

    Y.applyUpdate(doc, Y.encodeStateAsUpdate(host))
    const changes = collector.take()
    expect(changes.interiorAdds?.get('def')).toEqual(new Set(['peer']))
    expect(changes.interiorLinkAdds?.get('def')).toEqual(new Set(['accepted']))
    expect(changes.interiorRecoveredAdds?.get('def')).toEqual(new Set(['peer']))
    expect(changes.interiorRecoveredLinkAdds?.get('def')).toEqual(
      new Set(['accepted']),
    )
  })

  it('collects nested peers on delivery, insertion and same-key replacement', () => {
    const { doc, collector } = setup()
    const definitions = doc.getMap('definitions')
    const children = new Y.Map<unknown>()
    definitions.set(
      'outer',
      new Y.Map([['definitions', new Y.Map([['subgraphs', children]])]]),
    )
    collector.take()
    const peer = (id: string) => {
      doc
        .getMap('__stamps')
        .set(JSON.stringify(['interior_node_order', id, 'peer']), [
          1,
          'a',
          'op',
        ])
      return new Y.Map([['nodes', new Y.Map([['peer', docNode()]])]])
    }
    children.set('inner', peer('inner'))
    expect(collector.take().interiorAdds?.get('inner')).toEqual(
      new Set(['peer']),
    )
    children.set('inner', peer('inner'))
    expect(collector.take().interiorAdds?.get('inner')).toEqual(
      new Set(['peer']),
    )
    definitions.set(
      'outer',
      new Y.Map([
        [
          'definitions',
          new Y.Map([['subgraphs', new Y.Map([['deep', peer('deep')]])]]),
        ],
      ]),
    )
    expect(collector.take().interiorAdds?.get('deep')).toEqual(
      new Set(['peer']),
    )
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25905#discussion_r5026302166
  it('records what a same-key definition replacement removes, nested too', () => {
    const { doc, collector } = setup()
    const definitions = doc.getMap('definitions')
    const definition = (
      nodes: string[],
      links: string[],
      nested?: Y.Map<unknown>,
    ) =>
      new Y.Map<unknown>([
        ['nodes', new Y.Map(nodes.map((id) => [id, docNode()]))],
        ['links', new Y.Map(links.map((id) => [id, { id: Number(id) }]))],
        ...(nested
          ? [['definitions', new Y.Map([['subgraphs', nested]])] as const]
          : []),
      ])
    definitions.set(
      'outer',
      definition(
        ['1', '2'],
        ['10', '11'],
        new Y.Map([['inner', definition(['5', '6'], ['20'])]]),
      ),
    )
    collector.take()
    definitions.set(
      'outer',
      definition(
        ['2', '3'],
        ['11'],
        new Y.Map([['inner', definition(['6'], [])]]),
      ),
    )
    const changes = collector.take()
    expect(changes.interiorDeletes).toEqual(
      new Map([
        ['outer', new Set(['1'])],
        ['inner', new Set(['5'])],
      ]),
    )
    expect(changes.interiorLinkDeletes).toEqual(
      new Map([
        ['outer', new Set(['10'])],
        ['inner', new Set(['20'])],
      ]),
    )
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924#discussion_r5027261795
    // The replacement is unstamped, so its new keys are reported from the diff.
    expect(changes.interiorAdds).toEqual(new Map([['outer', new Set(['3'])]]))
    expect(changes.interiorLinkAdds).toEqual(new Map())
  })

  it('reports links a same-key definition replacement adds', () => {
    const { doc, collector } = setup()
    const definitions = doc.getMap('definitions')
    const definition = (links: string[]) =>
      new Y.Map<unknown>([
        ['nodes', new Y.Map([['1', docNode()]])],
        ['links', new Y.Map(links.map((id) => [id, { id: Number(id) }]))],
      ])
    definitions.set('outer', definition(['10']))
    collector.take()
    definitions.set('outer', definition(['10', '12']))
    const changes = collector.take()
    expect(changes.interiorLinkAdds).toEqual(
      new Map([['outer', new Set(['12'])]]),
    )
    expect(changes.interiorAdds).toEqual(new Map())
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924#discussion_r5027261812
  it('keeps the replacement snapshot current across interior widget edits', () => {
    const { doc, collector } = setup()
    const definitions = doc.getMap('definitions')
    const widgets = new Y.Map<unknown>([['seed', 1]])
    const nodes = new Y.Map<unknown>([
      ['1', docNode({ widgets })],
      ['2', docNode()],
    ])
    definitions.set('outer', new Y.Map<unknown>([['nodes', nodes]]))
    collector.take()
    widgets.set('seed', 2)
    expect(collector.take().interiors?.get('outer')).toEqual(
      new Map([['1', new Set(['seed'])]]),
    )
    doc.transact(() => {
      widgets.set('seed', 3)
      nodes.set('3', docNode())
    })
    collector.take()
    widgets.set('seed', 4)
    definitions.set(
      'outer',
      new Y.Map<unknown>([['nodes', new Y.Map([['2', docNode()]])]]),
    )
    expect(collector.take().interiorDeletes).toEqual(
      new Map([['outer', new Set(['1', '3'])]]),
    )
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26043#discussion_r5053765437
  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26043#discussion_r5062429270
  it('reports each dropped link with the boundary names of the snapshot it left', () => {
    const { doc, collector } = setup()
    const definitions = doc.getMap('definitions')
    const definition = (outputs: string[], links: number[]) =>
      new Y.Map<unknown>([
        ['nodes', new Y.Map([['1', docNode()]])],
        ['outputs', outputs.map((name) => ({ name, type: 'INT' }))],
        [
          'links',
          new Y.Map(
            links.map((id) => [
              String(id),
              {
                id,
                origin_id: 1,
                origin_slot: 0,
                target_id: -20,
                target_slot: outputs.indexOf(id === 30 ? 'first' : 'second'),
              },
            ]),
          ),
        ],
      ])
    definitions.set('def', definition(['first', 'second'], [30, 31]))
    collector.take()
    definitions.set('def', definition(['second', 'first'], [31]))
    definitions.set('def', definition(['renamed'], []))

    const changes = collector.take()

    expect(changes.interiorLinkDeletes).toEqual(
      new Map([['def', new Set(['30', '31'])]]),
    )
    const dropped = changes.interiorLinkDeleteRecords?.get('def')
    expect(dropped?.get('30')).toEqual([
      {
        link: expect.objectContaining({ targetSlot: 0 }),
        io: expect.objectContaining({
          inputs: [],
          outputs: ['first', 'second'],
        }),
      },
    ])
    expect(dropped?.get('31')).toEqual([
      {
        link: expect.objectContaining({ targetSlot: 0 }),
        io: expect.objectContaining({
          inputs: [],
          outputs: ['second', 'first'],
        }),
      },
    ])
    expect(collector.take().interiorLinkDeleteRecords).toEqual(new Map())
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26043#pullrequestreview-6530120501
  it('reports a surviving link key that moves to another slot with its old record', () => {
    const { doc, collector } = setup()
    const definitions = doc.getMap('definitions')
    const definition = (outputs: string[], links: [number, string][]) =>
      new Y.Map<unknown>([
        ['nodes', new Y.Map([['1', docNode()]])],
        ['outputs', outputs.map((name) => ({ name, type: 'INT' }))],
        [
          'links',
          new Y.Map(
            links.map(([id, output]) => [
              String(id),
              {
                id,
                origin_id: 1,
                origin_slot: 0,
                target_id: -20,
                target_slot: outputs.indexOf(output),
              },
            ]),
          ),
        ],
      ])
    definitions.set(
      'def',
      definition(
        ['first', 'second'],
        [
          [30, 'first'],
          [31, 'second'],
        ],
      ),
    )
    collector.take()
    // A reorder and an in-place rename leave each key on its slot.
    definitions.set(
      'def',
      definition(
        ['second', 'first'],
        [
          [30, 'first'],
          [31, 'second'],
        ],
      ),
    )
    definitions.set(
      'def',
      definition(
        ['second', 'renamed'],
        [
          [30, 'renamed'],
          [31, 'second'],
        ],
      ),
    )
    expect(collector.take().interiorLinkDeletes).toEqual(new Map())

    // 30 is dropped and 31 moves onto the join it held.
    definitions.set('def', definition(['second', 'renamed'], [[31, 'renamed']]))
    const changes = collector.take()

    expect(changes.interiorLinkDeletes).toEqual(
      new Map([['def', new Set(['30', '31'])]]),
    )
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26043#pullrequestreview-6543113473
    // The moved key is rebuilt too, since its new join may hold no cable.
    expect(changes.interiorLinkAdds).toEqual(
      new Map([['def', new Set(['31'])]]),
    )
    expect(changes.interiorLinkDeleteRecords?.get('def')?.get('31')).toEqual([
      {
        link: expect.objectContaining({ targetSlot: 0 }),
        io: expect.objectContaining({
          inputs: [],
          outputs: ['second', 'renamed'],
        }),
      },
    ])
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26043#discussion_r5063236101
  it('keeps every record of a link key dropped, reused and dropped again', () => {
    const { doc, collector } = setup()
    const definitions = doc.getMap('definitions')
    const definition = (outputs: string[], target?: string) =>
      new Y.Map<unknown>([
        ['nodes', new Y.Map([['1', docNode()]])],
        ['outputs', outputs.map((name) => ({ name, type: 'INT' }))],
        [
          'links',
          new Y.Map(
            target === undefined
              ? []
              : [
                  [
                    '30',
                    {
                      id: 30,
                      origin_id: 1,
                      origin_slot: 0,
                      target_id: -20,
                      target_slot: outputs.indexOf(target),
                    },
                  ],
                ],
          ),
        ],
      ])
    definitions.set('def', definition(['first', 'second'], 'first'))
    collector.take()
    definitions.set('def', definition(['second', 'first']))
    definitions.set('def', definition(['second', 'first'], 'second'))
    definitions.set('def', definition(['second', 'first']))

    const dropped = collector.take().interiorLinkDeleteRecords?.get('def')

    expect(dropped?.get('30')).toEqual([
      {
        link: expect.objectContaining({ targetSlot: 0 }),
        io: expect.objectContaining({
          inputs: [],
          outputs: ['first', 'second'],
        }),
      },
      {
        link: expect.objectContaining({ targetSlot: 0 }),
        io: expect.objectContaining({
          inputs: [],
          outputs: ['second', 'first'],
        }),
      },
    ])
  })

  it('drops only absent descendants when an outer definition loses its container', () => {
    const { doc, collector } = setup()
    const definitions = doc.getMap('definitions')
    const child = () =>
      new Y.Map<unknown>([
        ['nodes', new Y.Map([['7', docNode()]])],
        ['links', new Y.Map([['9', { id: 9 }]])],
      ])
    const children = new Y.Map([
      ['gone', child()],
      ['moved', child()],
    ])
    definitions.set(
      'outer',
      new Y.Map([['definitions', new Y.Map([['subgraphs', children]])]]),
    )
    collector.take()
    doc.transact(() => {
      definitions.set('outer', new Y.Map())
      definitions.set('moved', child())
    })
    const changes = collector.take()
    expect(changes.interiorDefinitions).toContain('gone')
    expect(changes.interiorDeletes).toEqual(new Map([['gone', new Set(['7'])]]))
    expect(changes.interiorLinkDeletes).toEqual(
      new Map([['gone', new Set(['9'])]]),
    )
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25905#discussion_r5026302185
  it('collects nested definitions when their container is created or replaced', () => {
    const { doc, collector } = setup()
    const definitions = doc.getMap('definitions')
    const outer = new Y.Map<unknown>([['nodes', new Y.Map()]])
    definitions.set('outer', outer)
    collector.take()
    const stamped = (id: string) => {
      doc
        .getMap('__stamps')
        .set(JSON.stringify(['interior_node_order', id, 'peer']), [
          1,
          'a',
          'op',
        ])
      return new Y.Map<unknown>([['nodes', new Y.Map([['peer', docNode()]])]])
    }
    outer.set(
      'definitions',
      new Y.Map([['subgraphs', new Y.Map([['a', stamped('a')]])]]),
    )
    let changes = collector.take()
    expect(changes.interiorAdds?.get('a')).toEqual(new Set(['peer']))
    expect([...(changes.interiorDefinitions ?? [])]).toContain('a')
    const container = outer.get('definitions') as Y.Map<unknown>
    container.set('subgraphs', new Y.Map([['b', stamped('b')]]))
    changes = collector.take()
    expect(changes.interiorAdds?.get('b')).toEqual(new Set(['peer']))
    expect(changes.interiorDefinitions).toContain('a')
    expect(changes.interiorDeletes).toEqual(new Map([['a', new Set(['peer'])]]))
  })

  it('records interior widget edits under their definition and node (FE-3468)', () => {
    const { doc, collector } = setup()
    doc.transact(() => {
      const definitions = doc.getMap<Y.Map<unknown>>('definitions')
      const interior = new Y.Map<unknown>([
        ['type', 'Test'],
        ['widgets', new Y.Map<unknown>([['value', 1]])],
      ])
      const nodes = new Y.Map<unknown>([['7', interior]])
      const definition = new Y.Map<unknown>([
        ['id', 'def-1'],
        ['nodes', nodes],
      ])
      definitions.set('def-1', definition)
    })
    collector.take()

    doc.transact(() => {
      const definitions = doc.getMap<Y.Map<unknown>>('definitions')
      const definition = definitions.get('def-1') as Y.Map<unknown>
      const nodes = definition.get('nodes') as Y.Map<unknown>
      const interior = nodes.get('7') as Y.Map<unknown>
      const widgets = interior.get('widgets') as Y.Map<unknown>
      widgets.set('value', 42)
    })

    const changes = collector.take()
    expect(changes.interiors?.get('def-1')?.get('7')).toEqual(
      new Set(['value']),
    )
    expect(changes.nodes.size).toBe(0)
  })

  it('records interior node deletes under their definition', () => {
    const { doc, collector } = setup()
    doc.transact(() => {
      const nodes = new Y.Map<unknown>([
        ['7', new Y.Map<unknown>([['type', 'Test']])],
        ['8', new Y.Map<unknown>([['type', 'Test']])],
      ])
      doc.getMap<Y.Map<unknown>>('definitions').set(
        'def-1',
        new Y.Map<unknown>([
          ['id', 'def-1'],
          ['nodes', nodes],
        ]),
      )
    })
    collector.take()

    const definition = doc
      .getMap<Y.Map<unknown>>('definitions')
      .get('def-1') as Y.Map<unknown>
    ;(definition.get('nodes') as Y.Map<unknown>).delete('7')

    const changes = collector.take()
    expect(changes.interiorDeletes?.get('def-1')).toEqual(new Set(['7']))
    expect(collector.take().interiorDeletes?.size).toBe(0)
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26036#discussion_r5053114924
  it('keeps the first recorded type of an interior id deleted, re-added as another type and deleted again before a take', () => {
    const { doc, collector } = setup()
    doc.transact(() => {
      doc.getMap<Y.Map<unknown>>('definitions').set(
        'def-1',
        new Y.Map<unknown>([
          ['id', 'def-1'],
          [
            'nodes',
            new Y.Map<unknown>([
              ['7', new Y.Map<unknown>([['type', 'KSampler']])],
            ]),
          ],
        ]),
      )
    })
    collector.take()
    const nodes = (
      doc.getMap<Y.Map<unknown>>('definitions').get('def-1') as Y.Map<unknown>
    ).get('nodes') as Y.Map<unknown>

    nodes.delete('7')
    nodes.set('7', new Y.Map<unknown>([['type', 'CLIPTextEncode']]))
    nodes.delete('7')

    const changes = collector.take()
    expect(changes.interiorDeletes?.get('def-1')).toEqual(new Set(['7']))
    expect(changes.interiorDeletedTypes?.get('def-1')).toEqual(
      new Map([['7', 'KSampler']]),
    )
  })

  it('records interior node and link adds under their definition', () => {
    const { doc, collector } = setup()
    doc.transact(() => {
      doc.getMap<Y.Map<unknown>>('definitions').set(
        'def-1',
        new Y.Map<unknown>([
          ['id', 'def-1'],
          ['nodes', new Y.Map<unknown>([['7', new Y.Map<unknown>()]])],
          ['links', new Y.Map<unknown>()],
        ]),
      )
    })
    collector.take()

    const definition = doc
      .getMap<Y.Map<unknown>>('definitions')
      .get('def-1') as Y.Map<unknown>
    doc.transact(() => {
      ;(definition.get('nodes') as Y.Map<unknown>).set(
        '8',
        new Y.Map<unknown>([['type', 'Test']]),
      )
      ;(definition.get('links') as Y.Map<unknown>).set('3', [
        3,
        8,
        0,
        7,
        0,
        '*',
      ])
    })

    const changes = collector.take()
    expect(changes.interiorAdds?.get('def-1')).toEqual(new Set(['8']))
    expect(changes.interiorLinkAdds?.get('def-1')).toEqual(new Set(['3']))
    expect(changes.interiorDeletes?.size).toBe(0)
    expect(collector.take().interiorAdds?.size).toBe(0)
  })

  it('records the group ids meta.groups gains or loses, ignoring other meta keys', () => {
    const { doc, collector } = setup()
    const group = (id: number) => ({
      id,
      title: `Group ${id}`,
      bounding: [0, 0, 200, 100],
    })
    const meta = doc.getMap<unknown>('meta')
    doc.transact(() => meta.set('groups', [group(7), group(9)]))
    expect(collector.take().groups).toEqual(new Set(['7', '9']))

    doc.transact(() => meta.set('last_node_id', 12))
    expect(collector.take().groups).toEqual(new Set())

    doc.transact(() => meta.set('groups', [group(9), group(11)]))
    expect(collector.take().groups).toEqual(new Set(['7', '11']))

    doc.transact(() => meta.set('groups', []))
    expect(collector.take().groups).toEqual(new Set(['9', '11']))
  })

  it('records link keys, clears on take, and stops observing after destroy', () => {
    const { doc, collector } = setup()

    doc.transact(() => {
      linksMap(doc).set('9', [9, 1, 0, 2, 0, 'IMAGE'])
    })
    expect(collector.take().links).toEqual(new Set(['9']))
    expect(collector.take().links).toEqual(new Set())

    collector.destroy()
    doc.transact(() => {
      linksMap(doc).delete('9')
      nodesMap(doc).set('4', docNode())
    })
    const after = collector.take()
    expect(after.links.size + after.nodes.size).toBe(0)
  })
})
