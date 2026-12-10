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

export async function previewImageBox(
  comfyPage: ComfyPage,
  nodeId: NodeId,
  filename: string
): Promise<ClientRect> {
  if (comfyPage.isVueNodes) {
    const image = comfyPage.vueNodes
      .getNodeLocator(nodeId)
      .locator(`img[data-testid="main-image"][src*="${filename}"]`)
    await expect(image).toBeVisible()
    await expect
      .poll(() =>
        image.evaluate((element: HTMLImageElement) => element.complete)
      )
      .toBe(true)
    const box = await image.boundingBox()
    if (!box) throw new Error('preview image has no box')
    return box
  }
  await expect
    .poll(
      () =>
        comfyPage.page.evaluate(
          ({ id, filename }) => {
            const node = window.app!.graph.getNodeById(id)!
            const preview = node.widgets?.find(
              (w) => w.name === '$$canvas-image-preview'
            )
            return (
              !!preview?.computedHeight &&
              !!node.imgs?.[0]?.complete &&
              node.imgs[0].src.includes(filename)
            )
          },
          { id: nodeId, filename }
        ),
      { message: 'node.imgs[0] is the sent image and its preview is laid out' }
    )
    .toBe(true)
  const [left, top, right, bottom] = await comfyPage.page.evaluate((id) => {
    const node = window.app!.graph.getNodeById(id)!
    const preview = node.widgets!.find(
      (w) => w.name === '$$canvas-image-preview'
    )!
    const [x0, y0] = window.app!.canvasPosToClientPos([
      node.pos[0],
      node.pos[1] + preview.y
    ])
    const [x1, y1] = window.app!.canvasPosToClientPos([
      node.pos[0] + node.size[0],
      node.pos[1] + preview.y + preview.computedHeight!
    ])
    return [x0, y0, x1, y1]
  }, nodeId)
  const box = { x: left, y: top, width: right - left, height: bottom - top }
  await expect
    .poll(() => countColour(comfyPage, box, GREEN), {
      message: 'the sent green image is drawn in the preview area'
    })
    .toBeGreaterThan(400)
  return box
}
