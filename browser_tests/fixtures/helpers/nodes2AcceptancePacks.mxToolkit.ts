import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import {
  comfyExpect as expect,
  comfyPageFixture,
} from '@e2e/fixtures/ComfyPage'
import { acceptCompatibilityOffer } from '@e2e/fixtures/helpers/nodes2AcceptanceCompat'
import {
  MAGENTA,
  countColor,
  graphToClient,
  nodeBodyPoint,
} from '@e2e/fixtures/helpers/nodes2AcceptancePacks'
import { nodeLocalRect } from '@e2e/fixtures/helpers/nodes2AcceptancePacks.a1'

type MxNode = 'mxSlider' | 'mxSlider2D' | 'mxSeed' | 'mxStop' | 'mxReroute'

export const test = comfyPageFixture.extend<{
  mxWorkflow: (type: MxNode) => Promise<NodeId>
}>({
  mxWorkflow: async ({ comfyPage }, use) => {
    await use(async (type) => {
      await comfyPage.workflow.loadWorkflow(`nodes2Acceptance/${type}`)
      await acceptCompatibilityOffer(comfyPage)
      await comfyPage.page.evaluate(() => {
        const canvas = window.app!.canvas
        canvas.ds.scale = 1
        canvas.ds.offset[0] = 0
        canvas.ds.offset[1] = 0
        canvas.setDirty(true, true)
      })
      await comfyPage.nextFrame()
      return toNodeId('1')
    })
  },
})

export async function paintKnobMagenta(comfyPage: ComfyPage) {
  await comfyPage.page.evaluate(() => {
    window.LiteGraph!.NODE_TEXT_COLOR = '#ff00ff'
  })
}

export async function nodeSize(comfyPage: ComfyPage, id: NodeId) {
  return comfyPage.page.evaluate((nodeId) => {
    const node = window.app!.graph.getNodeById(nodeId)!
    return [node.size[0], node.size[1]]
  }, id)
}

export async function widgetValues(comfyPage: ComfyPage, id: NodeId) {
  return comfyPage.page.evaluate(
    (nodeId) =>
      Object.fromEntries(
        window
          .app!.graph.getNodeById(nodeId)!
          .widgets!.map((widget) => [widget.name, widget.value]),
      ),
    id,
  )
}

async function titleButtonRect(comfyPage: ComfyPage, id: NodeId) {
  const rect = await comfyPage.page.evaluate((nodeId) => {
    const LiteGraph = window.LiteGraph!
    const node = window.app!.graph.getNodeById(nodeId)!
    const titleHeight = LiteGraph.NODE_TITLE_HEIGHT
    const buttonWidth = LiteGraph.NODE_COLLAPSED_WIDTH - titleHeight - 6
    return [
      node.size[0] - buttonWidth - 6,
      2 - titleHeight,
      buttonWidth,
      titleHeight - 4,
    ] as const
  }, id)
  return nodeLocalRect(comfyPage, id, rect)
}

async function usesTitleButtonApi(comfyPage: ComfyPage, id: NodeId) {
  return comfyPage.page.evaluate(
    (nodeId) => window.app!.graph.getNodeById(nodeId)!.title_buttons.length > 0,
    id,
  )
}

async function titleButtonApiArea(comfyPage: ComfyPage, id: NodeId) {
  return comfyPage.page.evaluate((nodeId) => {
    const node = window.app!.graph.getNodeById(nodeId)!
    const [x, y, width, height] = node.title_buttons[0]._last_area
    return [node.pos[0] + x, node.pos[1] + y, width, height] as const
  }, id)
}

async function clickTitleButtonApi(
  comfyPage: ComfyPage,
  id: NodeId,
  label: string,
) {
  if (comfyPage.isVueNodes) {
    await comfyPage.vueNodes
      .getNodeLocator(id)
      .getByRole('button', { name: label })
      .click()
    return
  }
  const [x, y, width, height] = await titleButtonApiArea(comfyPage, id)
  const center = await graphToClient(comfyPage, [x + width / 2, y + height / 2])
  await comfyPage.page.mouse.click(center.x, center.y)
}

/** Clicks a title button drawn by the pack itself or, for a stand-in or a patched pack, one added through the title-button API. */
export async function clickTitleButton(
  comfyPage: ComfyPage,
  id: NodeId,
  label: string,
) {
  if (await usesTitleButtonApi(comfyPage, id))
    return clickTitleButtonApi(comfyPage, id, label)
  const button = await titleButtonRect(comfyPage, id)
  await comfyPage.page.mouse.click(
    button.x + button.width / 2,
    button.y + button.height / 2,
  )
}

async function titleButtonIconPixels(comfyPage: ComfyPage, id: NodeId) {
  await comfyPage.canvasOps.moveMouseToEmptyArea()
  await comfyPage.page.evaluate((nodeId) => {
    window.app!.graph.getNodeById(nodeId)!.boxcolor = '#ff00ff'
  }, id)
  return countColor(
    comfyPage,
    await titleButtonRect(comfyPage, id),
    MAGENTA,
    30,
  )
}

/** Clicks the empty canvas one node height below the node. */
export async function clickCanvasBelow(comfyPage: ComfyPage, id: NodeId) {
  const point = await nodeBodyPoint(comfyPage, id, 0.5, 2)
  const canvas = await comfyPage.canvas.boundingBox()
  if (!canvas) throw new Error('the canvas has no box')
  await comfyPage.canvas.click({
    position: { x: point.x - canvas.x, y: point.y - canvas.y },
  })
}

export async function expectTitleButtonDrawn(
  comfyPage: ComfyPage,
  id: NodeId,
  label: string,
) {
  if (!(await usesTitleButtonApi(comfyPage, id))) {
    await expect
      .poll(() => titleButtonIconPixels(comfyPage, id), {
        message: `${label} button drawn in the title bar`,
      })
      .toBeGreaterThan(30)
    return
  }
  if (comfyPage.isVueNodes) {
    await expect(
      comfyPage.vueNodes
        .getNodeLocator(id)
        .getByRole('button', { name: label }),
    ).toBeVisible()
    return
  }
  await expect
    .poll(async () => (await titleButtonApiArea(comfyPage, id))[2], {
      message: `${label} button drawn in the title bar`,
    })
    .toBeGreaterThan(0)
}
