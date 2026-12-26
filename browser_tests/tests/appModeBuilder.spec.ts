import {
  comfyPageFixture as test,
  comfyExpect as expect,
} from '@e2e/fixtures/ComfyPage'
import { dismissErrorOverlay } from '@e2e/fixtures/helpers/ErrorsTabHelper'
import { ExecutionHelper } from '@e2e/fixtures/helpers/ExecutionHelper'

test.describe('App mode builder selection', () => {
  test(
    'keeps selectable inputs beside their sockets',
    { tag: '@vue-nodes' },
    async ({ comfyPage }) => {
      await test.step('Open input selection and center KSampler', async () => {
        await comfyPage.appMode.enterBuilder()
        await comfyPage.appMode.steps.goToInputs()
        const [node] = await comfyPage.nodeOps.getNodeRefsByType('KSampler')
        await node.centerOnNode()
      })

      const row = comfyPage.vueNodes.getWidgetRowByLabel('KSampler', 'seed')

      await test.step('Check input alignment and usable width', async () => {
        await expect(row).toBeVisible()
        await expect(async () => {
          const input = (await row
            .getByRole('spinbutton', { name: 'seed' })
            .boundingBox())!
          const socket = (await row.getByTestId('slot-dot').boundingBox())!
          expect(
            Math.abs(input.y + input.height / 2 - socket.y - socket.height / 2),
          ).toBeLessThan(2)
          expect(input.width).toBeGreaterThan(80)
        }).toPass({ timeout: 5000 })
      })

      await test.step('Select the input in the sidebar', async () => {
        await comfyPage.appMode.select.selectInputWidget('KSampler', 'seed')
        await expect(comfyPage.appMode.select.inputItems).toHaveCount(1)
      })
    },
  )

  test(
    'Can independently select inputs of same name',
    { tag: '@vue-nodes' },
    async ({ comfyPage }) => {
      const items = comfyPage.appMode.select.inputItems

      await comfyPage.vueNodes.selectNodes(['6', '7'])
      await comfyPage.command.executeCommand('Comfy.Graph.ConvertToSubgraph')

      await comfyPage.appMode.enterBuilder()
      await comfyPage.appMode.steps.goToInputs()
      await expect(items).toHaveCount(0)

      const prompts = comfyPage.vueNodes
        .getNodeByTitle('New Subgraph')
        .locator('.lg-node-widget')
      const count = await prompts.count()
      for (let i = 0; i < count; i++) {
        await expect(prompts.nth(i)).toBeVisible()
        await prompts.nth(i).click()
        await expect(items).toHaveCount(i + 1)
      }
    },
  )

  test('Can select outputs', async ({ comfyPage }) => {
    await comfyPage.appMode.enterBuilder()
    await comfyPage.appMode.steps.goToOutputs()

    await comfyPage.nodeOps
      .getNodeRefById('9')
      .then((ref) => ref.centerOnNode())
    const saveImage = await comfyPage.vueNodes.getNodeLocator('9')
    await saveImage.click()

    const items = comfyPage.appMode.select.inputItems
    await expect(items).toHaveCount(1)
  })

  test(
    'Can add description to widgets',
    { tag: '@vue-nodes' },
    async ({ comfyPage }) => {
      const descLocator =
        comfyPage.appMode.widgets.getWidgetDescription('6:text')

      await test.step('set up baseline app', async () => {
        await comfyPage.appMode.enterAppModeWithInputs([['6', 'text']])
        await expect(descLocator, 'Empty description hidden').toBeHidden()
      })

      const description = "Don't forget the massive fennec ears!"

      await test.step('Enter builder and add description', async () => {
        await comfyPage.appMode.enterBuilder()
        await comfyPage.appMode.steps.goToPreview()
        await expect(
          descLocator,
          'Display placeholder in builder',
        ).toBeVisible()

        await descLocator.dblclick()
        await descLocator.locator('input').fill(description)
        await descLocator.locator('input').blur()
        await expect(descLocator, 'Description updates').toHaveText(description)
      })

      await test.step('Exit builder and return to app mode', async () => {
        await comfyPage.appMode.footer.exitBuilder()
        await comfyPage.appMode.toggleAppMode()
        await expect(descLocator, 'Description displays').toHaveText(
          description,
        )
      })

      await test.step('Swap workflows to test persistance', async () => {
        await comfyPage.appMode.toggleAppMode()
        await comfyPage.menu.topbar.getTab(0).click()
        await comfyPage.menu.topbar.getTab(1).click()
        await comfyPage.appMode.toggleAppMode()
        await expect(descLocator, 'Description persists').toHaveText(
          description,
        )
      })
    },
  )

  test.describe('With errors enabled', () => {
    test.use({
      initialSettings: { 'Comfy.RightSidePanel.ShowErrorsTab': true },
    })

    test(
      'Can not select a node with an error',
      { tag: '@vue-nodes' },
      async ({ comfyPage }) => {
        test.slow()
        await comfyPage.workflow.loadWorkflow('default')

        const [checkpointLoader] =
          await comfyPage.nodeOps.getNodeRefsByTitle('Load Checkpoint')
        await new ExecutionHelper(comfyPage).mockValidationFailure({
          [String(checkpointLoader.id)]: {
            class_type: 'CheckpointLoaderSimple',
            dependent_outputs: [],
            errors: [
              {
                type: 'value_not_in_list',
                message: 'Value not in list',
                details: '',
                extra_info: { input_name: 'ckpt_name' },
              },
            ],
          },
        })
        await comfyPage.runButton.click()
        await dismissErrorOverlay(comfyPage)

        const items = comfyPage.appMode.select.inputItems
        await comfyPage.appMode.enterBuilder()
        await comfyPage.appMode.steps.goToInputs()
        await comfyPage.appMode.select.selectInputWidget(
          'Load Checkpoint',
          'ckpt_name',
        )

        await expect(items).toHaveCount(0)
      },
    )
  })

  test(
    'Can not select note nodes',
    { tag: '@vue-nodes' },
    async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow('nodes/note_nodes')

      const items = comfyPage.appMode.select.inputItems
      await comfyPage.appMode.enterBuilder()
      await comfyPage.appMode.steps.goToInputs()
      await comfyPage.appMode.select.selectInputWidget('Note', 'text')
      await comfyPage.appMode.select.selectInputWidget('Markdown Note', 'text')

      await expect(items).toHaveCount(0)
    },
  )

  test('Marks canvas readOnly', async ({ comfyPage }) => {
    await comfyPage.searchBoxV2.openByDoubleClickCanvas()
    await expect(
      comfyPage.searchBoxV2.input,
      'Canvas is initially editable',
    ).toBeVisible()
    await comfyPage.page.keyboard.press('Escape')

    await comfyPage.appMode.enterBuilder()
    await comfyPage.appMode.steps.goToInputs()

    await comfyPage.searchBoxV2.openByDoubleClickCanvas()
    await expect(
      comfyPage.searchBoxV2.input,
      'Entering builder makes the canvas readonly',
    ).toBeHidden()

    await comfyPage.page.keyboard.press('Space')
    await comfyPage.searchBoxV2.openByDoubleClickCanvas()
    await expect(
      comfyPage.searchBoxV2.input,
      'Canvas remains readonly after pressing space',
    ).toBeHidden()

    const ksampler = await comfyPage.vueNodes.getFixtureByTitle('KSampler')
    // oxlint-disable-next-line playwright/no-force-option -- Node container has conditional pointer-events:none that blocks actionability
    await ksampler.header.dblclick({ force: true })
    await expect(
      ksampler.titleEditor.input,
      'Double clicking node titles will not initiate a rename',
    ).toBeHidden()

    await comfyPage.page.keyboard.press('Escape')
    await comfyPage.searchBoxV2.openByDoubleClickCanvas()
    await expect(
      comfyPage.searchBoxV2.input,
      'Canvas is no longer readonly after exiting',
    ).toBeVisible()
  })
})
