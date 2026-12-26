import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'
import type { ClientRect } from '@e2e/fixtures/helpers/nodes2AcceptancePacks'
import {
  PACK_RENDERERS,
  PACK_TAGS,
  UPSTREAM_PATCHES_APPLIED,
  addPackNode,
  countColor,
  expectPackLoaded,
  graphToClient,
  showEmptyGraphAtZoomOne,
  widgetState,
} from '@e2e/fixtures/helpers/nodes2AcceptancePacks'

const CURVE = 'Curve (mtb)'
const HANDLE_BLACK = [0, 0, 0] as const
const WHOLE_HANDLES_PIXELS = 2 * Math.PI * 5 ** 2 * 0.8

async function curveHeight(comfyPage: ComfyPage, id: NodeId) {
  return comfyPage.page.evaluate((nodeId) => {
    const node = window.app!.graph.getNodeById(nodeId)!
    const widget = node.widgets!.find((w) => w.name === 'curve')!
    return widget.computeSize!(node.size[0])[1]
  }, id)
}

async function curveWidgetRect(
  comfyPage: ComfyPage,
  id: NodeId,
): Promise<ClientRect> {
  if (comfyPage.isVueNodes) {
    const canvas = comfyPage.vueNodes
      .getNodeLocator(id)
      .locator('[data-widget-name="curve"] canvas')
    await expect(canvas).toBeVisible()
    const box = await canvas.boundingBox()
    expect(box, 'curve widget canvas box').not.toBeNull()
    return { ...box!, y: box!.y + 1 }
  }
  await expect
    .poll(() => widgetState(comfyPage, id, 'curve', ['y']), {
      message: 'curve widget laid out',
    })
    .toEqual(expect.any(Number))
  const height = await curveHeight(comfyPage, id)
  const [topLeft, bottomRight] = await comfyPage.page.evaluate(
    ({ nodeId, height }) => {
      const node = window.app!.graph.getNodeById(nodeId)!
      const widget = node.widgets!.find((w) => w.name === 'curve')!
      return [
        [node.pos[0], node.pos[1] + widget.y],
        [node.pos[0] + node.size[0], node.pos[1] + widget.y + height],
      ] as const
    },
    { nodeId: id, height },
  )
  const start = await graphToClient(comfyPage, topLeft)
  const end = await graphToClient(comfyPage, bottomRight)
  return {
    x: start.x,
    y: start.y,
    width: end.x - start.x,
    height: end.y - start.y,
  }
}

for (const renderer of UPSTREAM_PATCHES_APPLIED ? PACK_RENDERERS : []) {
  test.describe(
    `comfy_mtb upstream patch on ${renderer.name}`,
    { tag: [...PACK_TAGS, '@node', ...renderer.tags] },
    () => {
      test.beforeEach(async ({ comfyPage }) => {
        await expectPackLoaded(comfyPage, 'comfy_mtb')
        await showEmptyGraphAtZoomOne(comfyPage)
      })

      test('Curve draws both end handles whole inside its widget', async ({
        comfyPage,
      }) => {
        const id = await addPackNode(comfyPage, CURVE, [200, 120], [320, 400])
        await comfyPage.canvasOps.moveMouseToEmptyArea()
        const area = await curveWidgetRect(comfyPage, id)

        await expect
          .poll(() => countColor(comfyPage, area, HANDLE_BLACK, 20), {
            message: 'black handle pixels inside the curve widget',
          })
          .toBeGreaterThan(WHOLE_HANDLES_PIXELS)
      })

      test('Curve adds a point where the plot is clicked', async ({
        comfyPage,
      }) => {
        const id = await addPackNode(comfyPage, CURVE, [200, 120], [320, 400])
        const area = await curveWidgetRect(comfyPage, id)

        const height = await curveHeight(comfyPage, id)

        await comfyPage.page.mouse.click(
          area.x + area.width / 2,
          area.y + height / 2,
        )

        await expect
          .poll(() => widgetState(comfyPage, id, 'curve', ['value']))
          .toEqual({
            0: { x: 0, y: 0 },
            1: { x: expect.closeTo(0.5, 1), y: expect.closeTo(0.5, 1) },
            2: { x: 1, y: 1 },
          })
      })
    },
  )
}
