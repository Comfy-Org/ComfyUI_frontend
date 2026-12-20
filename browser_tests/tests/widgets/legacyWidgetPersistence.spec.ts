import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'

const SAVED_COMBO_WORKFLOW = 'legacy-combo-persistence'

test.describe(
  'Legacy widget persistence',
  { tag: ['@widget', '@workflow'] },
  () => {
    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.workflow.setupWorkflowsDirectory({})
    })

    test.afterEach(async ({ comfyPage }) => {
      await comfyPage.workflow.setupWorkflowsDirectory({})
    })

    test('preserves a non-default combo selection after save and reload', async ({
      comfyPage,
    }) => {
      await test.step('select a non-default scheduler and save', async () => {
        await comfyPage.workflow.loadWorkflow('vueNodes/linked-int-widget')
        const [ksampler] = await comfyPage.nodeOps.getNodeRefsByType('KSampler')
        const scheduler = await ksampler.getWidgetByName('scheduler')

        await expect.poll(() => scheduler.getValue()).toBe('simple')

        await scheduler.click()
        await comfyPage.page
          .getByRole('menuitem', { name: 'karras', exact: true })
          .click()
        await expect.poll(() => scheduler.getValue()).toBe('karras')
        await comfyPage.menu.topbar.saveWorkflow(SAVED_COMBO_WORKFLOW)
      })

      await test.step('drop every local draft and reload', async () => {
        await expect
          .poll(() => comfyPage.workflow.isCurrentWorkflowModified())
          .toBe(false)
        await comfyPage.menu.topbar.closeWorkflowTab(SAVED_COMBO_WORKFLOW)
        await comfyPage.workflow.clearPersistedDrafts()
        await comfyPage.workflow.reloadAndWaitForApp()
      })

      await test.step('reopen the saved file and read the scheduler', async () => {
        const workflowsTab = comfyPage.menu.workflowsTab
        await workflowsTab.open()
        await workflowsTab.getPersistedItem(SAVED_COMBO_WORKFLOW).click()
        await comfyPage.workflow.waitForActiveWorkflow()
        await comfyPage.workflow.waitForWorkflowIdle()

        await expect
          .poll(() => comfyPage.workflow.getActiveWorkflowPath())
          .toBe(`workflows/${SAVED_COMBO_WORKFLOW}.json`)

        const [reloadedKsampler] =
          await comfyPage.nodeOps.getNodeRefsByType('KSampler')
        await expect
          .poll(async () =>
            (await reloadedKsampler.getWidgetByName('scheduler')).getValue(),
          )
          .toBe('karras')
      })
    })

    test('preserves exact multiline paragraphs after save and reload', async ({
      comfyPage,
    }) => {
      const paragraphs =
        'First paragraph: [subject] & café.\n\nSecond paragraph: <end> #100%.'
      await comfyPage.workflow.loadWorkflow('widgets/multiline_single_node')
      const textarea = comfyPage.page.getByRole('textbox', {
        name: 'text',
        exact: true,
      })

      await test.step('type the paragraphs and save', async () => {
        await textarea.fill(paragraphs)
        await expect(textarea).toHaveValue(paragraphs)
        await comfyPage.menu.topbar.saveWorkflow('legacy-multiline-persistence')
      })

      await test.step('reload and read the exact paragraphs', async () => {
        await comfyPage.workflow.reloadAndWaitForApp()

        await expect(
          comfyPage.page.getByRole('textbox', { name: 'text', exact: true }),
        ).toHaveValue(paragraphs)
        const node = await comfyPage.nodeOps.getNodeRefById(1)
        await expect
          .poll(async () => (await node.getWidgetByName('text')).getValue())
          .toBe(paragraphs)
      })
    })
  },
)
