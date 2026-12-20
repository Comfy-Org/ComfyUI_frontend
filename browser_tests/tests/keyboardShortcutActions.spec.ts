import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'

test.describe('Keyboard shortcut actions', { tag: '@keyboard' }, () => {
  test('Ctrl+Z undoes and Ctrl+Shift+Z redoes the last graph change', async ({
    comfyPage,
  }) => {
    const initialNodeCount = await comfyPage.nodeOps.getNodeCount()

    await test.step('Ctrl+Z undoes the last graph change', async () => {
      await comfyPage.page.evaluate(() => {
        const node = window.LiteGraph!.createNode('Note')
        window.app!.graph.add(node)
      })
      await comfyPage.nextFrame()
      await expect
        .poll(() => comfyPage.nodeOps.getNodeCount())
        .toBe(initialNodeCount + 1)

      await comfyPage.canvas.click()
      await comfyPage.page.keyboard.press('ControlOrMeta+z')

      await expect
        .poll(() => comfyPage.nodeOps.getNodeCount())
        .toBe(initialNodeCount)
    })

    await test.step('Ctrl+Shift+Z redoes after undo', async () => {
      await comfyPage.page.keyboard.press('ControlOrMeta+Shift+z')
      await expect
        .poll(() => comfyPage.nodeOps.getNodeCount())
        .toBe(initialNodeCount + 1)
    })
  })

  test('A second Ctrl+Shift+Z past the end of the history changes nothing', async ({
    comfyPage,
  }) => {
    const everyNodePosition = () =>
      comfyPage.page.evaluate(() =>
        Object.fromEntries(
          window.app!.graph.nodes.map((node) => [
            String(node.id),
            [...node.pos],
          ]),
        ),
      )

    const before = await everyNodePosition()
    expect(
      Object.keys(before).length,
      'Default graph should have nodes',
    ).toBeGreaterThan(0)

    const node = await comfyPage.nodeOps.getNodeRefByTitle('KSampler')
    await node.dragBy({ x: 96, y: 64 })
    await expect.poll(everyNodePosition).not.toEqual(before)
    const moved = await everyNodePosition()

    await comfyPage.canvas.click()
    await comfyPage.page.keyboard.press('ControlOrMeta+z')
    await expect.poll(everyNodePosition).toEqual(before)

    await comfyPage.page.keyboard.press('ControlOrMeta+Shift+z')
    await expect
      .poll(everyNodePosition, {
        message:
          'control: the first redo restores the move, proving the keystroke reaches the app',
      })
      .toEqual(moved)

    await comfyPage.page.keyboard.press('ControlOrMeta+Shift+z')
    await comfyPage.nextFrame()
    expect(
      await everyNodePosition(),
      'Redo past the end must be a no-op',
    ).toEqual(moved)

    await comfyPage.page.keyboard.press('ControlOrMeta+z')
    await expect
      .poll(everyNodePosition, {
        message:
          'one undo lands on the pre-drag state, so the no-op redo pushed no history entry',
      })
      .toEqual(before)
  })

  test('Ctrl+S opens save dialog', async ({ comfyPage }) => {
    await comfyPage.canvas.click()
    await comfyPage.page.keyboard.press('ControlOrMeta+s')

    const saveDialog = comfyPage.menu.topbar.getSaveDialog()
    await expect(saveDialog).toBeVisible()
  })

  test('Ctrl+, opens and Escape closes settings dialog', async ({
    comfyPage,
  }) => {
    const settingsDialog = comfyPage.page.getByTestId('settings-dialog')

    await test.step('Ctrl+, opens settings dialog', async () => {
      await comfyPage.page.keyboard.down('ControlOrMeta')
      await comfyPage.page.keyboard.press(',')
      await comfyPage.page.keyboard.up('ControlOrMeta')

      await expect(settingsDialog).toBeVisible()
    })

    await test.step('Escape closes settings dialog', async () => {
      await comfyPage.page.keyboard.press('Escape')
      await expect(settingsDialog).toBeHidden()
    })
  })

  test('Delete key removes selected nodes', async ({ comfyPage }) => {
    const initialNodeCount = await comfyPage.nodeOps.getNodeCount()
    expect(initialNodeCount, 'Default graph should have nodes').toBeGreaterThan(
      0,
    )

    await comfyPage.nodeOps.selectNodes(['KSampler'])
    await comfyPage.page.keyboard.press('Delete')

    await expect
      .poll(() => comfyPage.nodeOps.getNodeCount())
      .toBeLessThan(initialNodeCount)
  })

  test('Ctrl+A selects all nodes', async ({ comfyPage }) => {
    await comfyPage.canvas.click()
    await comfyPage.page.keyboard.press('ControlOrMeta+a')

    const totalNodes = await comfyPage.nodeOps.getNodeCount()
    const selectedNodes = await comfyPage.page.evaluate(
      () => Object.keys(window.app!.canvas.selected_nodes).length,
    )

    expect(selectedNodes).toBe(totalNodes)
  })
})
