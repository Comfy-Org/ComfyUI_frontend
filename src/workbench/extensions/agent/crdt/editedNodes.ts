import { linksMap, nodesMap } from '@comfyorg/comfy-multi-player'
import { parseLinkId } from '@comfyorg/graph-model/linkId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import { createNodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import type * as Y from 'yjs'

import { SUBGRAPH_INPUT_ID } from '@/lib/litegraph/src/constants'
import type { LGraph } from '@/lib/litegraph/src/litegraph'

import {
  readSubgraphInteriorLinks,
  readSubgraphInteriorTypes,
} from './agentSubgraphDefinitions'
import type { FrameChanges } from './liveGraphApplier'
import { readDocLink } from './liveGraphApplier'

type LiveInteriorId = (
  definitionId: string,
  documentNodeId: string,
) => NodeId | undefined

/** Nodes that lose an input link in this frame, read before it is applied. */
export function disconnectedNodeIds(
  graph: LGraph,
  doc: Y.Doc,
  links: ReadonlySet<string>,
): NodeId[] {
  const docLinks = linksMap(doc)
  const docNodes = nodesMap(doc)
  return [...links].flatMap((key) => {
    if (docLinks.has(key)) return []
    const id = parseLinkId(key)
    const link = id === undefined ? undefined : graph.links.get(id)
    if (!link || !docNodes.has(String(link.origin_id))) return []
    return [link.target_id]
  })
}

function rootEdits(doc: Y.Doc, changes: FrameChanges): NodeId[] {
  const targets = [...changes.links].flatMap(
    (key) => readDocLink(doc, key)?.target ?? [],
  )
  return [
    ...targets,
    ...changes.resyncNodes.keys(),
    ...changes.widgets.keys(),
    ...changes.nodes.keys(),
  ].map(toNodeId)
}

function interiorEdits(
  doc: Y.Doc,
  changes: FrameChanges,
): (readonly [definitionId: string, documentNodeId: string])[] {
  const nodes = [
    ...(changes.interiorNodeEdits ?? []),
    ...(changes.interiorAdds ?? []),
  ].flatMap(([definitionId, ids]) =>
    [...ids].map((id) => [definitionId, id] as const),
  )
  const disconnected = interiorDisconnects(doc, changes)
  if (!changes.interiorLinkAdds?.size) return [...disconnected, ...nodes]
  const docLinks = readSubgraphInteriorLinks(doc)
  const targets = [...changes.interiorLinkAdds].flatMap(
    ([definitionId, keys]) =>
      [...keys].flatMap((key) => {
        const link = docLinks.get(definitionId)?.get(key)
        return link ? [[definitionId, link.target] as const] : []
      }),
  )
  return [...disconnected, ...targets, ...nodes]
}

function interiorDisconnects(
  doc: Y.Doc,
  { interiorRemovedLinks }: FrameChanges,
): (readonly [definitionId: string, documentNodeId: string])[] {
  if (!interiorRemovedLinks?.size) return []
  const docNodes = readSubgraphInteriorTypes(doc)
  return [...interiorRemovedLinks].flatMap(([definitionId, links]) =>
    links
      .filter(
        ({ origin }) =>
          origin === String(SUBGRAPH_INPUT_ID) ||
          docNodes.get(definitionId)?.has(origin),
      )
      .map(({ target }) => [definitionId, target] as const),
  )
}

/** Nodes on the canvas that a frame deletes, read before it is applied. */
export function deletedNodeLocators(
  graph: LGraph,
  changes: FrameChanges,
  liveInteriorId: LiveInteriorId,
): NodeLocatorId[] {
  const root = [...changes.nodes].flatMap(([key, change]) => {
    const id = toNodeId(key)
    return change === 'delete' && graph.getNodeById(id)
      ? [createNodeLocatorId(null, id)]
      : []
  })
  const interior = [...(changes.interiorDeletes ?? [])].flatMap(
    ([definitionId, ids]) => {
      const subgraph = graph.rootGraph.subgraphs.get(definitionId)
      return [...ids].flatMap((documentNodeId) => {
        const id = liveInteriorId(definitionId, documentNodeId)
        return id !== undefined && subgraph?.getNodeById(id)
          ? [createNodeLocatorId(definitionId, id)]
          : []
      })
    },
  )
  return [...root, ...interior]
}

/** Nodes still on the canvas that a frame edited; added nodes come last, link targets first. */
export function editedNodeLocators({
  graph,
  doc,
  changes,
  disconnected,
  liveInteriorId,
}: {
  graph: LGraph
  doc: Y.Doc
  changes: FrameChanges
  disconnected: readonly NodeId[]
  liveInteriorId: LiveInteriorId
}): NodeLocatorId[] {
  const root = [...disconnected, ...rootEdits(doc, changes)].flatMap((id) =>
    graph.getNodeById(id) ? [createNodeLocatorId(null, id)] : [],
  )
  const interior = interiorEdits(doc, changes).flatMap(
    ([definitionId, documentNodeId]) => {
      const id = liveInteriorId(definitionId, documentNodeId)
      const subgraph = graph.rootGraph.subgraphs.get(definitionId)
      return id !== undefined && subgraph?.getNodeById(id)
        ? [createNodeLocatorId(definitionId, id)]
        : []
    },
  )
  const latestFirst = [...root, ...interior].reverse()
  return [...new Set(latestFirst)].reverse()
}
