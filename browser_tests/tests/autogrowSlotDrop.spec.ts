import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { expect } from '@playwright/test'

test.describe('Autogrow slot drop', () => {
  test.beforeEach(async ({ comfyPage }) => {
    await comfyPage.nodeOps.clearGraph()
  })

  test('drop on an incompatible slot falls back to a free compatible slot', async ({
    comfyPage,
  }) => {
    const target = await comfyPage.nodeOps.addNode(
      'ImageCompositeMasked',
      undefined,
      { x: 600, y: 200 },
    )
    const source = await comfyPage.nodeOps.addNode('EmptyImage', undefined, {
      x: 100,
      y: 200,
    })
    await comfyPage.nextFrame()

    const slots = await comfyPage.page.evaluate((id) => {
      const node = window.app!.canvas.graph!.getNodeById(id)!
      return node.inputs.map((input) => input.name)
    }, target.id)
    const maskIndex = slots.indexOf('mask')
    const destinationIndex = slots.indexOf('destination')
    expect(maskIndex).toBeGreaterThanOrEqual(0)
    expect(destinationIndex).toBeGreaterThanOrEqual(0)

    const sourceOut = await source.getOutput(0)
    const maskIn = await target.getInput(maskIndex)

    await comfyPage.canvasOps.dragAndDrop(
      await sourceOut.getPosition(),
      await maskIn.getPosition(),
    )
    await comfyPage.nextFrame()

    expect(await maskIn.getLink(), 'MASK cannot take an IMAGE link').toBeNull()
    const destinationLink = await (
      await target.getInput(destinationIndex)
    ).getLink()
    expect(
      destinationLink?.origin_id,
      'the drop fell back to the free, compatible destination slot',
    ).toBe(source.id)
  })
})
