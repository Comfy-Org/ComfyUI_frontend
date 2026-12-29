import type {
  ExportedSubgraph,
  SerialisableLLink,
} from '@comfyorg/graph-model/serialisation'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'

const DEFINITION_ID = '4d3f5a6e-0b1c-4d2e-9f80-1a2b3c4d5e6f'

export const NESTED_OUTER_ID = '7f1e2d3c-4b5a-4968-8778-6a5b4c3d2e1f'
export const NESTED_INNER_ID = '2a3b4c5d-6e7f-4081-9293-a4b5c6d7e8f9'

/**
 * A blueprint as `useSubgraphStore().getBlueprint()` hands it to
 * `addNodeOnGraph`: one host node typed by a fresh definition wrapping a
 * CLIPTextEncode. `promoteText` exposes the interior text widget on the host.
 */
export function agentHumanAddBlueprint(
  promoteText: boolean,
): ComfyWorkflowJSON {
  return {
    last_node_id: 2,
    last_link_id: 0,
    nodes: [
      {
        id: 2,
        type: DEFINITION_ID,
        title: 'prompt blueprint',
        pos: [0, 0],
        size: [300, 120],
        flags: {},
        order: 0,
        mode: 0,
        inputs: [],
        outputs: [{ name: 'CONDITIONING', type: 'CONDITIONING', links: null }],
        properties: { proxyWidgets: promoteText ? [['1', 'text']] : [] },
        widgets_values: promoteText ? ['a pasted prompt'] : [],
      },
    ],
    links: [],
    groups: [],
    config: {},
    extra: {},
    version: 0.4,
    definitions: {
      subgraphs: [
        {
          id: DEFINITION_ID,
          version: 1,
          revision: 0,
          state: {
            lastGroupId: 0,
            lastNodeId: 1,
            lastLinkId: 1,
            lastRerouteId: 0,
          },
          config: {},
          name: 'prompt blueprint',
          inputNode: { id: -10, bounding: [0, 0, 120, 60] },
          outputNode: { id: -20, bounding: [700, 0, 120, 60] },
          inputs: [],
          outputs: [
            {
              id: '9c8b7a6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d',
              name: 'CONDITIONING',
              type: 'CONDITIONING',
              linkIds: [1],
              pos: [724, 24],
            },
          ],
          widgets: [],
          nodes: [
            {
              id: 1,
              type: 'CLIPTextEncode',
              pos: [200, 0],
              size: [400, 200],
              flags: {},
              order: 0,
              mode: 0,
              inputs: [
                { name: 'clip', type: 'CLIP', link: null },
                {
                  name: 'text',
                  type: 'STRING',
                  widget: { name: 'text' },
                  link: null,
                },
              ],
              outputs: [
                { name: 'CONDITIONING', type: 'CONDITIONING', links: [1] },
              ],
              properties: {},
              widgets_values: ['a pasted prompt'],
            },
          ],
          groups: [],
          links: [
            {
              id: 1,
              origin_id: 1,
              origin_slot: 0,
              target_id: -20,
              target_slot: 0,
              type: 'CONDITIONING',
            },
          ],
          extra: {},
        },
      ],
    },
  }
}

export function agentNestedSubgraphDefinition(): ExportedSubgraph {
  return {
    id: NESTED_OUTER_ID,
    version: 1,
    revision: 0,
    state: {
      lastGroupId: 0,
      lastNodeId: 1,
      lastLinkId: 1,
      lastRerouteId: 0,
    },
    config: {},
    name: 'nested definition',
    inputNode: { id: -10, bounding: [0, 0, 120, 60] },
    outputNode: { id: -20, bounding: [700, 0, 120, 60] },
    inputs: [],
    outputs: [
      {
        id: 'b1c2d3e4-f5a6-4708-9819-2a3b4c5d6e7f',
        name: 'CONDITIONING',
        type: 'CONDITIONING',
        linkIds: [1],
        pos: [724, 24],
      },
    ],
    widgets: [],
    nodes: [
      {
        id: 1,
        type: NESTED_INNER_ID,
        title: 'inner prompt',
        pos: [200, 0],
        size: [300, 120],
        flags: {},
        order: 0,
        mode: 0,
        inputs: [],
        outputs: [{ name: 'CONDITIONING', type: 'CONDITIONING', links: [1] }],
        properties: { proxyWidgets: [] },
        widgets_values: [],
      },
    ],
    groups: [],
    links: [
      {
        id: 1,
        origin_id: 1,
        origin_slot: 0,
        target_id: -20,
        target_slot: 0,
        type: 'CONDITIONING',
      },
    ],
    extra: {},
    definitions: {
      subgraphs: [
        {
          id: NESTED_INNER_ID,
          version: 1,
          revision: 0,
          state: {
            lastGroupId: 0,
            lastNodeId: 1,
            lastLinkId: 1,
            lastRerouteId: 0,
          },
          config: {},
          name: 'inner prompt',
          inputNode: { id: -10, bounding: [0, 0, 120, 60] },
          outputNode: { id: -20, bounding: [700, 0, 120, 60] },
          inputs: [],
          outputs: [
            {
              id: 'c3d4e5f6-a7b8-4910-8a1b-2c3d4e5f6a7b',
              name: 'CONDITIONING',
              type: 'CONDITIONING',
              linkIds: [1],
              pos: [724, 24],
            },
          ],
          widgets: [],
          nodes: [
            {
              id: 1,
              type: 'CLIPTextEncode',
              pos: [200, 0],
              size: [400, 200],
              flags: {},
              order: 0,
              mode: 0,
              inputs: [
                { name: 'clip', type: 'CLIP', link: null },
                {
                  name: 'text',
                  type: 'STRING',
                  widget: { name: 'text' },
                  link: null,
                },
              ],
              outputs: [
                { name: 'CONDITIONING', type: 'CONDITIONING', links: [1] },
              ],
              properties: {},
              widgets_values: ['a nested prompt'],
            },
          ],
          groups: [],
          links: [
            {
              id: 1,
              origin_id: 1,
              origin_slot: 0,
              target_id: -20,
              target_slot: 0,
              type: 'CONDITIONING',
            },
          ],
          extra: {},
        },
      ],
    },
  }
}

type LinkTuple = [
  SerialisableLLink['id'],
  SerialisableLLink['origin_id'],
  SerialisableLLink['origin_slot'],
  SerialisableLLink['target_id'],
  SerialisableLLink['target_slot'],
  SerialisableLLink['type'],
]

type IoNodeKey = 'inputNode' | 'outputNode'

/** A definition as the Agent may write it: either IO node can be absent. */
export type SparseIoSubgraph = Omit<ExportedSubgraph, IoNodeKey> &
  Partial<Pick<ExportedSubgraph, IoNodeKey>>

export type TupleLinkSubgraph = Omit<
  ExportedSubgraph,
  'links' | 'definitions'
> & {
  links?: LinkTuple[]
  definitions?: { subgraphs?: TupleLinkSubgraph[] }
}

function withTupleLinks(definition: ExportedSubgraph): TupleLinkSubgraph {
  return {
    ...definition,
    links: definition.links?.map((link) => [
      link.id,
      link.origin_id,
      link.origin_slot,
      link.target_id,
      link.target_slot,
      link.type,
    ]),
    definitions: definition.definitions && {
      subgraphs: definition.definitions.subgraphs?.map(withTupleLinks),
    },
  }
}

/** The nested definition with every interior link in tuple form. */
export function agentTupleLinkNestedSubgraphDefinition(): TupleLinkSubgraph {
  return withTupleLinks(agentNestedSubgraphDefinition())
}
