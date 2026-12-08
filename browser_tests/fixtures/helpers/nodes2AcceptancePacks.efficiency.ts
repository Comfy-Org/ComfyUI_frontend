import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { comfyExpect as expect } from '@e2e/fixtures/ComfyPage'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { UPSTREAM_PATCHES_APPLIED } from '@e2e/fixtures/helpers/nodes2AcceptancePacks'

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

export const GIF_PREVIEW_NAME = UPSTREAM_PATCHES_APPLIED
  ? 'n2a_eff_preview.gif'
  : 'n2a_eff_preview.png'

/** The pristine pack sends `gifs` for its own floating img; the patched pack sends a standard animated preview. */
export function gifPreviewOutput(filename: string) {
  if (!UPSTREAM_PATCHES_APPLIED)
    return {
      gifs: [{ filename, subfolder: '', type: 'input', format: 'image/png' }]
    }
  return {
    images: [{ filename, subfolder: '', type: 'input', format: 'image/gif' }],
    animated: [true]
  }
}

export async function previewImageBox(comfyPage: ComfyPage, filename: string) {
  const image = comfyPage.page.locator(
    UPSTREAM_PATCHES_APPLIED
      ? `[data-testid="dom-widgets"] img[src*="${filename}"], img[data-testid="main-image"][src*="${filename}"]`
      : `body > img[src*="${filename}"]`
  )
  await expect(image).toBeVisible()
  await expect
    .poll(() => image.evaluate((element: HTMLImageElement) => element.complete))
    .toBe(true)
  const box = await image.boundingBox()
  if (!box) throw new Error('preview image has no box')
  return box
}
