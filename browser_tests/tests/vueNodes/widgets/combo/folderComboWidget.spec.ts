import { comfyExpect as expect } from '@e2e/fixtures/ComfyPage'
import { folderComboTest as test } from '@e2e/fixtures/folderComboFixture'
import { fitToViewInstant } from '@e2e/fixtures/utils/fitToView'

test.describe('Vue combo folders', { tag: ['@vue-nodes', '@widget'] }, () => {
  test('folder locking scopes search and steppers and is keyboard reversible', async ({
    comfyPage,
    modelCombo,
  }) => {
    await fitToViewInstant(comfyPage)
    const widget = await (
      await comfyPage.nodeOps.getNodeRefById(4)
    ).getWidgetByName('ckpt_name')

    await test.step('lock the browsed folder without committing a model', async () => {
      await modelCombo.open()
      await modelCombo.menu
        .getByRole('option', { name: 'Folder: studio' })
        .click()
      await modelCombo.menu
        .getByRole('option', { name: 'Folder: models' })
        .click()
      await expect(modelCombo.folderBack).toHaveAccessibleName(
        'Back: studio / models',
      )
      await modelCombo.searchInput.press('Tab')
      await modelCombo.folderBack.press('Tab')
      await expect.soft(modelCombo.folderCrumb('studio')).toBeFocused()
      await modelCombo.folderCrumb('studio').press('Tab')
      await expect.soft(modelCombo.folderLock).toBeFocused()
      await modelCombo.folderLock.press('Enter')
      await expect(modelCombo.folderLock).toHaveAttribute(
        'aria-pressed',
        'true',
      )
      await expect.soft(modelCombo.searchInput).toBeFocused()
      await expect
        .soft(modelCombo.options)
        .toHaveText(['sdxl', 'landscape.safetensors', 'portrait.safetensors'])
      await expect.soft
        .poll(() => widget.getValue())
        .toBe('v1-5-pruned-emaonly-fp16.safetensors')
      await modelCombo.searchInput.fill('portrait')
      await expect
        .soft(modelCombo.options)
        .toHaveText([
          'studio/models/portrait.safetensors',
          'studio/models/sdxl/portrait.safetensors',
        ])
      await modelCombo.searchInput.clear()
      await expect
        .soft(modelCombo.options)
        .toHaveText(['sdxl', 'landscape.safetensors', 'portrait.safetensors'])
      await modelCombo.searchInput.fill('portrait')
      await modelCombo.searchInput.press('Home')
      await expect
        .soft(modelCombo.options.first())
        .toHaveAttribute('data-highlighted')
      await modelCombo.searchInput.press('Enter')
      await expect.soft(modelCombo.trigger).toBeFocused()
      await expect
        .poll(() => widget.getValue())
        .toBe('studio/models/portrait.safetensors')
    })

    await test.step('save and reload the per-input lock with the workflow', async () => {
      const saved = await comfyPage.workflow.getExportedWorkflow()
      expect
        .soft(
          saved.nodes.find((node) => node.id === 4)?.properties
            .widget_folder_locks,
        )
        .toEqual({
          ckpt_name: ['studio', 'models'],
        })
      await comfyPage.workflow.loadGraphData(saved)
      await fitToViewInstant(comfyPage)
      await modelCombo.open()
      await expect(modelCombo.folderLock).toHaveAttribute(
        'aria-pressed',
        'true',
      )
      await expect
        .soft(modelCombo.options)
        .toHaveText(['sdxl', 'landscape.safetensors', 'portrait.safetensors'])
      await modelCombo.searchInput.press('Escape')
    })

    await test.step('only within the boundary and show the path inside it', async () => {
      await expect.soft(modelCombo.trigger).toHaveText('portrait')
      await modelCombo.next.click()
      await expect
        .poll(() => widget.getValue())
        .toBe('studio/models/sdxl/portrait.safetensors')
      await expect.soft(modelCombo.trigger).toHaveText('sdxl/portrait')
      await expect.soft(modelCombo.next).toBeDisabled()
      await modelCombo.previous.click()
      await modelCombo.previous.click()
      await expect.soft
        .poll(() => widget.getValue())
        .toBe('studio/models/landscape.safetensors')
      await expect.soft(modelCombo.previous).toBeDisabled()
    })

    await test.step('unlock from empty results and pick a model in another folder', async () => {
      await modelCombo.open()
      await modelCombo.searchInput.fill('archive')
      await expect.soft(modelCombo.options).toHaveCount(0)
      await expect
        .soft(modelCombo.searchInput)
        .not.toHaveAttribute('aria-activedescendant')
      await modelCombo.searchInput.press('Tab')
      await expect.soft(modelCombo.folderLock).toBeFocused()
      await modelCombo.folderLock.press('Space')
      await expect(modelCombo.folderLock).toHaveAttribute(
        'aria-pressed',
        'false',
      )
      await expect.soft(modelCombo.searchInput).toBeFocused()
      await expect(modelCombo.options).toHaveText([
        'archive/portrait.safetensors',
      ])
      await modelCombo.options.click()
      await expect.soft(modelCombo.menu).toBeHidden()
      await expect.soft(modelCombo.trigger).toBeFocused()
      await expect.soft(modelCombo.trigger).toHaveText('portrait')
      await expect.soft
        .poll(() => widget.getValue())
        .toBe('archive/portrait.safetensors')
    })
  })

  test('toggling the folder lock keeps the open menu in place on a zoomed canvas', async ({
    comfyPage,
    modelCombo,
  }) => {
    await comfyPage.canvasOps.setScale(2)
    await (await comfyPage.nodeOps.getNodeRefById(4)).centerOnNode()
    const menuLeft = () => modelCombo.menu.boundingBox().then((box) => box?.x)
    const triggerWidth = () =>
      modelCombo.trigger.boundingBox().then((box) => box?.width)

    await modelCombo.open()
    await modelCombo.menu
      .getByRole('option', { name: 'Folder: studio' })
      .click()
    await expect(modelCombo.folderBack).toHaveAccessibleName('Back: studio')
    const openLeft = await menuLeft()
    const unlockedWidth = await triggerWidth()

    await test.step('locking widens the trigger without moving the menu', async () => {
      await modelCombo.folderLock.click()
      await expect(modelCombo.folderLock).toHaveAttribute(
        'aria-pressed',
        'true',
      )
      await expect.poll(triggerWidth).toBeGreaterThan(unlockedWidth!)
      await comfyPage.nextFrame()
      expect.soft(await menuLeft()).toBe(openLeft)
    })

    await test.step('unlocking restores the trigger without moving the menu', async () => {
      await modelCombo.folderLock.click()
      await expect(modelCombo.folderLock).toHaveAttribute(
        'aria-pressed',
        'false',
      )
      await expect.poll(triggerWidth).toBe(unlockedWidth)
      await comfyPage.nextFrame()
      expect.soft(await menuLeft()).toBe(openLeft)
    })
  })
})
