import {
  comfyPageFixture as test,
  comfyExpect as expect,
} from '@e2e/fixtures/ComfyPage'
import { TestIds } from '@e2e/fixtures/selectors'
import { requireBoundingBox } from '@e2e/fixtures/utils/locatorBox'
import { screenPixelAt } from '@e2e/fixtures/utils/screenPixel'

test('@vue-nodes @widget a widget that asks for overdraw shows it past its row corners, and App Mode does not scroll sideways', async ({
  comfyPage,
}) => {
  const magentaPixel = [
    expect.closeTo(255, -1),
    expect.closeTo(0, -1),
    expect.closeTo(255, -1),
    255,
  ]
  await comfyPage.nodeOps.clearGraph()
  const probe = await comfyPage.nodeOps.addNode(
    'DevToolsNodeWithOverdrawLegacyWidget',
    undefined,
    { x: 400, y: 200 },
  )
  await comfyPage.nodeOps.addNode('PreviewImage', undefined, { x: 800, y: 200 })
  const nodeId = String(probe.id)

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
    const marker = await probe.getWidgetByName('marker')
    await expect.poll(() => marker.getValue()).toBe(1)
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
