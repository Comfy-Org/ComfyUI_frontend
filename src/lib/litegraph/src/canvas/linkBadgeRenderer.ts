import type { LGraph, LLink } from '@comfyorg/graph-model/entityRegistry'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'

import {
  getUnshownOutputNames,
  isUnboundGetter,
} from '@/core/graph/namedOutputs/namedOutputs'
import {
  isSubgraphInputNode,
  sourceSlots,
} from '@/lib/litegraph/src/subgraph/linkEndNodes'
import { slotTypeKey } from '@/lib/litegraph/src/utils/type'
import { useLinkPresentationStore } from '@/stores/linkPresentationStore'

import type { HiddenLinkBadge } from './linkBadges'
import {
  layoutHiddenLinkBadges,
  queryLinkBadgeAtPoint,
  queryLinkBadgeHitAtPoint,
} from './linkBadges'
import type { LinkConnector } from './LinkConnector'
import { getLinkEndpointPositions, sourceSocketPosition } from './linkGeometry'

export function queryHiddenLinkBadgeAtPoint(
  host: object,
  graph: LGraph,
  x: number,
  y: number,
): LLink | undefined {
  const linkId = queryLinkBadgeAtPoint(host, x, y)
  if (linkId === undefined) return
  const link = graph.getLink(linkId)
  if (
    link &&
    useLinkPresentationStore().getPresentation(graphScopeOf(graph), link.id)
      ?.hidden
  ) {
    return link
  }
}

export function queryHiddenLinkStackAtPoint(
  host: object,
  graph: LGraph,
  x: number,
  y: number,
): { stackKey: string; links: LLink[] } | undefined {
  const hit = queryLinkBadgeHitAtPoint(host, x, y)
  if (!hit?.stackKey) return
  const scope = graphScopeOf(graph)
  const presentationStore = useLinkPresentationStore()
  const links = hit.linkIds
    .map((linkId) => graph.getLink(linkId))
    .filter(
      (link): link is LLink =>
        !!link && !!presentationStore.getPresentation(scope, link.id)?.hidden,
    )
  if (links.length) return { stackKey: hit.stackKey, links }
}

/** Starts dragging the links of an output-side badge to another output; false when their output is gone. */
export function moveBadgeLinks(
  connector: LinkConnector,
  graph: LGraph,
  links: readonly LLink[],
): boolean {
  const [{ origin_id, origin_slot }] = links
  const node = graph.getNodeById(origin_id)
  const output = node?.outputs[origin_slot]
  if (!node || !output) return false
  connector.moveOutputLink(
    graph,
    node,
    output,
    links.map(({ id }) => id),
  )
  return true
}

export function layoutGraphLinkBadges(
  host: object,
  ctx: CanvasRenderingContext2D,
  graph: LGraph,
  linkTypeColors: Readonly<Record<string | number, string>>,
  defaultLinkColor: string,
): ReturnType<typeof layoutHiddenLinkBadges> {
  const scope = graphScopeOf(graph)
  const presentationStore = useLinkPresentationStore()
  const hiddenLinks: HiddenLinkBadge[] = []
  for (const linkId of presentationStore.graphHiddenLinkIds(scope)) {
    const link = graph.getLink(linkId)
    if (!link) continue
    const endpoints = getLinkEndpointPositions(graph, link)
    const presentation = presentationStore.getPresentation(scope, link.id)
    if (!endpoints || !presentation) continue

    hiddenLinks.push({
      link,
      presentation,
      startPos: endpoints[0],
      endPos: endpoints[1],
      color:
        (typeof link.color === 'string' && link.color) ||
        linkTypeColors[slotTypeKey(link.type)] ||
        defaultLinkColor,
      unbound: isUnboundGetter(graph, link, presentation),
    })
  }
  const nameTags = getUnshownOutputNames(graph).flatMap(
    ({ node, slot, label }) => {
      if (!isSubgraphInputNode(node) && node.flags.collapsed) return []
      return [
        {
          nodeId: node.id,
          slot,
          label,
          socket: sourceSocketPosition(node, slot),
          color:
            linkTypeColors[slotTypeKey(sourceSlots(node)[slot].type)] ||
            defaultLinkColor,
        },
      ]
    },
  )
  return layoutHiddenLinkBadges(
    host,
    ctx,
    hiddenLinks,
    scope.owningGraphId,
    nameTags,
  )
}
