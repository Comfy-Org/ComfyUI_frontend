import type { NodeId } from '@comfyorg/graph-model/nodeId'
import {
  boundsToEdges,
  clipRectToBounds
} from '@comfyorg/shared-frontend-utils/geometry'
import { comfyExpect as expect } from '@e2e/fixtures/ComfyPage'
import type { ComfyFiles, ComfyPage } from '@e2e/fixtures/ComfyPage'
import type { ClientRect } from '@e2e/fixtures/helpers/nodes2AcceptancePacks'
import {
  GREEN,
  countColour,
  uploadSolidImage
} from '@e2e/fixtures/helpers/nodes2AcceptancePacks'
import { TestIds } from '@e2e/fixtures/selectors'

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

const PREVIEW_SIZE = [128, 128] as const

const HALF_THE_SENT_PIXELS = (PREVIEW_SIZE[0] * PREVIEW_SIZE[1]) / 2

export function uploadPreviewImage(
  comfyPage: ComfyPage,
  comfyFiles: ComfyFiles
) {
  return uploadSolidImage(
    comfyPage,
    comfyFiles,
    'n2a_eff_preview.png',
    GREEN,
    PREVIEW_SIZE
  )
}

async function visibleOnCanvas(
  comfyPage: ComfyPage,
  rect: ClientRect
): Promise<ClientRect> {
  const canvas = await comfyPage.canvas.boundingBox()
  if (!canvas) throw new Error('the canvas has no box')
  const { left, top, right, bottom } = clipRectToBounds(
    boundsToEdges(rect),
    boundsToEdges(canvas)
  )
  return { x: left, y: top, width: right - left, height: bottom - top }
}

async function vuePreviewBox(
  comfyPage: ComfyPage,
  nodeId: NodeId,
  filename: string
): Promise<ClientRect> {
  const image = comfyPage.vueNodes
    .getNodeLocator(nodeId)
    .getByTestId(TestIds.node.mainImage)
    .and(comfyPage.page.locator(`[src*="${filename}"]`))
  if (!(await image.isVisible()))
    throw new Error('the node shows no preview image of the sent file')
  if (!(await image.evaluate((element: HTMLImageElement) => element.complete)))
    throw new Error('the preview image is still loading')
  const box = await image.boundingBox()
  if (!box) throw new Error('the preview image has no box')
  return box
}

async function classicPreviewBox(
  comfyPage: ComfyPage,
  nodeId: NodeId,
  filename: string
): Promise<ClientRect> {
  const layout = await comfyPage.page.evaluate(
    ({ id, filename }) => {
      const node = window.app!.graph.getNodeById(id)
      if (!node) return { missing: 'the node is gone' }
      const image = node.imgs?.[0]
      if (!image) {
        const stored = Object.hasOwn(window.app!.nodeOutputs, String(id))
        const drawHook = Object.hasOwn(node, 'onDrawBackground')
          ? 'its own'
          : "its class's"
        return {
          missing: `the node loaded no image; its images are ${JSON.stringify(node.images ?? null).slice(0, 200)}; the app holds ${stored ? 'an' : 'no'} output for it; it draws its background with ${drawHook} onDrawBackground`
        }
      }
      if (!image.src.includes(filename))
        return { missing: `the node shows ${image.src}` }
      if (!image.complete) return { missing: 'the image is still loading' }
      const preview = node.widgets?.find(
        (w) => w.name === '$$canvas-image-preview'
      )
      if (!preview)
        return {
          missing: `no preview widget among ${node.widgets?.map((w) => w.name).join(', ')}`
        }
      if (!preview.computedHeight)
        return {
          missing: `the preview widget has no height in a node ${node.size[1]} tall`
        }
      const top = node.pos[1] + preview.y
      return {
        corners: [
          window.app!.canvasPosToClientPos([node.pos[0], top]),
          window.app!.canvasPosToClientPos([
            node.pos[0] + node.size[0],
            top + preview.computedHeight
          ])
        ]
      }
    },
    { id: nodeId, filename }
  )
  if (!layout.corners) throw new Error(layout.missing)
  const [[left, top], [right, bottom]] = layout.corners
  return { x: left, y: top, width: right - left, height: bottom - top }
}

/**
 * The preview's box once the uploaded image is laid out in it and more green
 * pixels show on the canvas than half the image holds; throws, never waits.
 */
export async function drawnPreviewBox(
  comfyPage: ComfyPage,
  nodeId: NodeId,
  filename: string
): Promise<ClientRect> {
  const box = comfyPage.isVueNodes
    ? await vuePreviewBox(comfyPage, nodeId, filename)
    : await classicPreviewBox(comfyPage, nodeId, filename)
  const green = await countColour(
    comfyPage,
    await visibleOnCanvas(comfyPage, box),
    GREEN
  )
  if (green <= HALF_THE_SENT_PIXELS)
    throw new Error(`only ${green} pixels of the sent green image are drawn`)
  return box
}

export async function waitForDrawnPreview(
  comfyPage: ComfyPage,
  nodeId: NodeId,
  filename: string
): Promise<ClientRect> {
  let box: ClientRect | undefined
  await expect(async () => {
    box = await drawnPreviewBox(comfyPage, nodeId, filename)
  }).toPass({ timeout: 10_000 })
  if (!box) throw new Error('the preview was never drawn')
  return box
}
