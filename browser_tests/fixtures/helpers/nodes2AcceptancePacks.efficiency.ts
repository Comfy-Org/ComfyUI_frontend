import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { comfyExpect as expect } from '@e2e/fixtures/ComfyPage'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import type { ClientRect } from '@e2e/fixtures/helpers/nodes2AcceptancePacks'
import { GREEN, countColour } from '@e2e/fixtures/helpers/nodes2AcceptancePacks'

export const KSAMPLER = 'KSampler (Efficient)'

export const SEED_BUTTON = '🎲 Randomize / ♻️ Last Queued Seed'

export async function visibleLoraNameRows(
  comfyPage: ComfyPage,
  nodeId: NodeId
) {
  if (comfyPage.isVueNodes)
    return comfyPage.vueNodes
      .getNodeLocator(nodeId)
      .locator('[data-widget-name^="lora_name_"]:visible')
      .count()
  return comfyPage.page.evaluate(
    (id) =>
      window
        .app!.graph.getNodeById(id)!
        .widgets!.filter(
          (w) =>
            w.name.startsWith('lora_name_') &&
            !w.type.startsWith('tschide') &&
            !w.hidden
        ).length,
    nodeId
  )
}

export async function setLoraCount(
  comfyPage: ComfyPage,
  nodeId: NodeId,
  count: number
) {
  await comfyPage.page.evaluate(
    ({ id, count }) => {
      const node = window.app!.graph.getNodeById(id)!
      node.widgets!.find((w) => w.name === 'lora_count')!.value = count
      window.app!.canvas.setDirty(true, true)
    },
    { id: nodeId, count }
  )
}

export const PREVIEW_NAME = 'n2a_eff_preview.png'

const SENT_IMAGE_PIXELS = (128 * 128) / 2

async function visibleOnCanvas(
  comfyPage: ComfyPage,
  rect: ClientRect
): Promise<ClientRect> {
  const canvas = await comfyPage.canvas.boundingBox()
  if (!canvas) throw new Error('the canvas has no box')
  const x = Math.max(rect.x, canvas.x)
  const y = Math.max(rect.y, canvas.y)
  return {
    x,
    y,
    width: Math.max(
      0,
      Math.min(rect.x + rect.width, canvas.x + canvas.width) - x
    ),
    height: Math.max(
      0,
      Math.min(rect.y + rect.height, canvas.y + canvas.height) - y
    )
  }
}

async function laidOutPreviewBox(
  comfyPage: ComfyPage,
  nodeId: NodeId,
  filename: string
): Promise<ClientRect | null> {
  if (comfyPage.isVueNodes) {
    const image = comfyPage.vueNodes
      .getNodeLocator(nodeId)
      .locator(`img[data-testid="main-image"][src*="${filename}"]`)
    const loaded =
      (await image.isVisible()) &&
      (await image.evaluate((element: HTMLImageElement) => element.complete))
    return loaded ? image.boundingBox() : null
  }
  const corners = await comfyPage.page.evaluate(
    ({ id, filename }) => {
      const node = window.app!.graph.getNodeById(id)
      const preview = node?.widgets?.find(
        (w) => w.name === '$$canvas-image-preview'
      )
      const image = node?.imgs?.[0]
      if (
        !node ||
        !preview?.computedHeight ||
        !image?.complete ||
        !image.src.includes(filename)
      )
        return null
      const top = node.pos[1] + preview.y
      return [
        window.app!.canvasPosToClientPos([node.pos[0], top]),
        window.app!.canvasPosToClientPos([
          node.pos[0] + node.size[0],
          top + preview.computedHeight
        ])
      ]
    },
    { id: nodeId, filename }
  )
  if (!corners) return null
  const [[left, top], [right, bottom]] = corners
  return { x: left, y: top, width: right - left, height: bottom - top }
}

/**
 * The preview's box, once the sent image is laid out in it and at least half
 * of its green pixels are on screen. It does not wait: it throws otherwise.
 */
export async function drawnPreviewBox(
  comfyPage: ComfyPage,
  nodeId: NodeId,
  filename: string
): Promise<ClientRect> {
  const box = await laidOutPreviewBox(comfyPage, nodeId, filename)
  if (!box) throw new Error('the sent image is not laid out in the preview')
  const green = await countColour(
    comfyPage,
    await visibleOnCanvas(comfyPage, box),
    GREEN
  )
  if (green <= SENT_IMAGE_PIXELS)
    throw new Error(`only ${green} pixels of the sent green image are drawn`)
  return box
}

export async function waitForDrawnPreview(
  comfyPage: ComfyPage,
  nodeId: NodeId,
  filename: string
): Promise<ClientRect> {
  await expect(() => drawnPreviewBox(comfyPage, nodeId, filename)).toPass({
    timeout: 10_000
  })
  return drawnPreviewBox(comfyPage, nodeId, filename)
}
