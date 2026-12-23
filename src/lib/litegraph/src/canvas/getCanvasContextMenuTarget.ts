import type {
  LGraphCanvas,
  LGraphGroup,
} from '@comfyorg/graph-model/entityRegistry'
import {
  LinkMarkerShape,
  LinkRenderType,
} from '@comfyorg/graph-model/globalEnums'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import type { LinkSegment } from '@comfyorg/graph-model/interfaces'

import { LLink } from '@/lib/litegraph/src/LLink'
import { isInRectangle } from '@/lib/litegraph/src/measure'
import { Reroute } from '@/lib/litegraph/src/Reroute'
import { useLinkPresentationStore } from '@/stores/linkPresentationStore'

import { findRerouteAtPoint } from './hitTesting'
import {
  queryHiddenLinkBadgeAtPoint,
  queryHiddenLinkStackAtPoint,
} from './linkBadgeRenderer'
import { getVisibleRerouteLink } from './linkVisibility'

interface CanvasContextMenuTarget {
  reroute?: Reroute
  linkSegment?: LinkSegment
  link?: LLink
  stack?: ReturnType<typeof queryHiddenLinkStackAtPoint>
  group?: LGraphGroup
}

function queryVisibleLinkCenterAtPoint(
  canvas: LGraphCanvas,
  x: number,
  y: number,
): { segment: LinkSegment; link?: LLink } | undefined {
  const { graph } = canvas
  if (!graph || canvas.linkMarkerShape === LinkMarkerShape.None) return
  const scope = graphScopeOf(graph)
  const presentationStore = useLinkPresentationStore()
  const isHidden = (link: LLink) =>
    presentationStore.getPresentation(scope, link.id)?.hidden === true

  for (const segment of canvas.renderedPaths) {
    const [cx, cy] = segment._pos
    if (!isInRectangle(x, y, cx - 4, cy - 4, 8, 8)) continue
    if (segment instanceof LLink) {
      if (!isHidden(segment)) return { segment, link: segment }
      continue
    }
    if (segment instanceof Reroute) {
      const link = getVisibleRerouteLink(graph, segment)
      if (link) return { segment, link }
    }
  }
}

export function getCanvasContextMenuTarget(
  canvas: LGraphCanvas,
  canvasX: number,
  canvasY: number,
): CanvasContextMenuTarget {
  const { graph } = canvas
  if (!graph) return {}
  const group = graph.getGroupOnPos(canvasX, canvasY)
  if (canvas.links_render_mode === LinkRenderType.HIDDEN_LINK) return { group }

  const reroute = findRerouteAtPoint(
    graph,
    canvasX,
    canvasY,
    canvas._visibleReroutes,
    canvas.renderedPaths,
  )
  if (reroute) return { reroute, group }

  const stack = queryHiddenLinkStackAtPoint(canvas, graph, canvasX, canvasY)
  if (stack) return { stack, group }

  const badgeLink = queryHiddenLinkBadgeAtPoint(canvas, graph, canvasX, canvasY)
  if (badgeLink) return { link: badgeLink, group }

  const hit = queryVisibleLinkCenterAtPoint(canvas, canvasX, canvasY)
  if (hit) return { linkSegment: hit.segment, link: hit.link, group }

  return { group }
}
