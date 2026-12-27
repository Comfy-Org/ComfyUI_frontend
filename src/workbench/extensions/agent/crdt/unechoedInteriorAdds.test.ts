import { applyOps, mint } from '@comfyorg/comfy-multi-player'
import type {
  Op,
  WidgetCatalog,
  WorkflowNode,
} from '@comfyorg/comfy-multi-player'
import { describe, expect, it } from 'vitest'

import { createTestSubgraphData } from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'

import type { GraphOperation } from './graphOperations'
import type { BatchOutcome } from './opSender'
import { createUnechoedInteriorAdds } from './unechoedInteriorAdds'

const CATALOG: WidgetCatalog = { types: { dummy: { widget_order: [] } } }
const ROUTE = { hostId: '10', definitionId: '', interiorNodeId: '7' }

function seedDoc(hostCount = 1) {
  const definition = createTestSubgraphData({
    nodes: [
      {
        id: 1,
        type: 'dummy',
        pos: [0, 0],
        size: [100, 80],
        flags: {},
        order: 0,
        mode: 0,
        inputs: [],
        outputs: [],
      },
    ],
  })
  const hosts: WorkflowNode[] = Array.from(
    { length: hostCount },
    (_, index) => ({ id: 10 + index, type: definition.id }),
  )
  const doc = mint(
    { nodes: hosts, links: [], definitions: { subgraphs: [definition] } },
    CATALOG,
  )
  return { doc, route: { ...ROUTE, definitionId: definition.id } }
}

const ADD = {
  op: 'add_node',
  path: ['10'],
  node_id: 7,
  class_type: 'dummy',
  pos: [0, 0],
  node: { id: 7, type: 'dummy', pos: [0, 0], inputs: [], outputs: [] },
} satisfies GraphOperation

const SENT: Op = {
  ...ADD,
  op_id: 'a'.repeat(32),
  actor: 'human:test:tab',
  base_version: 1,
  stamp: [1, 'human:test:tab'],
}

function acknowledged(applied: string[]): BatchOutcome {
  return {
    state: 'acknowledged',
    ops: [SENT],
    result: { ok: true, seq: 2, applied, skipped: [], lwwDropped: [] },
  }
}

describe('createUnechoedInteriorAdds', () => {
  it('holds a sent interior add until the document echoes it', () => {
    const { doc, route } = seedDoc()
    const adds = createUnechoedInteriorAdds()

    adds.noteSent(doc, [SENT])
    expect(adds.holds(doc, route)).toBe(true)

    adds.settle(doc, acknowledged([SENT.op_id]))
    expect(adds.holds(doc, route)).toBe(true)

    applyOps(doc, [SENT], CATALOG)
    expect(adds.holds(doc, route)).toBe(false)
  })

  it('retires an echoed add once a later delete removes its node', () => {
    const { doc, route } = seedDoc()
    const adds = createUnechoedInteriorAdds()
    const remoteDelete: Op = {
      op: 'delete_node',
      path: ['10'],
      node_id: 7,
      removed_links: [],
      op_id: 'f'.repeat(32),
      actor: 'human:peer:tab',
      base_version: 2,
      stamp: [2, 'human:peer:tab'],
    }

    adds.noteSent(doc, [SENT])
    applyOps(doc, [SENT], CATALOG)
    expect(
      applyOps(doc, [remoteDelete], CATALOG).outcomes.map((o) => o.outcome),
    ).toEqual(['applied'])

    expect(adds.holds(doc, route)).toBe(false)
  })

  it('retires an add the host refused', () => {
    const { doc, route } = seedDoc()
    const adds = createUnechoedInteriorAdds()

    adds.noteSent(doc, [SENT])
    adds.settle(doc, acknowledged([]))

    expect(adds.holds(doc, route)).toBe(false)
  })

  it('retires an add that could not be delivered', () => {
    const { doc, route } = seedDoc()
    const adds = createUnechoedInteriorAdds()

    adds.noteSent(doc, [SENT])
    adds.settle(doc, { state: 'undeliverable', ops: [SENT] })

    expect(adds.holds(doc, route)).toBe(false)
  })

  it('keeps an add whose delivery is unconfirmed', () => {
    const { doc, route } = seedDoc()
    const adds = createUnechoedInteriorAdds()

    adds.noteSent(doc, [SENT])
    adds.settle(doc, { state: 'unconfirmed', ops: [SENT] })

    expect(adds.holds(doc, route)).toBe(true)
  })

  it('answers only for the document the add was sent to', () => {
    const { doc, route } = seedDoc()
    const replacement = seedDoc().doc
    const adds = createUnechoedInteriorAdds()

    adds.noteSent(doc, [SENT])

    expect(adds.holds(replacement, route)).toBe(false)
  })

  it('stops answering once the host is no longer the sole instance', () => {
    const { doc, route } = seedDoc(2)
    const adds = createUnechoedInteriorAdds()

    adds.noteSent(doc, [SENT])

    expect(adds.holds(doc, route)).toBe(false)
  })

  it('ignores root adds and answers for the host the add was routed through', () => {
    const { doc, route } = seedDoc()
    const adds = createUnechoedInteriorAdds()

    adds.noteSent(doc, [{ ...SENT, path: undefined }])
    expect(adds.holds(doc, route)).toBe(false)

    adds.noteSent(doc, [SENT])
    expect(adds.holds(doc, { ...route, hostId: '11' })).toBe(false)
  })

  it('keeps a newer re-add when an older add of the same node settles', () => {
    const { doc, route } = seedDoc()
    const adds = createUnechoedInteriorAdds()
    const newer: Op = { ...SENT, op_id: 'd'.repeat(32) }

    adds.noteSent(doc, [SENT])
    adds.noteSent(doc, [newer])
    adds.settle(doc, { state: 'undeliverable', ops: [SENT] })

    expect(adds.holds(doc, route)).toBe(true)
  })

  it('ignores an add that settled before it was noted', () => {
    const { doc, route } = seedDoc()
    const adds = createUnechoedInteriorAdds()

    adds.settle(doc, { state: 'undeliverable', ops: [SENT] })
    adds.noteSent(doc, [SENT])

    expect(adds.holds(doc, route)).toBe(false)
  })

  it('routes at most one delete per sent add', () => {
    const { doc, route } = seedDoc()
    const adds = createUnechoedInteriorAdds()

    adds.noteSent(doc, [SENT])

    expect(adds.take(doc, route)).toBe(true)
    expect(adds.take(doc, route)).toBe(false)
  })

  describe('a re-add after an unechoed delete', () => {
    const DELETE = {
      op: 'delete_node',
      path: ['10'],
      node_id: 1,
      removed_links: [],
    } satisfies GraphOperation
    const SENT_DELETE: Op = {
      ...DELETE,
      op_id: 'b'.repeat(32),
      actor: 'human:test:tab',
      base_version: 1,
      stamp: [1, 'human:test:tab'],
    }
    const READD: Op = {
      ...ADD,
      node_id: 1,
      node: { ...ADD.node, id: 1 },
      op_id: 'c'.repeat(32),
      actor: 'human:test:tab',
      base_version: 1,
      stamp: [2, 'human:test:tab'],
    }

    it('lands after the delete it follows, until the document echoes that delete', () => {
      const { doc, route } = seedDoc()
      const node = { ...route, interiorNodeId: '1' }
      const adds = createUnechoedInteriorAdds()

      adds.noteSent(doc, [SENT_DELETE])
      expect(adds.readds(doc, node)).toBe(true)

      const result = applyOps(doc, [SENT_DELETE, READD], CATALOG)
      expect(result.outcomes.map((outcome) => outcome.outcome)).toEqual([
        'applied',
        'applied',
      ])

      const echoed = seedDoc()
      adds.noteSent(echoed.doc, [SENT_DELETE])
      applyOps(echoed.doc, [SENT_DELETE], CATALOG)
      expect(adds.readds(echoed.doc, node)).toBe(false)
    })

    it('forgets a delete the document applied, even after a peer re-adds the node', () => {
      const { doc, route } = seedDoc()
      const node = { ...route, interiorNodeId: '1' }
      const adds = createUnechoedInteriorAdds()
      const peerReadd: Op = {
        ...READD,
        op_id: 'f'.repeat(32),
        actor: 'human:peer:tab',
        stamp: [3, 'human:peer:tab'],
      }

      adds.noteSent(doc, [SENT_DELETE])
      expect(
        applyOps(doc, [SENT_DELETE, peerReadd], CATALOG).outcomes.map(
          (o) => o.outcome,
        ),
      ).toEqual(['applied', 'applied'])

      expect(adds.readds(doc, node)).toBe(false)
    })

    it('retires a delete the host refused', () => {
      const { doc, route } = seedDoc()
      const adds = createUnechoedInteriorAdds()

      adds.noteSent(doc, [SENT_DELETE])
      adds.settle(doc, {
        state: 'acknowledged',
        ops: [SENT_DELETE],
        result: { ok: false, seq: 2, applied: [], skipped: [], lwwDropped: [] },
      })

      expect(adds.readds(doc, { ...route, interiorNodeId: '1' })).toBe(false)
    })

    it('forgets the delete once the re-add is sent', () => {
      const { doc, route } = seedDoc()
      const adds = createUnechoedInteriorAdds()

      adds.noteSent(doc, [SENT_DELETE])
      adds.noteSent(doc, [READD])

      expect(adds.readds(doc, { ...route, interiorNodeId: '1' })).toBe(false)
      expect(adds.holds(doc, { ...route, interiorNodeId: '1' })).toBe(true)
    })

    it('keeps the re-add owed while the deleted instance is still in the document', () => {
      const { doc, route } = seedDoc()
      const node = { ...route, interiorNodeId: '1' }
      const adds = createUnechoedInteriorAdds()

      adds.noteSent(doc, [SENT_DELETE])
      adds.noteSent(doc, [READD])
      expect(adds.holds(doc, node)).toBe(true)

      applyOps(doc, [SENT_DELETE], CATALOG)
      expect(adds.take(doc, node)).toBe(true)

      applyOps(doc, [READD], CATALOG)
      expect(adds.holds(doc, node)).toBe(false)
    })

    it('treats the old instance as echoed once the delete it follows is refused', () => {
      const { doc, route } = seedDoc()
      const adds = createUnechoedInteriorAdds()

      adds.noteSent(doc, [SENT_DELETE])
      adds.noteSent(doc, [READD])
      adds.settle(doc, {
        state: 'acknowledged',
        ops: [SENT_DELETE],
        result: { ok: false, seq: 2, applied: [], skipped: [], lwwDropped: [] },
      })

      expect(adds.holds(doc, { ...route, interiorNodeId: '1' })).toBe(false)
    })

    it("does not let another document's outcome forget this document's delete", () => {
      const { doc, route } = seedDoc()
      const adds = createUnechoedInteriorAdds()

      adds.noteSent(doc, [SENT_DELETE])
      adds.settle(doc, {
        state: 'undeliverable',
        ops: [{ ...SENT_DELETE, op_id: 'e'.repeat(32) }],
      })

      expect(adds.readds(doc, { ...route, interiorNodeId: '1' })).toBe(true)
    })
  })
})
