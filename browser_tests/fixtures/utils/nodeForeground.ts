import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'

export const FOREGROUND_MARKER = '255,0,0,255'
export const CLEAR_PIXEL = '0,0,0,0'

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

/** Reads the overlay canvas pixel at a node's corner or center as `r,g,b,a`. */
export function overlayPixelAt(
  comfyPage: ComfyPage,
  nodeId: NodeId,
  where: 'corner' | 'center',
) {
  return comfyPage.page.evaluate(
    ({ nodeId, where }) => {
      const canvas = window.app!.canvas
      const overlay = canvas.overlayCanvas!
      const node = canvas.graph!.getNodeById(nodeId)!
      const graphPoint: [number, number] =
        where === 'corner'
          ? [node.pos[0] + 10, node.pos[1] + 10]
          : [node.pos[0] + node.size[0] / 2, node.pos[1] + node.size[1] / 2]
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
