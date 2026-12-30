import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'

export const FOREGROUND_MARKER = '255,0,0,255'
export const CLEAR_PIXEL = '0,0,0,0'
export const SECOND_MARKER = '0,0,255,255'

export async function nodeIdOfType(comfyPage: ComfyPage, type: string) {
  const [ref] = await comfyPage.nodeOps.getNodeRefsByType(type)
  return ref.id
}

/** Makes `painter` draw a red square in its own corner and over the center of `target`. */
export function paintMarkers(
  comfyPage: ComfyPage,
  painter: NodeId,
  target: NodeId,
) {
  return comfyPage.page.evaluate(
    ({ painter, target }) => {
      const graph = window.app!.graph
      const node = graph.getNodeById(painter)!
      const other = graph.getNodeById(target)!
      node.onDrawForeground = (ctx) => {
        ctx.fillStyle = '#f00'
        ctx.fillRect(0, 0, 20, 20)
        ctx.fillRect(
          other.pos[0] - node.pos[0] + other.size[0] / 2 - 10,
          other.pos[1] - node.pos[1] + other.size[1] / 2 - 10,
          20,
          20,
        )
      }
      window.app!.canvas.setDirty(true, true)
    },
    { painter, target },
  )
}

/** Makes `painter` fill a rectangle, red unless `color` is given, 20 units larger than `target`'s whole Vue frame, title included. */
export function paintCovering(
  comfyPage: ComfyPage,
  painter: NodeId,
  target: NodeId,
  color = '#f00',
) {
  return comfyPage.page.evaluate(
    ({ painter, target, color }) => {
      const graph = window.app!.graph
      const node = graph.getNodeById(painter)!
      const other = graph.getNodeById(target)!
      const titleHeight = window.LiteGraph!.NODE_TITLE_HEIGHT
      node.onDrawForeground = (ctx) => {
        ctx.fillStyle = color
        ctx.fillRect(
          other.pos[0] - node.pos[0] - 20,
          other.pos[1] - node.pos[1] - titleHeight - 20,
          other.size[0] + 40,
          other.size[1] + titleHeight + 40,
        )
      }
      window.app!.canvas.setDirty(true, true)
    },
    { painter, target, color },
  )
}

/**
 * Reads the overlay canvas pixel at a point of a node as `r,g,b,a`: inside its body corner or center,
 * one unit inside the top-left corner of its Vue frame, the middle of its title band, ten units left of its body,
 * five units below the top of its frame or ten units left of that, one unit above its body,
 * or a tenth of the way into its expanded frame from the top-left corner.
 */
export function overlayPixelAt(
  comfyPage: ComfyPage,
  nodeId: NodeId,
  where:
    | 'corner'
    | 'center'
    | 'frameCorner'
    | 'titleBand'
    | 'beside'
    | 'frameTop'
    | 'besideFrameTop'
    | 'underCollapsedHeader'
    | 'frameInset',
) {
  return comfyPage.page.evaluate(
    ({ nodeId, where }) => {
      const canvas = window.app!.canvas
      const overlay = canvas.overlayCanvas!
      const node = canvas.graph!.getNodeById(nodeId)!
      const titleHeight = window.LiteGraph!.NODE_TITLE_HEIGHT
      const points: Record<typeof where, [number, number]> = {
        corner: [node.pos[0] + 10, node.pos[1] + 10],
        center: [
          node.pos[0] + node.size[0] / 2,
          node.pos[1] + node.size[1] / 2,
        ],
        frameCorner: [node.pos[0] + 1, node.pos[1] - titleHeight + 1],
        titleBand: [
          node.pos[0] + node.size[0] / 2,
          node.pos[1] - titleHeight / 2,
        ],
        beside: [node.pos[0] - 10, node.pos[1] + node.size[1] / 2],
        frameTop: [node.pos[0] + 20, node.pos[1] - titleHeight + 5],
        besideFrameTop: [node.pos[0] - 10, node.pos[1] - titleHeight + 5],
        underCollapsedHeader: [node.pos[0] + 10, node.pos[1] - 1],
        frameInset: [
          node.pos[0] + node.size[0] / 10,
          node.pos[1] - titleHeight + (node.size[1] + titleHeight) / 10,
        ],
      }
      const graphPoint = points[where]
      const [x, y] = canvas.ds.convertOffsetToCanvas(graphPoint)
      const scale = overlay.width / overlay.clientWidth
      const { data } = overlay
        .getContext('2d')!
        .getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1)
      return Array.from(data).join(',')
    },
    { nodeId, where },
  )
}

/** Reads the composited page pixel at a node's corner as `r,g,b,a`, after the browser stacks the overlay with Vue nodes. */
export async function screenPixelAt(comfyPage: ComfyPage, nodeId: NodeId) {
  const clip = await comfyPage.page.evaluate((nodeId) => {
    const canvas = window.app!.canvas
    const node = canvas.graph!.getNodeById(nodeId)!
    const [x, y] = canvas.ds.convertOffsetToCanvas([
      node.pos[0] + 10,
      node.pos[1] + 10,
    ])
    const bounds = canvas.canvas.getBoundingClientRect()
    return { x: bounds.left + x, y: bounds.top + y, width: 1, height: 1 }
  }, nodeId)
  const png = await comfyPage.page.screenshot({ clip })
  return comfyPage.page.evaluate(async (base64) => {
    const image = await createImageBitmap(
      await (await fetch(`data:image/png;base64,${base64}`)).blob(),
    )
    const ctx = new OffscreenCanvas(1, 1).getContext('2d')!
    ctx.drawImage(image, 0, 0)
    return Array.from(ctx.getImageData(0, 0, 1, 1).data).join(',')
  }, png.toString('base64'))
}
