import type { LGraphCanvas } from '@/lib/litegraph/src/LGraphCanvas'
import { litegraph } from '@/lib/litegraph/src/litegraphInstance'
import { twinkleStep } from '@/renderer/core/canvas/linkLights'
import type { LinkLights } from '@/renderer/core/canvas/linkLights'

interface ShownLights {
  lights: LinkLights
  revision: number
  step: number
}

function cutOutCanvasDrawnNodes(
  ctx: CanvasRenderingContext2D,
  canvas: LGraphCanvas
): void {
  ctx.globalCompositeOperation = 'destination-out'
  ctx.globalAlpha = litegraph().nodeOpacity
  ctx.beginPath()
  for (const node of canvas.visible_nodes) {
    const [x, y, width, height] = node.boundingRect
    ctx.roundRect(x, y, width, height, litegraph().ROUND_RADIUS)
  }
  ctx.fill()
}

function paintLayer(
  layer: HTMLCanvasElement,
  canvas: LGraphCanvas,
  lights: LinkLights,
  step: number
): void {
  const ctx = layer.getContext('2d')
  if (!ctx) return
  const { width, height } = canvas.canvas
  if (layer.width !== width || layer.height !== height) {
    layer.width = width
    layer.height = height
  }
  ctx.save()
  ctx.clearRect(0, 0, width, height)
  ctx.setTransform(canvas.dpr, 0, 0, canvas.dpr, 0, 0)
  canvas.ds.toCanvasContext(ctx)
  ctx.globalAlpha = canvas.editor_alpha
  lights.paint(ctx, step)
  if (!litegraph().vueNodesMode) cutOutCanvasDrawnNodes(ctx, canvas)
  ctx.restore()
}

/**
 * Shows the link lights of `canvas` on `layer`, a canvas element laid directly over the graph canvas.
 * Call `beforeDraw` and `afterDraw` around each frame; the layer repaints only when its picture changes.
 */
export function linkLightsLayer(
  layer: HTMLCanvasElement,
  canvas: LGraphCanvas
) {
  let shown: ShownLights | undefined
  let nodesRedrawn = false
  return {
    beforeDraw(): void {
      nodesRedrawn = !litegraph().vueNodesMode && canvas.dirty_canvas
    },
    afterDraw(): void {
      const lights = canvas.linkRenderer?.lights
      if (!lights) return
      const { revision } = lights
      const step = twinkleStep(litegraph().getTime() * 0.001)
      if (
        !nodesRedrawn &&
        shown?.lights === lights &&
        shown.revision === revision &&
        shown.step === step
      )
        return
      shown = { lights, revision, step }
      paintLayer(layer, canvas, lights, step)
    }
  }
}
