import type { VisualBox } from '@comfyorg/graph-model/arrange/arrange'
import {
  buildSnapIndex,
  resizeEdgesOf,
  snapMove,
  snapResize,
  snapSearchArea,
  thresholdAt,
} from '@comfyorg/graph-model/arrange/snapSolver'
import type {
  SnapAttachment,
  SnapIndex,
  SnapOptions,
  WireAnchor,
} from '@comfyorg/graph-model/arrange/snapSolver'
import type { Positionable } from '@comfyorg/graph-model/interfaces'
import type { LinkId } from '@comfyorg/graph-model/linkId'
import type {
  GestureSnapProvider,
  MoveSnap,
  ResizeSnap,
} from '@comfyorg/litegraph/canvas/gestureSnap'
import { getLinkEndpointPositions } from '@comfyorg/litegraph/canvas/linkGeometry'
import type { LGraph, LGraphCanvas } from '@comfyorg/litegraph/litegraph'
import {
  LGraphGroup,
  LGraphNode,
  LLink,
  Subgraph,
} from '@comfyorg/litegraph/litegraph'
import { containsRect, overlapBounding } from '@comfyorg/litegraph/measure'
import { SubgraphInputNode } from '@comfyorg/litegraph/subgraph/SubgraphInputNode'
import { SubgraphOutputNode } from '@comfyorg/litegraph/subgraph/SubgraphOutputNode'
import { positionableBox, unionBox } from '@comfyorg/litegraph/utils/arrange'
import type {
  Bounds,
  Point2D,
  ReadOnlyRect,
} from '@comfyorg/shared-frontend-utils/geometry'

import { activeGuides } from './smartGuidesState'

export interface SmartGuidesConfig extends SnapOptions {
  distance: number
  enabled: boolean
}

function boxesIn(
  items: Positionable[],
  area: ReadOnlyRect,
  excluded: ReadonlySet<unknown>,
): VisualBox[] {
  return items
    .filter(
      (item) => !excluded.has(item) && overlapBounding(area, item.boundingRect),
    )
    .map(positionableBox)
}

function targetsIn(
  graph: LGraph,
  area: ReadOnlyRect,
  excluded: ReadonlySet<unknown>,
  includeIo = false,
) {
  const targets = boxesIn([...graph.nodes, ...graph.groups], area, excluded)
  if (!includeIo || !(graph instanceof Subgraph)) return targets
  return [
    ...targets,
    ...boxesIn([graph.inputNode, graph.outputNode], area, excluded).map(
      (box) => ({ ...box, horizontalSpacingOnly: true }),
    ),
  ]
}

function toPoint(point: ArrayLike<number>): Point2D {
  return {
    x: point[0],
    y: point[1],
  }
}

function wireAnchor(
  graph: LGraph,
  link: LLink,
  side: 'input' | 'output',
  moving: ReadonlySet<unknown>,
): WireAnchor | undefined {
  const endpoints = getLinkEndpointPositions(graph, link)
  if (!endpoints) return
  const [start, end] = endpoints
  const resolved = link.resolve(graph)
  const [mine, theirs, reroute, far] =
    side === 'input'
      ? [
          end,
          start,
          graph.getReroute(link.parentId),
          resolved.outputNode ?? resolved.subgraphInput?.parent,
        ]
      : [
          start,
          end,
          LLink.getFirstReroute(graph, link),
          resolved.inputNode ?? resolved.subgraphOutput?.parent,
        ]
  const anchor = reroute ?? far
  if (!anchor || moving.has(anchor)) return
  return { mine: toPoint(mine), theirs: toPoint(reroute?.pos ?? theirs) }
}

function linksOf(graph: LGraph, ids: (LinkId | null | undefined)[]) {
  return ids.flatMap((id) => (id == null ? [] : (graph.links.get(id) ?? [])))
}

function wiresOf(
  graph: LGraph,
  node: LGraphNode,
  moving: ReadonlySet<unknown>,
): WireAnchor[] {
  return [
    ...linksOf(
      graph,
      node.inputs.map((input) => input.link),
    ).map((link) => wireAnchor(graph, link, 'input', moving)),
    ...linksOf(
      graph,
      node.outputs.flatMap((output) => output.links ?? []),
    ).map((link) => wireAnchor(graph, link, 'output', moving)),
  ].filter((wire) => wire !== undefined)
}

function ioWiresOf(
  graph: LGraph,
  ioNode: SubgraphInputNode | SubgraphOutputNode,
  moving: ReadonlySet<unknown>,
): WireAnchor[] {
  ioNode.arrange()
  const side = ioNode instanceof SubgraphInputNode ? 'output' : 'input'
  const slots: readonly { linkIds: LinkId[] }[] = ioNode.slots
  return linksOf(
    graph,
    slots.flatMap((slot) => slot.linkIds),
  )
    .map((link) => wireAnchor(graph, link, side, moving))
    .filter((wire) => wire !== undefined)
}

function clearGuides() {
  activeGuides.value = []
}

function moveSnap(
  config: SmartGuidesConfig,
  canvas: LGraphCanvas,
  items: Positionable[],
): MoveSnap | undefined {
  const { graph } = canvas
  const movingItems = items.filter((item) => !item.pinned)
  if (!config.enabled || !graph) return

  const start = unionBox(movingItems)
  if (!start) return
  const moving = new Set<unknown>(movingItems)
  const ioNodes = movingItems.filter(
    (item) =>
      item instanceof SubgraphInputNode || item instanceof SubgraphOutputNode,
  )
  const wires = [
    ...graph.nodes
      .filter((node) => moving.has(node))
      .flatMap((node) => wiresOf(graph, node, moving)),
    ...ioNodes.flatMap((ioNode) => ioWiresOf(graph, ioNode, moving)),
  ]
  const options =
    ioNodes.length > 0
      ? { ...config, edges: false, horizontalSpacingOnly: true }
      : config
  function buildScene(
    graph: LGraph,
    start: VisualBox,
  ): { area: ReadOnlyRect; index: SnapIndex } {
    const area = snapSearchArea(canvas.visible_area)
    return {
      area,
      index: buildSnapIndex(
        targetsIn(graph, area, moving, options.spacing),
        options,
        {
          movingStart: start,
          wires,
        },
      ),
    }
  }
  let scene = buildScene(graph, start)
  let attachment: SnapAttachment = {}

  return {
    offset(raw, { snapToGrid }) {
      if (snapToGrid) {
        attachment = {}
        clearGuides()
        return raw
      }
      if (!containsRect(scene.area, canvas.visible_area)) {
        scene = buildScene(graph, start)
        attachment = {}
      }
      const box = { ...start, x: start.x + raw.x, y: start.y + raw.y }
      const result = snapMove(scene.index, box, {
        threshold: thresholdAt(canvas.ds.scale, config.distance),
        attachment,
      })
      attachment = result.attachment
      activeGuides.value = result.guides
      return { x: result.box.x - start.x, y: result.box.y - start.y }
    },
    stop: clearGuides,
  }
}

function resizeSnap(
  config: SmartGuidesConfig,
  canvas: LGraphCanvas,
  item: Positionable,
): ResizeSnap | undefined {
  const { graph } = canvas
  if (!config.enabled || !graph) return

  const shift = item instanceof LGraphNode ? item.boundingOffset[1] : 0
  const { titleHeight } = positionableBox(item)
  const area = snapSearchArea(canvas.visible_area)
  const excluded = new Set([item])
  const targets = targetsIn(graph, area, excluded)
  const sameKind = boxesIn(
    item instanceof LGraphGroup ? graph.groups : graph.nodes,
    area,
    excluded,
  )
  let index: SnapIndex | undefined
  let attachment: SnapAttachment = {}

  return {
    resize(bounds, corner, { snapToGrid, min }): Bounds {
      if (snapToGrid) {
        attachment = {}
        clearGuides()
        return bounds
      }
      const box = {
        x: bounds.x,
        y: bounds.y - shift,
        width: bounds.width,
        height: bounds.height + shift,
        titleHeight,
      }
      const edges = resizeEdgesOf(corner)
      index ??= buildSnapIndex(
        targets,
        { ...config, spacing: false, wires: false },
        { movingStart: box, resize: { edges, targets: sameKind } },
      )
      const result = snapResize(
        index,
        box,
        edges,
        {
          threshold: thresholdAt(canvas.ds.scale, config.distance),
          attachment,
        },
        { width: min.width, height: min.height + shift },
      )
      attachment = result.attachment
      activeGuides.value = result.guides
      const { x, y, width, height } = result.box
      return { x, y: y + shift, width, height: height - shift }
    },
    stop: clearGuides,
  }
}

/** Snaps drag and resize gestures in both renderers, reading `readConfig` at each gesture start. */
export function createSmartGuidesProvider(
  readConfig: () => SmartGuidesConfig,
): GestureSnapProvider {
  return {
    move: (canvas, items) => moveSnap(readConfig(), canvas, items),
    resize: (canvas, item) => resizeSnap(readConfig(), canvas, item),
  }
}
