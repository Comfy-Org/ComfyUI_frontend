import type { Page } from '@playwright/test'

import type { Position } from '@e2e/fixtures/types'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'

export const legacyCanvasBleed = 8

export async function addLegacyBleedProbe(page: Page): Promise<NodeId> {
  return toNodeId(
    await page.evaluate(() => {
      const LiteGraph = window.LiteGraph!
      const markerHeight = 40
      class BleedProbe extends LiteGraph.LGraphNode {
        constructor(title: string) {
          super(title)
          this.addWidget('text', 'neighbour', '', () => {})
          this.addCustomWidget({
            name: 'marker',
            type: 'bleed_probe',
            value: 0,
            options: {},
            y: 0,
            computeSize: () => [200, markerHeight],
            draw(ctx, _node, _width, y) {
              ctx.fillStyle = '#ff00ff'
              ctx.fillRect(-6, y - 6, 12, 12)
              ctx.fillRect(-32, y + markerHeight - 32, 64, 64)
            },
            mouse(this: { value: number }) {
              this.value++
              return true
            }
          })
          this.addWidget('text', 'below', '', () => {})
        }
      }
      LiteGraph.registerNodeType('test/BleedProbe', BleedProbe)
      const node = LiteGraph.createNode('test/BleedProbe')!
      node.pos = [400, 200]
      window.app!.graph.add(node)
      return String(node.id)
    })
  )
}

export function readBleedProbeMouseCalls(
  page: Page,
  nodeId: NodeId
): Promise<unknown> {
  return page.evaluate(
    (id) =>
      window
        .app!.graph.getNodeById(id)!
        .widgets!.find((widget) => widget.name === 'marker')!.value,
    nodeId
  )
}

export function classicBleedProbeGeometry(
  page: Page,
  nodeId: NodeId
): Promise<{
  region: Position & { width: number; height: number }
  belowControl: Position
  gapAboveBelow: Position
}> {
  return page.evaluate((id) => {
    const app = window.app!
    const insideControlX = 23
    const node = app.graph.getNodeById(id)!
    const below = node.widgets!.find((widget) => widget.name === 'below')!
    const [left, top, width, height] = node.boundingRect
    const [regionX, regionY] = app.canvasPosToClientPos([left - 16, top - 16])
    const [regionRight, regionBottom] = app.canvasPosToClientPos([
      left + width + 16,
      top + height + 16
    ])
    const toClient = (x: number, y: number) => {
      const [clientX, clientY] = app.canvasPosToClientPos([
        node.pos[0] + x,
        node.pos[1] + y
      ])
      return { x: clientX, y: clientY }
    }
    return {
      region: {
        x: regionX,
        y: regionY,
        width: regionRight - regionX,
        height: regionBottom - regionY
      },
      belowControl: toClient(insideControlX, below.y + 2),
      gapAboveBelow: toClient(insideControlX, below.y - 2)
    }
  }, nodeId)
}
