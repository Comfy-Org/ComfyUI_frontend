import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { ComfyFiles, ComfyPage } from '@e2e/fixtures/ComfyPage'
import { comfyExpect as expect } from '@e2e/fixtures/ComfyPage'
import {
  BLUE,
  RED,
  addPackNode,
  countColor,
  dispatchExecuted,
  inputImage,
  legacyWidgetPoint,
  nodeValue,
  paddedNodeRect,
  uploadSolidImage,
} from '@e2e/fixtures/helpers/nodes2AcceptancePacks'
import { expectPointOnCanvasOrNode } from '@e2e/fixtures/helpers/nodes2AcceptancePacks.a2'

const IMAGE_COMPARER = 'Image Comparer (rgthree)'

export const REROUTE = 'Reroute (rgthree)'

export const RELAY = 'Mute / Bypass Relay (rgthree)'

export const LABEL = 'Label (rgthree)'

export const POWER_LORA = 'Power Lora Loader (rgthree)'

export const FAST_GROUPS_BYPASSER = 'Fast Groups Bypasser (rgthree)'

export const FAST_GROUPS_MUTER = 'Fast Groups Muter (rgthree)'

export const BYPASS_MODE = 4

export const MUTE_MODE = 2

const REROUTE_LABEL_GRAY = [0x88, 0x88, 0x88] as const

export async function addImageComparerWithRunOutput(comfyPage: ComfyPage) {
  const id = await addPackNode(
    comfyPage,
    IMAGE_COMPARER,
    [100, 100],
    [420, 460],
  )
  return id
}

export async function deliverComparerImages(
  comfyPage: ComfyPage,
  comfyFiles: ComfyFiles,
  id: NodeId,
) {
  const imageA = await uploadSolidImage(
    comfyPage,
    comfyFiles,
    'n2a_rgthree_a.png',
    RED,
  )
  const imageB = await uploadSolidImage(
    comfyPage,
    comfyFiles,
    'n2a_rgthree_b.png',
    BLUE,
  )
  await dispatchExecuted(comfyPage, id, {
    a_images: [inputImage(imageA)],
    b_images: [inputImage(imageB)],
  })
}

export async function grayLabelPixels(comfyPage: ComfyPage, id: NodeId) {
  return countColor(
    comfyPage,
    await paddedNodeRect(comfyPage, id),
    REROUTE_LABEL_GRAY,
    10,
  )
}

/** Groups a node, adds a fast groups node, and clicks the group's toggle on it: the grouped node should change to `mode`. */
export async function expectGroupToggledFromFastGroupsNode(
  comfyPage: ComfyPage,
  nodeType: string,
  mode: number,
) {
  const memberId = await addPackNode(comfyPage, 'EmptyLatentImage', [120, 400])
  await comfyPage.page.evaluate(() => {
    const LiteGraph = window.LiteGraph!
    const group = new LiteGraph.LGraphGroup('Toggle me')
    group.pos = [80, 330]
    group.size = [400, 260]
    window.app!.graph.add(group)
    group.recomputeInsideNodes()
  })
  const id = await addPackNode(comfyPage, nodeType, [600, 100], [320, 120])
  const toggleName = 'RGTHREE_TOGGLE_AND_NAV'
  await expect
    .poll(() =>
      comfyPage.page.evaluate(
        ({ nodeId, toggleName }) =>
          window
            .app!.graph.getNodeById(nodeId)!
            .widgets?.filter((w) => w.name === toggleName).length ?? 0,
        { nodeId: id, toggleName },
      ),
    )
    .toBe(1)
  if (comfyPage.isVueNodes)
    await expect(
      comfyPage.vueNodes
        .getNodeLocator(id)
        .locator(`[data-widget-name="${toggleName}"] canvas`),
    ).toBeVisible()
  expect(await nodeValue(comfyPage, memberId, ['mode'])).toBe(0)

  const toggle = await legacyWidgetPoint(comfyPage, id, toggleName, 60, 10)
  await expect(async () => {
    await expectPointOnCanvasOrNode(comfyPage, toggle, id)
  }).toPass({ timeout: 5000 })
  await comfyPage.page.mouse.click(toggle.x, toggle.y)

  await expect.poll(() => nodeValue(comfyPage, memberId, ['mode'])).toBe(mode)
}
