import type { LLink, Reroute } from '@comfyorg/graph-model/entityRegistry'

import type { CanvasColour } from '@comfyorg/graph-model/interfaces'
import type {
  PointTuple as Point,
  Point2D as PointObj,
  Bounds,
} from '@comfyorg/shared-frontend-utils/geometry'
import { litegraph } from '@/lib/litegraph/src/litegraphInstance'
import {
  LinkDirection,
  LinkMarkerShape,
  LinkRenderType,
} from '@comfyorg/graph-model/globalEnums'
import { CanvasPathRenderer } from '@/renderer/core/canvas/pathRenderer'
import type {
  ArrowShape,
  Direction,
  LinkRenderData,
  RenderContext as PathRenderContext,
  RenderMode,
} from '@/renderer/core/canvas/pathRenderer'
import { setLinkPolyline } from '@/renderer/core/canvas/linkPolylines'
import { layoutStore } from '@/renderer/core/layout/store/layoutStore'

export interface LinkRenderContext {
  renderMode: LinkRenderType
  connectionWidth: number
  renderBorder: boolean
  lowQuality: boolean
  highQualityRender: boolean
  scale: number
  linkMarkerShape: LinkMarkerShape
  renderConnectionArrows: boolean

  highlightedLinks: Set<string | number>

  defaultLinkColor: CanvasColour
  linkTypeColors: Record<string, CanvasColour>

  disabledPattern?: CanvasPattern | null
}

const LITEGRAPH_MIN_SCALE_FOR_LINK_ARROWS = 0.6

export class LitegraphLinkAdapter {
  private readonly pathRenderer = new CanvasPathRenderer()
  private readonly pathContexts = new WeakMap<
    LinkRenderContext,
    PathRenderContext
  >()

  constructor(public readonly enableLayoutStoreWrites = true) {}

  private pathRenderContextFor(
    context: LinkRenderContext,
    skipBorder: boolean,
  ): PathRenderContext {
    const cached = this.pathContexts.get(context)
    const pathContext = cached ?? this.convertToPathRenderContext(context)
    if (!cached) this.pathContexts.set(context, pathContext)

    pathContext.style.borderWidth =
      !skipBorder && context.renderBorder ? 4 : undefined
    pathContext.style.chalk = litegraph().linkStyle === 'chalk'
    pathContext.animation = { time: litegraph().getTime() * 0.001 }
    return pathContext
  }

  private convertDirection(dir: LinkDirection): Direction {
    switch (dir) {
      case LinkDirection.LEFT:
        return 'left'
      case LinkDirection.RIGHT:
        return 'right'
      case LinkDirection.UP:
        return 'up'
      case LinkDirection.DOWN:
        return 'down'
      case LinkDirection.CENTER:
      case LinkDirection.NONE:
        return 'none'
      default:
        return 'right'
    }
  }

  private convertToPathRenderContext(
    context: LinkRenderContext,
  ): PathRenderContext {
    const shouldShowArrows =
      context.scale >= LITEGRAPH_MIN_SCALE_FOR_LINK_ARROWS &&
      context.highQualityRender &&
      context.renderConnectionArrows

    const shouldShowCenterMarker =
      context.linkMarkerShape !== LinkMarkerShape.None

    return {
      style: {
        mode: this.convertRenderMode(context.renderMode),
        connectionWidth: context.connectionWidth,
        borderWidth: context.renderBorder ? 4 : undefined,
        arrowShape: this.convertArrowShape(context.linkMarkerShape),
        showArrows: shouldShowArrows,
        lowQuality: context.lowQuality,
        showCenterMarker: shouldShowCenterMarker,
        centerMarkerShape:
          context.linkMarkerShape === LinkMarkerShape.Arrow
            ? 'arrow'
            : 'circle',
        highQuality: context.highQualityRender,
      },
      colors: {
        default: String(context.defaultLinkColor),
        byType: this.convertColorMap(context.linkTypeColors),
        highlighted: '#FFF',
      },
      patterns: {
        disabled: context.disabledPattern,
      },
      animation: {
        time: litegraph().getTime() * 0.001,
      },
      scale: context.scale,
      highlightedIds: new Set(Array.from(context.highlightedLinks).map(String)),
    }
  }

  private convertRenderMode(mode: LinkRenderType): RenderMode {
    switch (mode) {
      case LinkRenderType.LINEAR_LINK:
        return 'linear'
      case LinkRenderType.STRAIGHT_LINK:
        return 'straight'
      case LinkRenderType.SPLINE_LINK:
      default:
        return 'spline'
    }
  }

  private convertArrowShape(shape: LinkMarkerShape): ArrowShape {
    switch (shape) {
      case LinkMarkerShape.Circle:
        return 'circle'
      case LinkMarkerShape.Arrow:
      default:
        return 'triangle'
    }
  }

  private convertColorMap(
    colors: Record<string, CanvasColour>,
  ): Record<string, string> {
    const result: Record<string, string> = {}
    for (const [key, value] of Object.entries(colors)) {
      result[key] = String(value)
    }
    return result
  }

  private applySplineOffset(
    point: PointObj,
    direction: LinkDirection,
    distance: number,
  ): void {
    switch (direction) {
      case LinkDirection.LEFT:
        point.x -= distance
        break
      case LinkDirection.RIGHT:
        point.x += distance
        break
      case LinkDirection.UP:
        point.y -= distance
        break
      case LinkDirection.DOWN:
        point.y += distance
        break
      case LinkDirection.CENTER:
      case LinkDirection.NONE:
        break
    }
  }

  renderLinkDirect(
    ctx: CanvasRenderingContext2D,
    a: Readonly<Point>,
    b: Readonly<Point>,
    link: LLink | null,
    skip_border: boolean,
    flow: number | boolean | null,
    color: CanvasColour | null,
    start_dir: LinkDirection,
    end_dir: LinkDirection,
    context: LinkRenderContext,
    extras: {
      reroute?: Reroute
      startControl?: Readonly<Point>
      endControl?: Readonly<Point>
      num_sublines?: number
      disabled?: boolean
    } = {},
  ): void {
    const startDir = start_dir || LinkDirection.RIGHT
    const endDir = end_dir || LinkDirection.LEFT

    const flowBool = flow === true || (typeof flow === 'number' && flow > 0)

    const linkData: LinkRenderData = {
      id: link ? String(link.id) : 'temp',
      startPoint: { x: a[0], y: a[1] },
      endPoint: { x: b[0], y: b[1] },
      startDirection: this.convertDirection(startDir),
      endDirection: this.convertDirection(endDir),
      color: color !== null ? String(color) : undefined,
      type: link?.type !== undefined ? String(link.type) : undefined,
      flow: flowBool,
      disabled: extras.disabled || false,
    }

    if (context.renderMode === LinkRenderType.SPLINE_LINK) {
      const hasStartCtrl = !!extras.startControl
      const hasEndCtrl = !!extras.endControl

      const dist = Math.sqrt(
        (b[0] - a[0]) * (b[0] - a[0]) + (b[1] - a[1]) * (b[1] - a[1]),
      )
      const factor = 0.25

      const cps: PointObj[] = []

      if (hasStartCtrl && hasEndCtrl) {
        cps.push(
          {
            x: a[0] + (extras.startControl![0] || 0),
            y: a[1] + (extras.startControl![1] || 0),
          },
          {
            x: b[0] + (extras.endControl![0] || 0),
            y: b[1] + (extras.endControl![1] || 0),
          },
        )
        linkData.controlPoints = cps
      } else if (hasStartCtrl && !hasEndCtrl) {
        const start = {
          x: a[0] + (extras.startControl![0] || 0),
          y: a[1] + (extras.startControl![1] || 0),
        }
        const end = { x: b[0], y: b[1] }
        this.applySplineOffset(end, endDir, dist * factor)
        cps.push(start, end)
        linkData.controlPoints = cps
      } else if (!hasStartCtrl && hasEndCtrl) {
        const start = { x: a[0], y: a[1] }
        this.applySplineOffset(start, startDir, dist * factor)
        const end = {
          x: b[0] + (extras.endControl![0] || 0),
          y: b[1] + (extras.endControl![1] || 0),
        }
        cps.push(start, end)
        linkData.controlPoints = cps
      } else {
        const start = { x: a[0], y: a[1] }
        const end = { x: b[0], y: b[1] }
        this.applySplineOffset(start, startDir, dist * factor)
        this.applySplineOffset(end, endDir, dist * factor)
        cps.push(start, end)
        linkData.controlPoints = cps
      }
    }

    const pathContext = this.pathRenderContextFor(context, skip_border)

    const path = this.pathRenderer.drawLink(ctx, linkData, pathContext)

    const linkSegment = extras.reroute ?? link
    if (linkSegment) {
      linkSegment.path = path
      setLinkPolyline(linkSegment, () =>
        this.pathRenderer.polylineOf(linkData, pathContext.style.mode),
      )

      if (linkData.centerPos) {
        linkSegment._pos[0] = linkData.centerPos.x
        linkSegment._pos[1] = linkData.centerPos.y

        if (linkData.centerAngle !== undefined) {
          linkSegment._centreAngle = linkData.centerAngle
        }
      }

      if (this.enableLayoutStoreWrites && link && link.id !== -1) {
        const bounds = this.calculateLinkBounds(
          [linkData.startPoint.x, linkData.startPoint.y] as Readonly<Point>,
          [linkData.endPoint.x, linkData.endPoint.y] as Readonly<Point>,
          linkData,
        )
        const centerPos = linkData.centerPos || {
          x: (linkData.startPoint.x + linkData.endPoint.x) / 2,
          y: (linkData.startPoint.y + linkData.endPoint.y) / 2,
        }

        if (!extras.reroute) {
          layoutStore.updateLinkLayout(link.id, {
            id: link.id,
            path: path,
            bounds: bounds,
            centerPos: centerPos,
            sourceNodeId: link.origin_id,
            targetNodeId: link.target_id,
            sourceSlot: link.origin_slot,
            targetSlot: link.target_slot,
          })
        }

        const rerouteId = extras.reroute ? extras.reroute.id : null
        layoutStore.updateLinkSegmentLayout(link.id, rerouteId, {
          path: path,
          bounds: bounds,
          centerPos: centerPos,
        })
      }
    }
  }

  renderDraggingLink(
    ctx: CanvasRenderingContext2D,
    from: Readonly<Point>,
    to: Readonly<Point>,
    color: CanvasColour,
    startDir: LinkDirection,
    endDir: LinkDirection,
    context: LinkRenderContext,
  ): void {
    this.renderLinkDirect(
      ctx,
      from,
      to,
      null,
      false,
      null,
      color,
      startDir,
      endDir,
      {
        ...context,
        linkMarkerShape: LinkMarkerShape.None,
      },
      {
        disabled: false,
      },
    )
  }

  private calculateLinkBounds(
    startPos: Readonly<Point>,
    endPos: Readonly<Point>,
    linkData: LinkRenderData,
  ): Bounds {
    let minX = Math.min(startPos[0], endPos[0])
    let maxX = Math.max(startPos[0], endPos[0])
    let minY = Math.min(startPos[1], endPos[1])
    let maxY = Math.max(startPos[1], endPos[1])

    if (linkData.controlPoints) {
      for (const cp of linkData.controlPoints) {
        minX = Math.min(minX, cp.x)
        maxX = Math.max(maxX, cp.x)
        minY = Math.min(minY, cp.y)
        maxY = Math.max(maxY, cp.y)
      }
    }

    const lineWidthAndHitTolerancePadding = 20

    return {
      x: minX - lineWidthAndHitTolerancePadding,
      y: minY - lineWidthAndHitTolerancePadding,
      width: maxX - minX + 2 * lineWidthAndHitTolerancePadding,
      height: maxY - minY + 2 * lineWidthAndHitTolerancePadding,
    }
  }
}
