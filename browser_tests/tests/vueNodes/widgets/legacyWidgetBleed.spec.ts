import {
  comfyPageFixture as test,
  comfyExpect as expect,
} from '@e2e/fixtures/ComfyPage'
import { TestIds } from '@e2e/fixtures/selectors'
import { requireBoundingBox } from '@e2e/fixtures/utils/locatorBox'
import { magentaPixel, screenPixelAt } from '@e2e/fixtures/utils/screenPixel'

test('@vue-nodes @widget a widget that asks for overdraw shows it past its row corners, and App Mode does not scroll sideways', async ({
  comfyPage,
}) => {
  await comfyPage.nodeOps.clearGraph()
  const nodeId = await comfyPage.page.evaluate(() => {
    class OverdrawProbe extends window.LiteGraph!.LGraphNode {
      constructor(title: string) {
        super(title)
        this.addCustomWidget({
          name: 'marker',
          type: 'overdraw_probe',
          value: 0,
          options: { overdraw: 8 },
          y: 0,
          computeSize: () => [200, 40],
          draw(ctx, _node, width, y) {
            ctx.fillStyle = '#ff00ff'
            ctx.fillRect(-6, y - 6, 12, 12)
            ctx.fillRect(width - 6, y - 6, 12, 12)
          },
          mouse(event) {
            if (event.type === 'pointerdown') this.value += 1
            return true
          },
        })
      }
    }
    window.LiteGraph!.registerNodeType('test/OverdrawProbe', OverdrawProbe)
    const node = window.LiteGraph!.createNode('test/OverdrawProbe')!
    node.pos = [400, 200]
    window.app!.graph.add(node)
    window.app!.graph.add(
      window.LiteGraph!.createNode('PreviewImage', undefined, {
        pos: [800, 200],
      }),
    )
    return String(node.id)
  })

  const hitArea = comfyPage.vueNodes
    .getNodeLocator(nodeId)
    .getByTestId(TestIds.widgets.legacyHitArea)

  await test.step('the overdraw shows past both top corners of the row', async () => {
    await expect
      .poll(async () => {
        const { x, y, width } = await requireBoundingBox(hitArea)
        return Promise.all([
          screenPixelAt(comfyPage.page, { x: x - 2, y: y - 2 }),
          screenPixelAt(comfyPage.page, { x: x + width + 2, y: y - 2 }),
        ])
      })
      .toEqual([magentaPixel, magentaPixel])
  })

  await test.step('only presses on the row, not on the overdraw above it, reach the widget', async () => {
    const { x, y } = await requireBoundingBox(hitArea)
    await comfyPage.page.mouse.click(x + 20, y - 4)
    await hitArea.click({ position: { x: 20, y: 10 } })
    await expect
      .poll(() =>
        comfyPage.page.evaluate(
          (id) =>
            window.app!.graph.nodes.find((node) => String(node.id) === id)!
              .widgets![0].value,
          nodeId,
        ),
      )
      .toBe(1)
  })

  await test.step('a sideways wheel does not scroll the App Mode inputs', async () => {
    await comfyPage.appMode.enterAppModeWithInputs([[nodeId, 'marker']])
    await comfyPage.appMode.linearWidgets
      .getByTestId(TestIds.widgets.legacyHitArea)
      .hover()
    await comfyPage.page.mouse.wheel(40, 0)
    await comfyPage.nextFrame()
    expect(
      await comfyPage.appMode.linearWidgets.evaluate((el) => el.scrollLeft),
    ).toBe(0)
  })
})
