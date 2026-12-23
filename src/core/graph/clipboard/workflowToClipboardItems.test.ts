import { toLinkId } from '@comfyorg/graph-model/linkId'
import { toRerouteId } from '@comfyorg/graph-model/rerouteId'
import type {
  ExportedSubgraph,
  ISerialisedGraph,
  SerialisableGraph,
} from '@comfyorg/graph-model/serialisation'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import {
  zComfyWorkflow,
  zComfyWorkflow1,
} from '@comfyorg/graph-model/workflowSchema'
import { reportError } from '@comfyorg/telemetry/reportError'
import { fromPartial } from '@total-typescript/shoehorn'
import { assert, describe, expect, it, vi } from 'vitest'

import { useToast } from '@/components/ui/toast/toastStore'
import {
  SUBGRAPH_INPUT_ID,
  SUBGRAPH_OUTPUT_ID,
} from '@/lib/litegraph/src/constants'
import { createUuidv4 } from '@/utils/uuid'

import { workflowToClipboardItems } from './workflowToClipboardItems'

vi.mock(import('@comfyorg/telemetry/reportError'), { spy: true })

function workflowV1(): SerialisableGraph {
  return {
    id: createUuidv4(),
    revision: 0,
    version: 1,
    state: {
      lastGroupId: 0,
      lastNodeId: 0,
      lastLinkId: 1,
      lastRerouteId: 1,
    },
    nodes: [],
    links: [
      {
        id: 1,
        origin_id: 1,
        origin_slot: 0,
        target_id: 2,
        target_slot: 0,
        type: 'MODEL',
        parentId: 1,
      },
    ],
    reroutes: [{ id: 1, pos: [320, 240], linkIds: [1] }],
  }
}

describe('workflowToClipboardItems', () => {
  it('returns no items for an unavailable legacy group without mutating the workflow', () => {
    const workflow = workflowV1()
    workflow.extra = { groupNodes: {} }
    workflow.nodes = [
      {
        id: 1,
        type: 'workflow>Unavailable',
        pos: [0, 0],
        size: [140, 80],
        flags: {},
        order: 0,
        mode: 0,
        properties: {},
      },
    ]
    const before = structuredClone(workflow)

    expect(workflowToClipboardItems(workflow)).toBeUndefined()

    expect(workflow).toEqual(before)
    expect(reportError).toHaveBeenCalledWith(
      new Error('Legacy group migration refused'),
      {
        surface: 'graph',
        errorType: 'failure_pasting_legacy_group',
      },
    )
    expect(useToast().toasts).toEqual([
      expect.objectContaining({
        kind: 'warning',
        title:
          'These legacy group nodes could not be converted. Open the original workflow and recreate the affected groups as subgraphs.',
      }),
    ])
  })

  it.for([
    {
      version: 0.4,
      schema: zComfyWorkflow,
      expectedReroute: { id: 8, pos: [60, 90], linkIds: [] },
    },
    {
      version: 1,
      schema: zComfyWorkflow1,
      expectedReroute: { id: 7, pos: [40, 50], linkIds: [] },
    },
  ])(
    'normalizes schema workflow version $version without mutating its data',
    ({ version, schema, expectedReroute }) => {
      const data = {
        ...workflowV1(),
        last_node_id: 2,
        last_link_id: 1,
        version,
        nodes: [
          {
            id: 1,
            type: 'Test',
            pos: [10, 20],
            size: [140, 80],
            flags: {},
            order: 0,
            mode: 0,
            properties: {},
            widgets_values: { prompt: 'Keep me' },
          },
        ],
        links: [],
        groups: [{ title: 'Group without ID', bounding: [0, 0, 200, 100] }],
        reroutes: [{ id: 7, pos: [40, 50], linkIds: null }],
        extra: { reroutes: [{ id: 8, pos: [60, 90] }] },
      }
      const workflow: ComfyWorkflowJSON = schema.parse(data)
      const before = structuredClone(workflow)

      const items = workflowToClipboardItems(workflow)
      assert.isDefined(items)

      expect(items.groups).toEqual([
        { id: -1, title: 'Group without ID', bounding: [0, 0, 200, 100] },
      ])
      expect(items.reroutes).toEqual([expectedReroute])
      expect(items.nodes?.[0].widgets_values_named).toEqual({
        prompt: 'Keep me',
      })
      expect(workflow).toEqual(before)
    },
  )

  it('preserves reroute geometry without mutating the workflow', () => {
    const workflow = workflowV1()
    const items = workflowToClipboardItems(workflow)
    assert.isDefined(items)

    expect(items.reroutes).toEqual([{ id: 1, pos: [320, 240], linkIds: [1] }])

    items.reroutes![0].pos[0] = 999
    expect(workflow.reroutes![0].pos).toEqual([320, 240])
  })

  it('normalizes legacy links and reroutes', () => {
    const workflow: ISerialisedGraph = {
      id: createUuidv4(),
      revision: 0,
      version: 0.4,
      last_node_id: 2,
      last_link_id: 1,
      nodes: [],
      groups: [],
      links: [[1, 1, 0, 2, 0, 'MODEL']],
      extra: {
        linkExtensions: [{ id: toLinkId(1), parentId: toRerouteId(7) }],
        reroutes: [{ id: 7, pos: [40, 50], linkIds: [] }],
      },
    }

    const items = workflowToClipboardItems(workflow)
    assert.isDefined(items)

    expect(items.links).toEqual([
      {
        id: 1,
        origin_id: 1,
        origin_slot: 0,
        target_id: 2,
        target_slot: 0,
        type: 'MODEL',
        parentId: 7,
      },
    ])
    expect(items.reroutes).toEqual([{ id: 7, pos: [40, 50], linkIds: [] }])
  })

  it('carries 0.4 sidecar presentation onto object links', () => {
    const workflow = fromPartial<ISerialisedGraph>({
      id: createUuidv4(),
      version: 0.4,
      nodes: [],
      groups: [],
      links: [[1, 1, 0, 2, 0, 'MODEL']],
      extra: {
        linkExtensions: [{ id: 1, parentId: 7 }],
        linkPresentation: { '1': { hidden: true, label: 'Vae' } },
      },
    })

    const items = workflowToClipboardItems(workflow)
    assert.isDefined(items)
    expect(items.links).toEqual([
      {
        id: 1,
        origin_id: 1,
        origin_slot: 0,
        target_id: 2,
        target_slot: 0,
        type: 'MODEL',
        parentId: 7,
        hidden: true,
        label: 'Vae',
      },
    ])
  })

  it('tolerates a legacy workflow with no links', () => {
    const workflow = fromPartial<ISerialisedGraph>({
      id: createUuidv4(),
      version: 0.4,
      nodes: [],
      groups: [],
      extra: {},
    })

    const items = workflowToClipboardItems(workflow)
    assert.isDefined(items)
    expect(items.links).toEqual([])
  })

  it('flattens nested subgraph definitions once', () => {
    const child: ExportedSubgraph = subgraph()
    const parent: ExportedSubgraph = subgraph([child])
    const workflow = {
      ...workflowV1(),
      definitions: { subgraphs: [parent, child] },
    }

    const items = workflowToClipboardItems(workflow)
    assert.isDefined(items)

    expect(items.subgraphs?.map(({ id }) => id)).toEqual([parent.id, child.id])
    expect(items.subgraphs?.every(({ definitions }) => !definitions)).toBe(true)
  })

  it('flattens cyclic subgraph definitions once', () => {
    const child = subgraph()
    const parent = subgraph([child])
    child.definitions = { subgraphs: [parent] }
    const workflow = {
      ...workflowV1(),
      definitions: { subgraphs: [parent] },
    }

    const items = workflowToClipboardItems(workflow)
    assert.isDefined(items)

    expect(items.subgraphs?.map(({ id }) => id)).toEqual([parent.id, child.id])
  })
})

function subgraph(definitions?: ExportedSubgraph[]): ExportedSubgraph {
  return {
    id: createUuidv4(),
    revision: 0,
    version: 1,
    state: {
      lastGroupId: 0,
      lastNodeId: 0,
      lastLinkId: 0,
      lastRerouteId: 0,
    },
    name: 'Test subgraph',
    inputNode: {
      id: SUBGRAPH_INPUT_ID,
      bounding: [0, 0, 75, 100],
    },
    outputNode: {
      id: SUBGRAPH_OUTPUT_ID,
      bounding: [0, 0, 75, 100],
    },
    nodes: [],
    groups: [],
    definitions: definitions ? { subgraphs: definitions } : undefined,
  }
}
