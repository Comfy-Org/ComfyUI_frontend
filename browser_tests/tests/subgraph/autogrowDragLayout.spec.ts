import {
  comfyExpect as expect,
  comfyPageFixture as test
} from '@e2e/fixtures/ComfyPage'

test.describe('Autogrow drag layout', { tag: ['@subgraph', '@node'] }, () => {
  test('temporarily fits revealed inputs without resizing the saved node', async ({
    comfyPage
  }) => {
    await comfyPage.workflow.loadWorkflow('subgraphs/autogrow-drag-layout')
    await comfyPage.subgraph.enterSubgraphWithFallback('1')
    const target = await comfyPage.nodeOps.getNodeRefById('2')
    await target.click('title')
    await comfyPage.command.executeCommand('Comfy.Canvas.Resize')
    await comfyPage.canvasOps.setOffset([0, 0])
    const input = await comfyPage.subgraph
      .getInputSlot('image group')
      .getPosition()

    await test.step('Reveal the group input with a compatible drag', async () => {
      await comfyPage.page.mouse.move(input.x, input.y)
      await comfyPage.page.mouse.down()
      await comfyPage.page.mouse.move(input.x + 100, input.y + 80, {
        steps: 10
      })
      await comfyPage.nextFrame()

      await expect
        .poll(() => target.getProperty<[number, number]>('renderingSize'))
        .toEqual([140, 66])
      expect(await target.getSize()).toEqual({ width: 140, height: 46 })
    })

    await test.step('Cancel the drag and restore the fitted body', async () => {
      await comfyPage.page.mouse.up()
      await comfyPage.nextFrame()

      await expect
        .poll(() => target.getProperty<[number, number]>('renderingSize'))
        .toEqual([140, 46])
      expect(await target.getSize()).toEqual({ width: 140, height: 46 })
    })
  })
})
