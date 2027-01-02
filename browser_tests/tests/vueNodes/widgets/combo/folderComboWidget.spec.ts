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
      await expect(modelCombo.folderCrumb('studio')).toBeFocused()
      await modelCombo.folderCrumb('studio').press('Tab')
      await expect(modelCombo.folderLock).toBeFocused()
      await modelCombo.folderLock.press('Enter')
      await expect(modelCombo.folderLock).toHaveAttribute(
        'aria-pressed',
        'true',
      )
      await expect(modelCombo.searchInput).toBeFocused()
      await expect(modelCombo.options).toHaveText([
        'sdxl',
        'landscape.safetensors',
        'portrait.safetensors',
      ])
      await expect
        .poll(() => widget.getValue())
        .toBe('v1-5-pruned-emaonly-fp16.safetensors')
      await modelCombo.searchInput.fill('portrait')
      await expect(modelCombo.options).toHaveText([
        'studio/models/portrait.safetensors',
        'studio/models/sdxl/portrait.safetensors',
      ])
      await modelCombo.searchInput.press('Home')
      await expect(modelCombo.options.first()).toHaveAttribute(
        'data-highlighted',
      )
      await modelCombo.searchInput.press('Enter')
      await expect(modelCombo.trigger).toBeFocused()
    })

    await test.step('save and reload the per-input lock with the workflow', async () => {
      const saved = await comfyPage.workflow.getExportedWorkflow()
      expect(
        saved.nodes.find((node) => node.id === 4)?.properties
          .widget_folder_locks,
      ).toEqual({
        ckpt_name: ['studio', 'models'],
      })
      await comfyPage.workflow.loadGraphData(saved)
      await fitToViewInstant(comfyPage)
      await modelCombo.open()
      await expect(modelCombo.folderLock).toHaveAttribute(
        'aria-pressed',
        'true',
      )
      await expect(modelCombo.options).toHaveText([
        'sdxl',
        'landscape.safetensors',
        'portrait.safetensors',
      ])
      await modelCombo.searchInput.press('Escape')
    })

    await test.step('only within the boundary and show the path inside it', async () => {
      await expect(modelCombo.trigger).toHaveText('portrait')
      await modelCombo.next.click()
      await expect
        .poll(() => widget.getValue())
        .toBe('studio/models/sdxl/portrait.safetensors')
      await expect(modelCombo.trigger).toHaveText('sdxl/portrait')
      await expect(modelCombo.next).toBeDisabled()
      await modelCombo.previous.click()
      await modelCombo.previous.click()
      await expect
        .poll(() => widget.getValue())
        .toBe('studio/models/landscape.safetensors')
      await expect(modelCombo.previous).toBeDisabled()
    })

    await test.step('unlock from empty results using the keyboard', async () => {
      await modelCombo.open()
      await modelCombo.searchInput.fill('archive')
      await expect(modelCombo.options).toHaveCount(0)
      await expect(modelCombo.searchInput).not.toHaveAttribute(
        'aria-activedescendant',
      )
      await modelCombo.searchInput.press('Tab')
      await expect(modelCombo.folderLock).toBeFocused()
      await modelCombo.folderLock.press('Space')
      await expect(modelCombo.folderLock).toHaveAttribute(
        'aria-pressed',
        'false',
      )
      await expect(modelCombo.searchInput).toBeFocused()
      await expect(modelCombo.options).toHaveText([
        'archive/portrait.safetensors',
      ])
      await modelCombo.searchInput.press('Escape')
      await expect(modelCombo.trigger).toBeFocused()
      await expect(modelCombo.trigger).toHaveText('landscape')
    })
  })

  test('search matches model names typed without their punctuation', async ({
    comfyPage,
    modelCombo,
  }) => {
    await fitToViewInstant(comfyPage)
    const widget = await (
      await comfyPage.nodeOps.getNodeRefById(4)
    ).getWidgetByName('ckpt_name')

    await modelCombo.open()
    await modelCombo.searchInput.fill('v15')
    await expect(modelCombo.options).toHaveText([
      'v1-5-pruned-emaonly-fp16.safetensors',
    ])
    await modelCombo.searchInput.fill('modelsportrait')
    await expect(modelCombo.options).toHaveText([
      'studio/models/portrait.safetensors',
    ])
    await modelCombo.options.click()
    await expect
      .poll(() => widget.getValue())
      .toBe('studio/models/portrait.safetensors')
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
      expect(await menuLeft()).toBe(openLeft)
    })

    await test.step('unlocking restores the trigger without moving the menu', async () => {
      await modelCombo.folderLock.click()
      await expect(modelCombo.folderLock).toHaveAttribute(
        'aria-pressed',
        'false',
      )
      await expect.poll(triggerWidth).toBe(unlockedWidth)
      await comfyPage.nextFrame()
      expect(await menuLeft()).toBe(openLeft)
    })
  })

  test('deep search escapes the current folder and commits the original path', async ({
    comfyPage,
    modelCombo,
  }) => {
    const widget = await (
      await comfyPage.nodeOps.getNodeRefById(4)
    ).getWidgetByName('ckpt_name')

    await test.step('browse without changing the model', async () => {
      await modelCombo.open()
      await modelCombo.menu
        .getByRole('option', { name: 'Folder: studio' })
        .click()
      await modelCombo.menu
        .getByRole('option', { name: 'Folder: models' })
        .click()
      await expect(modelCombo.searchInput).toBeFocused()
      await expect
        .poll(() => widget.getValue())
        .toBe('v1-5-pruned-emaonly-fp16.safetensors')
    })

    await test.step('search includes sibling folders and clearing returns to the directory', async () => {
      await modelCombo.searchInput.fill('PORTRAIT')
      await expect(modelCombo.options).toHaveText([
        'archive/portrait.safetensors',
        'studio/models/portrait.safetensors',
        'studio/models/sdxl/portrait.safetensors',
      ])
      await modelCombo.searchInput.clear()
      await expect(modelCombo.folderBack).toHaveAccessibleName(
        'Back: studio / models',
      )
      await expect(
        modelCombo.menu.getByRole('option', {
          name: 'portrait.safetensors',
          exact: true,
        }),
      ).toBeVisible()
    })

    await test.step('a breadcrumb segment returns to its folder', async () => {
      await modelCombo.folderCrumb('studio').click()
      await expect(modelCombo.folderBack).toHaveAccessibleName('Back: studio')
      await expect(modelCombo.options).toHaveText(['models'])
    })

    await test.step('select a search result with the pointer', async () => {
      await modelCombo.searchInput.fill('portrait')
      await modelCombo.menu
        .getByRole('option', {
          name: 'archive/portrait.safetensors',
          exact: true,
        })
        .click()
      await expect(modelCombo.menu).toBeHidden()
      await expect(modelCombo.trigger).toBeFocused()
      await expect(modelCombo.trigger).toHaveText('portrait')
      await expect
        .poll(() => widget.getValue())
        .toBe('archive/portrait.safetensors')
    })
  })

  test('ArrowRight opens the highlighted folder and ArrowLeft returns to it', async ({
    comfyPage,
    modelCombo,
  }) => {
    const widget = await (
      await comfyPage.nodeOps.getNodeRefById(4)
    ).getWidgetByName('ckpt_name')
    const option = (name: string) =>
      modelCombo.menu.getByRole('option', { name, exact: true })

    await test.step('ArrowRight opens folders down to studio / models', async () => {
      await modelCombo.open()
      await modelCombo.searchInput.press('Home')
      await expect(option('Folder: archive')).toHaveAttribute(
        'data-highlighted',
      )
      await modelCombo.searchInput.press('ArrowDown')
      await expect(option('Folder: studio')).toHaveAttribute('data-highlighted')
      await modelCombo.searchInput.press('ArrowRight')
      await expect(modelCombo.folderBack).toHaveAccessibleName('Back: studio')
      await expect(option('Folder: models')).toHaveAttribute('data-highlighted')
      await modelCombo.searchInput.press('ArrowRight')
      await expect(modelCombo.folderBack).toHaveAccessibleName(
        'Back: studio / models',
      )
      await expect(option('Folder: sdxl')).toHaveAttribute('data-highlighted')
    })

    await test.step('ArrowRight on a file row keeps the menu open without selecting', async () => {
      await modelCombo.searchInput.press('ArrowDown')
      await expect(option('landscape.safetensors')).toHaveAttribute(
        'data-highlighted',
      )
      await modelCombo.searchInput.press('ArrowRight')
      await expect(modelCombo.menu).toBeVisible()
      await expect(modelCombo.folderBack).toHaveAccessibleName(
        'Back: studio / models',
      )
      await expect
        .poll(() => widget.getValue())
        .toBe('v1-5-pruned-emaonly-fp16.safetensors')
    })

    await test.step('ArrowLeft climbs back, highlighting each folder it left', async () => {
      await modelCombo.searchInput.press('ArrowLeft')
      await expect(modelCombo.folderBack).toHaveAccessibleName('Back: studio')
      await expect(option('Folder: models')).toHaveAttribute('data-highlighted')
      await modelCombo.searchInput.press('ArrowLeft')
      await expect(modelCombo.folderBack).toBeHidden()
      await expect(option('Folder: studio')).toHaveAttribute('data-highlighted')
    })
  })

  test('keyboard folder navigation and an empty search never commit a model', async ({
    comfyPage,
    modelCombo,
  }) => {
    const widget = await (
      await comfyPage.nodeOps.getNodeRefById(4)
    ).getWidgetByName('ckpt_name')

    await test.step('enter and leave a nested directory with the keyboard', async () => {
      await modelCombo.trigger.focus()
      await modelCombo.trigger.press('Enter')
      await expect(modelCombo.searchInput).toBeFocused()
      await modelCombo.searchInput.press('Home')
      await expect(
        modelCombo.menu.getByRole('option', { name: 'Folder: archive' }),
      ).toHaveAttribute('data-highlighted')
      await modelCombo.searchInput.press('ArrowDown')
      await expect(
        modelCombo.menu.getByRole('option', { name: 'Folder: studio' }),
      ).toHaveAttribute('data-highlighted')
      await modelCombo.searchInput.press('Enter')
      await modelCombo.searchInput.press('End')
      await expect(
        modelCombo.menu.getByRole('option', { name: 'Folder: models' }),
      ).toHaveAttribute('data-highlighted')
      await modelCombo.searchInput.press('Enter')
      await expect(modelCombo.folderBack).toHaveAccessibleName(
        'Back: studio / models',
      )
      await modelCombo.searchInput.press('Tab')
      await expect(modelCombo.folderBack).toBeFocused()
      await modelCombo.folderBack.press('Enter')
      await expect(modelCombo.searchInput).toBeFocused()
      await expect(modelCombo.folderBack).toHaveAccessibleName('Back: studio')
    })

    await test.step('empty results clear the active option and Escape cancels', async () => {
      await modelCombo.searchInput.fill('does-not-exist')
      await expect(modelCombo.options).toHaveCount(0)
      await expect(
        comfyPage.page
          .getByRole('status')
          .filter({ hasText: 'No Results Found' }),
      ).toBeVisible()
      await expect(modelCombo.searchInput).not.toHaveAttribute(
        'aria-activedescendant',
      )
      await modelCombo.searchInput.press('Enter')
      await expect(modelCombo.menu).toBeVisible()
      await expect(modelCombo.searchInput).toBeFocused()
      await modelCombo.searchInput.press('Escape')
      await expect(modelCombo.menu).toBeHidden()
      await expect(modelCombo.trigger).toBeFocused()
      await expect
        .poll(() => widget.getValue())
        .toBe('v1-5-pruned-emaonly-fp16.safetensors')
    })
  })
})
