import type {
  ExportedSubgraph,
  ISerialisedNode,
} from '@comfyorg/graph-model/serialisation'
import { createUuidv4 } from '@comfyorg/graph-model/uuid'
import { zComfyWorkflow1 } from '@comfyorg/graph-model/workflowSchema'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { createTestSubgraphData } from '@comfyorg/litegraph/subgraph/__fixtures__/subgraphHelpers'
import { fromAny } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'

import { subgraphDefinitionCopyItems } from './subgraphDefinitionCopy'

describe('subgraphDefinitionCopyItems', () => {
  it('copies the definition from the workflow that defines it', () => {
    const wanted = createTestSubgraphData({ name: 'Wanted' })
    const unrelated = createTestSubgraphData({ name: 'Unrelated' })

    const items = subgraphDefinitionCopyItems({
      workflow: workflow([unrelated, wanted]),
      subgraphId: wanted.id,
    })

    expect(items?.nodes).toEqual([
      expect.objectContaining({ id: 1, type: wanted.id }),
    ])
    expect(items?.subgraphs?.map(definitionName)).toEqual(['Wanted'])
  })

  it('brings every nested definition the copy uses, and nothing else', () => {
    const grandchild = createTestSubgraphData({ name: 'Grandchild' })
    const child = createTestSubgraphData({
      name: 'Child',
      nodes: [instanceOf(grandchild.id)],
    })
    const parent = createTestSubgraphData({
      name: 'Parent',
      nodes: [instanceOf(child.id)],
      definitions: { subgraphs: [child] },
    })
    const sibling = createTestSubgraphData({ name: 'Sibling' })

    const items = subgraphDefinitionCopyItems({
      workflow: workflow([parent, sibling, grandchild]),
      subgraphId: parent.id,
    })

    expect(items?.subgraphs?.map(definitionName).sort()).toEqual([
      'Child',
      'Grandchild',
      'Parent',
    ])
    expect(items?.subgraphs?.every(isFlat)).toBe(true)
  })

  it('refuses a missing nested child defined only in the destination', () => {
    const child = createTestSubgraphData({ name: 'Destination child' })
    const parent = createTestSubgraphData({
      name: 'Parent',
      nodes: [instanceOf(child.id)],
    })
    const root = createTestSubgraphData({
      name: 'Root',
      nodes: [instanceOf(parent.id)],
      definitions: { subgraphs: [parent] },
    })
    const destination = new Map([[child.id, child]])

    expect(
      subgraphDefinitionCopyItems({
        workflow: workflow([root]),
        subgraphId: root.id,
        destination,
      }),
    ).toBeUndefined()
  })

  it('returns nothing when no open workflow defines the subgraph', () => {
    expect(
      subgraphDefinitionCopyItems({
        workflow: workflow([createTestSubgraphData({ name: 'Other' })]),
        subgraphId: createUuidv4(),
      }),
    ).toBeUndefined()
  })

  it('returns nothing for a saved definition that is not a valid payload', () => {
    const broken = {
      ...createTestSubgraphData({ name: 'Broken' }),
      inputNode: undefined,
    }

    expect(
      subgraphDefinitionCopyItems({
        workflow: fromAny<ComfyWorkflowJSON, unknown>({
          definitions: { subgraphs: [broken] },
        }),
        subgraphId: broken.id,
      }),
    ).toBeUndefined()
  })

  it('leaves the source and nested definitions untouched', () => {
    const child = createTestSubgraphData({
      name: 'Child',
      nodes: [instanceOf('Note')],
    })
    const wanted = createTestSubgraphData({
      name: 'Wanted',
      nodes: [instanceOf(child.id)],
      definitions: { subgraphs: [child] },
    })
    const source = workflow([wanted])
    const before = structuredClone(source)

    const items = subgraphDefinitionCopyItems({
      workflow: source,
      subgraphId: wanted.id,
    })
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
    properties: {},
    order: 0,
    mode: 0,
  }
}

function workflow(subgraphs: ExportedSubgraph[]): ComfyWorkflowJSON {
  return zComfyWorkflow1.parse({
    state: { lastNodeId: 0, lastLinkId: 0, lastGroupId: 0, lastRerouteId: 0 },
    id: createUuidv4(),
    version: 1,
    nodes: [],
    links: [],
    definitions: { subgraphs },
  })
}

function definitionName({ name }: ExportedSubgraph) {
  return name
}
function isFlat({ definitions }: ExportedSubgraph) {
  return !definitions
}
