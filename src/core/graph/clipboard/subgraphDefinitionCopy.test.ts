import { fromAny } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'

import {
  SUBGRAPH_INPUT_ID,
  SUBGRAPH_OUTPUT_ID
} from '@/lib/litegraph/src/constants'
import type {
  ExportedSubgraph,
  ISerialisedNode
} from '@comfyorg/graph-model/serialisation'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { createUuidv4 } from '@/utils/uuid'

import { subgraphDefinitionCopyItems } from './subgraphDefinitionCopy'

describe('subgraphDefinitionCopyItems', () => {
  it('copies the definition from the workflow that defines it', () => {
    const wanted = subgraph('Wanted')
    const unrelated = subgraph('Unrelated')

    const items = subgraphDefinitionCopyItems(
      workflow([unrelated, wanted]),
      wanted.id
    )

    expect(items?.nodes).toEqual([
      expect.objectContaining({ id: 1, type: wanted.id })
    ])
    expect(items?.subgraphs?.map(({ name }) => name)).toEqual(['Wanted'])
  })

  it('brings every nested definition the copy uses, and nothing else', () => {
    const grandchild = subgraph('Grandchild')
    const child = subgraph('Child', [instanceOf(grandchild.id)])
    const parent = subgraph('Parent', [instanceOf(child.id)], [child])
    const sibling = subgraph('Sibling')

    const items = subgraphDefinitionCopyItems(
      workflow([parent, sibling, grandchild]),
      parent.id
    )

    expect(items?.subgraphs?.map(({ name }) => name).sort()).toEqual([
      'Child',
      'Grandchild',
      'Parent'
    ])
    expect(items?.subgraphs?.every(({ definitions }) => !definitions)).toBe(
      true
    )
  })

  it('refuses a missing nested child defined only in the destination', () => {
    const child = subgraph('Destination child')
    const parent = subgraph('Parent', [instanceOf(child.id)])
    const root = subgraph('Root', [instanceOf(parent.id)], [parent])
    const destination = new Map([[child.id, child]])

    expect(
      subgraphDefinitionCopyItems(workflow([root]), root.id, destination)
    ).toBeUndefined()
  })

  it('returns nothing when no open workflow defines the subgraph', () => {
    expect(
      subgraphDefinitionCopyItems(workflow([subgraph('Other')]), createUuidv4())
    ).toBeUndefined()
  })

  it('returns nothing for a saved definition that is not a valid payload', () => {
    const broken = { ...subgraph('Broken'), inputNode: undefined }

    expect(
      subgraphDefinitionCopyItems(
        fromAny<ComfyWorkflowJSON, unknown>({
          definitions: { subgraphs: [broken] }
        }),
        broken.id
      )
    ).toBeUndefined()
  })

  it('leaves the source and nested definitions untouched', () => {
    const child = subgraph('Child', [instanceOf('Note')])
    const wanted = subgraph('Wanted', [instanceOf(child.id)], [child])
    const source = workflow([wanted])
    const before = structuredClone(source)

    const items = subgraphDefinitionCopyItems(source, wanted.id)
    expect(items?.subgraphs).toHaveLength(2)
    items?.subgraphs?.forEach((definition) => (definition.name = 'mutated'))

    expect(source).toEqual(before)
  })
})

function instanceOf(type: string): ISerialisedNode {
  return {
    id: 1,
    type,
    pos: [0, 0],
    size: [100, 100],
    flags: {},
    order: 0,
    mode: 0
  }
}

function subgraph(
  name: string,
  nodes: ISerialisedNode[] = [],
  definitions?: ExportedSubgraph[]
): ExportedSubgraph {
  return {
    id: createUuidv4(),
    revision: 0,
    version: 1,
    state: {
      lastGroupId: 0,
      lastNodeId: 1,
      lastLinkId: 0,
      lastRerouteId: 0
    },
    name,
    inputNode: { id: SUBGRAPH_INPUT_ID, bounding: [0, 0, 75, 100] },
    outputNode: { id: SUBGRAPH_OUTPUT_ID, bounding: [0, 0, 75, 100] },
    nodes,
    groups: [],
    definitions: definitions ? { subgraphs: definitions } : undefined
  }
}

function workflow(subgraphs: ExportedSubgraph[]): ComfyWorkflowJSON {
  return fromAny<ComfyWorkflowJSON, unknown>({
    id: createUuidv4(),
    version: 1,
    nodes: [],
    links: [],
    definitions: { subgraphs }
  })
}
