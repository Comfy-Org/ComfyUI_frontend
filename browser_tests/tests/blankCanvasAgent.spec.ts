import {
  comfyPageFixture as test,
  comfyExpect as expect
} from '@e2e/fixtures/ComfyPage'

test.describe('Blank canvas prompt', { tag: '@ui' }, () => {
  test.use({
    initialSettings: { 'Comfy.Experimental.BlankCanvasAgent': true }
  })

  test('keeps the bar in place when results appear', async ({ comfyPage }) => {
    await comfyPage.nodeOps.clearGraph()
    const input = comfyPage.page.getByTestId('blank-canvas-agent-input')
    await expect(input).toBeVisible()
    const emptyBox = await input.boundingBox()
    expect(emptyBox).not.toBeNull()

    for (const query of ['text to image', 'knit a sweater pattern']) {
      await input.fill(query)
      await expect(
        comfyPage.page.getByTestId('blank-canvas-agent-results')
      ).toBeVisible()
      await expect
        .poll(async () => (await input.boundingBox())?.y)
        .toBe(emptyBox?.y)
    }
  })

  test('closes the results when the bar loses focus and reopens them on focus', async ({
    comfyPage
  }) => {
    await comfyPage.nodeOps.clearGraph()
    const input = comfyPage.page.getByTestId('blank-canvas-agent-input')
    const results = comfyPage.page.getByTestId('blank-canvas-agent-results')

    await input.fill('text to image')
    await expect(results).toBeVisible()

    await comfyPage.page
      .getByTestId('blank-canvas-agent-header')
      .getByRole('heading')
      .click()
    await expect(results).toBeHidden()
    await expect(input).toHaveValue('text to image')

    await input.focus()
    await expect(results).toBeVisible()
  })

  test('opens a template into the current empty tab', async ({ comfyPage }) => {
    await comfyPage.workflow.newBlankWorkflow()
    const blankPath = await comfyPage.workflow.getActiveWorkflowPath()
    const workflowCount = await comfyPage.workflow.getOpenWorkflowCount()

    await comfyPage.page
      .getByTestId(/^blank-canvas-template-/)
      .first()
      .click()

    await expect
      .poll(() => comfyPage.nodeOps.getGraphNodesCount())
      .toBeGreaterThan(0)
    expect(await comfyPage.workflow.getOpenWorkflowCount()).toBe(workflowCount)
    expect(await comfyPage.workflow.getActiveWorkflowPath()).not.toBe(blankPath)
  })

  test('opens a dropped workflow file in the current tab', async ({
    comfyPage
  }) => {
    await comfyPage.workflow.newBlankWorkflow()
    const workflowCount = await comfyPage.workflow.getOpenWorkflowCount()
    const dataTransfer = await comfyPage.page.evaluateHandle(() => {
      const transfer = new DataTransfer()
      const workflow = {
        version: 0.4,
        nodes: [
          { id: 1, type: 'EmptyLatentImage', pos: [0, 0], size: [300, 100] }
        ],
        links: []
      }
      transfer.items.add(
        new File([JSON.stringify(workflow)], 'dropped.json', {
          type: 'application/json'
        })
      )
      return transfer
    })

    await comfyPage.page
      .locator('body')
      .dispatchEvent('dragenter', { dataTransfer })
    const dropZone = comfyPage.page.getByTestId('blank-canvas-drop-zone')
    await expect(dropZone).toBeVisible()
    await dropZone.dispatchEvent('drop', { dataTransfer })

    await expect
      .poll(() => comfyPage.nodeOps.getGraphNodesCount())
      .toBeGreaterThan(0)
    expect(await comfyPage.workflow.getOpenWorkflowCount()).toBe(workflowCount)
  })
})
