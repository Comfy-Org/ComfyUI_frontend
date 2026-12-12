import { applyOps, mint } from '@comfyorg/comfy-multi-player'
import type {
  Op,
  WidgetCatalog,
  WorkflowNode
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
        outputs: []
      }
    ]
  })
  const hosts: WorkflowNode[] = Array.from(
    { length: hostCount },
    (_, index) => ({ id: 10 + index, type: definition.id })
  )
  const doc = mint(
    { nodes: hosts, links: [], definitions: { subgraphs: [definition] } },
    CATALOG
  )
  return { doc, route: { ...ROUTE, definitionId: definition.id } }
}

const ADD = {
  op: 'add_node',
  path: ['10'],
  node_id: 7,
  class_type: 'dummy',
  pos: [0, 0],
  node: { id: 7, type: 'dummy', pos: [0, 0], inputs: [], outputs: [] }
} satisfies GraphOperation

const SENT: Op = {
  ...ADD,
  op_id: 'a'.repeat(32),
  actor: 'human:test:tab',
  base_version: 1,
  stamp: [1, 'human:test:tab']
}

function acknowledged(applied: string[]): BatchOutcome {
  return {
    state: 'acknowledged',
    ops: [SENT],
    result: { ok: true, seq: 2, applied, skipped: [], lwwDropped: [] }
  }
}

describe('createUnechoedInteriorAdds', () => {
  it('holds a sent interior add until the document echoes it', () => {
    const { doc, route } = seedDoc()
    const adds = createUnechoedInteriorAdds()

    adds.noteSent(doc, [ADD])
    expect(adds.holds(doc, route)).toBe(true)

    adds.settle(doc, acknowledged([SENT.op_id]))
    expect(adds.holds(doc, route)).toBe(true)

    applyOps(doc, [SENT], CATALOG)
    expect(adds.holds(doc, route)).toBe(false)
  })

  it('retires an add the host refused', () => {
    const { doc, route } = seedDoc()
    const adds = createUnechoedInteriorAdds()

    adds.noteSent(doc, [ADD])
    adds.settle(doc, acknowledged([]))

    expect(adds.holds(doc, route)).toBe(false)
  })

  it('retires an add that could not be delivered', () => {
    const { doc, route } = seedDoc()
    const adds = createUnechoedInteriorAdds()

    adds.noteSent(doc, [ADD])
    adds.settle(doc, { state: 'undeliverable', ops: [SENT] })

    expect(adds.holds(doc, route)).toBe(false)
  })

  it('keeps an add whose delivery is unconfirmed', () => {
    const { doc, route } = seedDoc()
    const adds = createUnechoedInteriorAdds()

    adds.noteSent(doc, [ADD])
    adds.settle(doc, { state: 'unconfirmed', ops: [SENT] })

    expect(adds.holds(doc, route)).toBe(true)
  })

  it('answers only for the document the add was sent to', () => {
    const { doc, route } = seedDoc()
    const replacement = seedDoc().doc
    const adds = createUnechoedInteriorAdds()

    adds.noteSent(doc, [ADD])

    expect(adds.holds(replacement, route)).toBe(false)
  })

  it('stops answering once the host is no longer the sole instance', () => {
    const { doc, route } = seedDoc(2)
    const adds = createUnechoedInteriorAdds()

    adds.noteSent(doc, [ADD])

    expect(adds.holds(doc, route)).toBe(false)
  })

  it('ignores root adds and answers for the host the add was routed through', () => {
    const { doc, route } = seedDoc()
    const adds = createUnechoedInteriorAdds()

    adds.noteSent(doc, [{ ...ADD, path: undefined }])
    expect(adds.holds(doc, route)).toBe(false)

    adds.noteSent(doc, [ADD])
    expect(adds.holds(doc, { ...route, hostId: '11' })).toBe(false)
  })

  it('routes at most one delete per sent add', () => {
    const { doc, route } = seedDoc()
    const adds = createUnechoedInteriorAdds()

    adds.noteSent(doc, [ADD])

    expect(adds.take(doc, route)).toBe(true)
    expect(adds.take(doc, route)).toBe(false)
  })
})
