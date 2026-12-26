import { mint } from '@comfyorg/comfy-multi-player'
import type { Op, WidgetCatalog } from '@comfyorg/comfy-multi-player'
import { describe, expect, it } from 'vitest'

import type { DocInteriorId } from './rejectedOpChanges'
import {
  changesForRejectedOps,
  deletedInteriorAddress,
} from './rejectedOpChanges'

const OUTER = '7f1e2d3c-4b5a-4968-8778-6a5b4c3d2e1f'
const INNER = '2a3b4c5d-6e7f-4081-9293-a4b5c6d7e8f9'
const ROOT_HOST = '5'

const CATALOG: WidgetCatalog = {
  types: { CLIPTextEncode: { widget_order: ['text'] } },
}

function definition(id: string, nodes: object[], nested: object[] = []) {
  return {
    id,
    nodes,
    links: [],
    ...(nested.length > 0 ? { definitions: { subgraphs: nested } } : {}),
  }
}

function nestedDoc() {
  const workflow = {
    nodes: [{ id: Number(ROOT_HOST), type: OUTER, widgets_values: [] }],
    links: [],
    definitions: {
      subgraphs: [
        definition(
          OUTER,
          [{ id: 1, type: INNER, widgets_values: [] }],
          [
            definition(INNER, [
              { id: 1, type: 'CLIPTextEncode', widgets_values: ['saved'] },
            ]),
          ],
        ),
      ],
    },
  }
  return mint(workflow, CATALOG)
}

function deepWrite(
  opId: string,
  path: [string, ...string[]],
  widget = 'text',
): Op {
  return {
    op_id: opId,
    actor: 'human:test:tab',
    base_version: 1,
    stamp: [1, 'human:test:tab'],
    op: 'set_widget',
    node_id: Number(path.at(-1)),
    widget,
    value: 'typed',
    path,
    inner_widget: widget,
  }
}

const innerRenumbered: DocInteriorId = (definitionId, liveId) => {
  if (definitionId !== INNER) return liveId
  return liveId === '2' ? '1' : undefined
}

describe('changesForRejectedOps on a refused write two subgraphs deep', () => {
  it('restores the document widget a renumbered live id stands for', () => {
    const doc = nestedDoc()

    const changes = changesForRejectedOps(
      doc,
      [deepWrite('refused', [ROOT_HOST, '1', '2'])],
      undefined,
      { docInteriorId: innerRenumbered },
    )

    expect(changes.interiors).toEqual(
      new Map([[INNER, new Map([['1', new Set(['text'])]])]]),
    )
  })

  it('restores nothing for a live id the document has no node for', () => {
    const doc = nestedDoc()

    const changes = changesForRejectedOps(
      doc,
      [deepWrite('refused', [ROOT_HOST, '1', '1'])],
      undefined,
      { docInteriorId: innerRenumbered },
    )

    expect(changes.interiors).toBeUndefined()
  })

  it('leaves a widget a newer pending write owns', () => {
    const doc = nestedDoc()

    const changes = changesForRejectedOps(
      doc,
      [deepWrite('refused', [ROOT_HOST, '1', '2'])],
      undefined,
      {
        docInteriorId: innerRenumbered,
        newer: [deepWrite('newer', [ROOT_HOST, '1', '2'])],
      },
    )

    expect(changes.interiors).toBeUndefined()
  })

  it('restores a widget when the newer pending write addresses another', () => {
    const doc = nestedDoc()

    const changes = changesForRejectedOps(
      doc,
      [deepWrite('refused', [ROOT_HOST, '1', '2'])],
      undefined,
      {
        docInteriorId: innerRenumbered,
        newer: [deepWrite('newer', [ROOT_HOST, '1', '2'], 'other')],
      },
    )

    expect(changes.interiors?.get(INNER)?.get('1')).toEqual(new Set(['text']))
  })
})

function linkedDoc() {
  const workflow = {
    nodes: [{ id: Number(ROOT_HOST), type: OUTER, widgets_values: [] }],
    links: [],
    definitions: {
      subgraphs: [
        {
          id: OUTER,
          nodes: [
            { id: 1, type: 'PrimitiveInt', widgets_values: [] },
            { id: 2, type: 'PrimitiveInt', widgets_values: [] },
            { id: 3, type: 'PrimitiveInt', widgets_values: [] },
          ],
          links: [
            [10, 1, 0, 2, 0, 'INT'],
            [11, 1, 0, 3, 0, 'INT'],
            [12, 1, 0, 2, 1, 'INT'],
          ],
        },
      ],
    },
  }
  return mint(workflow, CATALOG)
}

function routedConnect(linkId: number, toNode: number, toSlot: number): Op {
  return {
    op_id: `connect-${linkId}`,
    actor: 'human:test:tab',
    base_version: 1,
    stamp: [1, 'human:test:tab'],
    op: 'connect',
    path: [ROOT_HOST],
    link_id: linkId,
    from_node: 1,
    from_slot: 0,
    to_node: toNode,
    to_slot: toSlot,
    link_type: 'INT',
  }
}

describe('changesForRejectedOps on refused interior connects', () => {
  it('replays only the document link into each refused input', () => {
    const doc = linkedDoc()

    const changes = changesForRejectedOps(doc, [
      routedConnect(20, 2, 0),
      routedConnect(21, 3, 0),
    ])

    expect(changes.interiorLinkDeletes?.get(OUTER)).toEqual(
      new Set(['20', '21']),
    )
    expect(changes.interiorLinkAdds?.get(OUTER)).toEqual(new Set(['10', '11']))
  })

  it('replays nothing for an input the document has no link into', () => {
    const doc = linkedDoc()

    const changes = changesForRejectedOps(doc, [routedConnect(22, 3, 1)])

    expect(changes.interiorLinkDeletes?.get(OUTER)).toEqual(new Set(['22']))
    expect(changes.interiorLinkAdds).toBeUndefined()
  })
})

describe('deletedInteriorAddress names the interior a restored deletion removed', () => {
  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26079#discussion_r5058775533
  function flatDoc() {
    return mint(
      {
        nodes: [{ id: Number(ROOT_HOST), type: OUTER, widgets_values: [] }],
        links: [],
        definitions: {
          subgraphs: [
            definition(OUTER, [
              { id: 1, type: 'CLIPTextEncode', widgets_values: ['kept'] },
              { id: 2, type: 'CLIPTextEncode', widgets_values: ['deleted'] },
            ]),
          ],
        },
      },
      CATALOG,
    )
  }

  function deletion(
    nodeId: number,
    path: [string, ...string[]] = [ROOT_HOST],
  ): Op {
    return {
      op_id: 'held',
      actor: 'human:test:tab',
      base_version: 1,
      stamp: [1, 'human:test:tab'],
      op: 'delete_node',
      node_id: nodeId,
      removed_links: [],
      path,
    }
  }

  const unpaired = {
    docInteriorId: (() => undefined) as DocInteriorId,
    liveIdOf: () => undefined,
    isLive: () => false,
  }

  it('takes the wire id when no live interior claims it', () => {
    expect(deletedInteriorAddress(flatDoc(), deletion(2), unpaired)).toEqual({
      definitionId: OUTER,
      nodeId: '2',
    })
  })

  it('maps a renumbered live id to its paired document id', () => {
    const docInteriorId: DocInteriorId = (_definitionId, liveId) =>
      liveId === '9' ? '2' : undefined
    expect(
      deletedInteriorAddress(flatDoc(), deletion(9), {
        ...unpaired,
        docInteriorId,
      }),
    ).toEqual({ definitionId: OUTER, nodeId: '2' })
  })

  it('names nothing when a live interior still holds the wire id', () => {
    expect(
      deletedInteriorAddress(flatDoc(), deletion(1), {
        ...unpaired,
        isLive: (_definitionId, liveId) => liveId === '1',
      }),
    ).toBeNull()
  })

  it('names nothing when the matching document id is paired with another live node', () => {
    expect(
      deletedInteriorAddress(flatDoc(), deletion(1), {
        ...unpaired,
        liveIdOf: (_definitionId, docId) => (docId === '1' ? 7 : undefined),
      }),
    ).toBeNull()
  })

  it('names nothing for a container the document does not hold', () => {
    expect(
      deletedInteriorAddress(flatDoc(), deletion(2, ['404']), unpaired),
    ).toBeNull()
  })
})
