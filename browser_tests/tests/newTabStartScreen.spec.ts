import { expect, mergeTests } from '@playwright/test'

import { comfyPageFixture } from '@e2e/fixtures/ComfyPage'
import { makeTemplate } from '@e2e/fixtures/data/templateFixtures'
import { withTemplates } from '@e2e/fixtures/helpers/TemplateHelper'
import { templateApiFixture } from '@e2e/fixtures/templateApiFixture'
import { assetPath } from '@e2e/fixtures/utils/paths'

const test = mergeTests(comfyPageFixture, templateApiFixture)

const RECENT_NAME = 'start-screen-recent'
const TEMPLATE_NAME = 'start-screen-sampler'
const TEMPLATE_TITLE = 'Start Screen Sampler'

test.describe('New tab start screen', { tag: ['@workflow', '@ui'] }, () => {
  test('shows on a new tab and leaves on Esc, keeping the empty tab', async ({
    comfyPage,
  }) => {
    const { newTabStart, menu } = comfyPage
    await expect(newTabStart.root).toBeHidden()

    await comfyPage.command.executeCommand('Comfy.NewBlankWorkflow')
    await expect(newTabStart.root).toBeVisible()
    await expect(newTabStart.search).toBeVisible()
    await expect(newTabStart.emptyWorkflow).toBeVisible()

    await newTabStart.dismiss()

    await expect(menu.topbar.getActiveTab()).toHaveText(/Unsaved Workflow/)
    await comfyPage.expectNodeCount(0)
  })

  test('leaves on a double-click on the canvas, which opens node search there', async ({
    comfyPage,
  }) => {
    const { newTabStart } = comfyPage
    await comfyPage.command.executeCommand('Comfy.NewBlankWorkflow')
    await expect(newTabStart.root).toBeVisible()

    const box = await newTabStart.root.boundingBox()
    expect(box).not.toBeNull()
    await comfyPage.page.mouse.dblclick(box!.x + 24, box!.y + box!.height / 2)

    await expect(newTabStart.root).toBeHidden()
    await expect(comfyPage.searchBoxV2.input).toBeVisible()
  })

  test('keeps wheel over empty start-screen areas off the canvas until dismissed', async ({
    comfyPage,
  }) => {
    const { newTabStart, canvasOps } = comfyPage
    await comfyPage.command.executeCommand('Comfy.NewBlankWorkflow')
    await expect(newTabStart.root).toBeVisible()

    const box = await newTabStart.root.boundingBox()
    expect(box).not.toBeNull()
    const x = box!.x + 24
    const y = box!.y + box!.height / 2

    const scaleBefore = await canvasOps.getScale()
    const offsetBefore = await canvasOps.getOffset()
    await comfyPage.page.mouse.move(x, y)
    await comfyPage.page.mouse.wheel(0, -240)
    await comfyPage.nextFrame()

    expect(await canvasOps.getScale()).toBe(scaleBefore)
    expect(await canvasOps.getOffset()).toEqual(offsetBefore)

    await newTabStart.dismiss()
    await comfyPage.page.mouse.move(x, y)
    await comfyPage.page.mouse.wheel(0, -240)
    await expect
      .poll(async () => {
        const scale = await canvasOps.getScale()
        const offset = await canvasOps.getOffset()
        return (
          scale !== scaleBefore ||
          offset[0] !== offsetBefore[0] ||
          offset[1] !== offsetBefore[1]
        )
      })
      .toBe(true)
  })

  test('opens a Recent workflow in place of the empty tab', async ({
    comfyPage,
  }) => {
    const { newTabStart, menu } = comfyPage
    await comfyPage.workflow.setupWorkflowsDirectory({
      [`${RECENT_NAME}.json`]: 'nodes/single_ksampler.json',
    })
    await comfyPage.command.executeCommand('Comfy.NewBlankWorkflow')
    await expect(newTabStart.listHeading('Recent')).toBeVisible()
    const tabCount = await menu.topbar.tabs.count()

    await newTabStart.recentList
      .getByRole('button', { name: new RegExp(RECENT_NAME) })
      .click()

    await expect(newTabStart.root).toBeHidden()
    await expect(menu.topbar.getActiveTab()).toHaveText(new RegExp(RECENT_NAME))
    await expect(menu.topbar.tabs).toHaveCount(tabCount)
    await comfyPage.expectNodeCount(1)
  })

  test('opens a template picked from search in place of the empty tab', async ({
    comfyPage,
    templateApi,
  }) => {
    const { newTabStart, menu } = comfyPage
    templateApi.configure(
      withTemplates([
        makeTemplate({ name: TEMPLATE_NAME, title: TEMPLATE_TITLE }),
      ]),
    )
    await templateApi.mock()
    await templateApi.mockWorkflow(
      TEMPLATE_NAME,
      assetPath('nodes/single_ksampler.json'),
    )
    await comfyPage.command.executeCommand('Comfy.NewBlankWorkflow')
    await expect(newTabStart.root).toBeVisible()
    const tabCount = await menu.topbar.tabs.count()

    await newTabStart.search.fill(TEMPLATE_TITLE)
    await expect(
      newTabStart.results.getByRole('option', {
        name: new RegExp(TEMPLATE_TITLE),
      }),
    ).toBeVisible()
    await comfyPage.page.keyboard.press('Enter')

    await expect(newTabStart.root).toBeHidden()
    await expect(menu.topbar.tabs).toHaveCount(tabCount)
    await comfyPage.expectNodeCount(1)
  })
})
