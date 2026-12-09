import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { comfyExpect as expect } from '@e2e/fixtures/ComfyPage'
import type { ComfyFiles, ComfyPage } from '@e2e/fixtures/ComfyPage'
import {
  BLUE,
  RED,
  dispatchPackEvent,
  legacyWidgetPoint,
  nodeGeometry,
  nodeValue,
  uploadSolidImage
} from '@e2e/fixtures/helpers/nodes2AcceptancePacks'

export const CHOOSER = 'easy imageChooser'
export const CHOOSER_STAND_IN = 'easy imageChooser (Compat)'

const CHOOSE_EVENT = 'easyuse-image-choose'

const CONFIRM_LABEL = 'Progress selected image'

export async function pauseWithTwoImages(
  comfyPage: ComfyPage,
  comfyFiles: ComfyFiles,
  nodeId: NodeId
) {
  const imageA = await uploadSolidImage(
    comfyPage,
    comfyFiles,
    'n2a_easyuse_a.png',
    RED
  )
  const imageB = await uploadSolidImage(
    comfyPage,
    comfyFiles,
    'n2a_easyuse_b.png',
    BLUE
  )
  await chooseImages(comfyPage, nodeId, [imageA, imageB])
  await expect
    .poll(() => nodeValue(comfyPage, nodeId, ['isWaitingSelection']))
    .toBe(true)
}

/** Sends the server's `easyuse-image-choose` event for these input images. */
export async function chooseImages(
  comfyPage: ComfyPage,
  nodeId: NodeId,
  filenames: readonly string[]
) {
  await dispatchPackEvent(comfyPage, CHOOSE_EVENT, {
    id: Number(nodeId),
    urls: filenames.map((filename) => ({
      filename,
      subfolder: '',
      type: 'input'
    }))
  })
}

/** How many images a chooser holds, and the mode it saves. */
export function chooserState(comfyPage: ComfyPage, nodeId: NodeId) {
  return comfyPage.page.evaluate((id) => {
    const node = window.app!.graph.getNodeById(id)
    if (!node) return null
    const images: unknown = Reflect.get(node, 'imageData')
    return {
      images: Array.isArray(images) ? images.length : -1,
      savedMode: Reflect.get(node.serialize(), 'currentMode')
    }
  }, nodeId)
}

/** Starts counting live `easyuse-image-choose` listeners; returns a reader. */
export async function countChooseListeners(comfyPage: ComfyPage) {
  await comfyPage.page.evaluate((type) => {
    const live = new Set<unknown>()
    Reflect.set(window, '__n2aChooseListeners', live)
    const add = EventTarget.prototype.addEventListener
    const remove = EventTarget.prototype.removeEventListener
    EventTarget.prototype.addEventListener = function (
      name,
      listener,
      ...rest
    ) {
      if (name === type) live.add(listener)
      return add.call(this, name, listener, ...rest)
    }
    EventTarget.prototype.removeEventListener = function (
      name,
      listener,
      ...rest
    ) {
      if (name === type) live.delete(listener)
      return remove.call(this, name, listener, ...rest)
    }
  }, CHOOSE_EVENT)
  return () =>
    comfyPage.page.evaluate(() => {
      const live: unknown = Reflect.get(window, '__n2aChooseListeners')
      return live instanceof Set ? live.size : -1
    })
}

export async function selectedImages(comfyPage: ComfyPage, nodeId: NodeId) {
  return comfyPage.page.evaluate((id) => {
    const selected: unknown = Reflect.get(
      window.app!.graph.getNodeById(id)!,
      'selected_images'
    )
    return selected instanceof Set ? [...selected] : null
  }, nodeId)
}

export async function clickConfirm(comfyPage: ComfyPage, nodeId: NodeId) {
  if (comfyPage.isVueNodes) {
    const button = comfyPage.vueNodes
      .getNodeLocator(nodeId)
      .getByRole('button', { name: CONFIRM_LABEL })
    await expect(button).toBeEnabled()
    await button.click()
    return
  }
  const {
    size: [width]
  } = await nodeGeometry(comfyPage, nodeId)
  const button = await legacyWidgetPoint(
    comfyPage,
    nodeId,
    CONFIRM_LABEL,
    width / 2,
    10
  )
  await comfyPage.page.mouse.click(button.x, button.y)
}
