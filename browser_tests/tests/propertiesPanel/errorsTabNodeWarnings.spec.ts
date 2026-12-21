import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'
import { openErrorsTab } from '@e2e/fixtures/helpers/ErrorsTabHelper'
import { TestIds } from '@e2e/fixtures/selectors'
import {
  backendPromptStatus,
  queueBackendPrompt,
  releaseExecutionWarning,
} from '@e2e/fixtures/utils/backendPrompt'

const BACKEND_RUN_TIMEOUT = 20_000

test.describe('Node warnings from a backend run', { tag: '@ui' }, () => {
  test.use({
    initialSettings: { 'Comfy.RightSidePanel.ShowErrorsTab': true },
  })

  test.describe(
    'page reloaded while the run is in progress',
    { tag: '@vue-nodes' },
    () => {
      test.describe.configure({ timeout: 60_000 })

      test('shows a warning the node sends after the reload', async ({
        comfyPage,
      }) => {
        await comfyPage.workflow.loadWorkflow('nodes/execution_warning', {
          nodes: {
            1: { widgets_values: ['Sent after reload', 1, false, true] },
          },
        })
        const promptId = await queueBackendPrompt(comfyPage)
        try {
          await expect
            .poll(() => backendPromptStatus(comfyPage, promptId), {
              timeout: BACKEND_RUN_TIMEOUT,
            })
            .toBe('running')

          await comfyPage.workflow.reloadAndWaitForApp()
        } finally {
          await releaseExecutionWarning(comfyPage, promptId)
        }
        await expect
          .poll(() => backendPromptStatus(comfyPage, promptId), {
            timeout: BACKEND_RUN_TIMEOUT,
          })
          .toBe('finished')

        await expect(comfyPage.vueNodes.getNodeInnerWrapper('1')).toHaveClass(
          /ring-warning/,
        )
        await openErrorsTab(comfyPage)
        await expect(
          comfyPage.page.getByText('Sent after reload'),
        ).toBeVisible()
      })

      test('shows an execution error the node raises after the reload', async ({
        comfyPage,
      }) => {
        await comfyPage.workflow.loadWorkflow('nodes/execution_warning', {
          nodes: {
            1: { widgets_values: ['Raised after reload', 0, true, true] },
          },
        })
        const promptId = await queueBackendPrompt(comfyPage)
        try {
          await expect
            .poll(() => backendPromptStatus(comfyPage, promptId), {
              timeout: BACKEND_RUN_TIMEOUT,
            })
            .toBe('running')

          await comfyPage.workflow.reloadAndWaitForApp()
        } finally {
          await releaseExecutionWarning(comfyPage, promptId)
        }
        await expect
          .poll(() => backendPromptStatus(comfyPage, promptId), {
            timeout: BACKEND_RUN_TIMEOUT,
          })
          .toBe('finished')

        await openErrorsTab(comfyPage)
        await expect(
          comfyPage.page.getByText('Raised after reload then failed').first(),
        ).toBeVisible()
      })
    },
  )

  test(
    'closes the error overlay once the only real error is fixed',
    { tag: '@vue-nodes' },
    async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow(
        'nodes/execution_warning_unconnected_preview',
      )
      const overlay = comfyPage.page.getByTestId(TestIds.dialogs.errorOverlay)

      await comfyPage.command.executeCommand('Comfy.QueuePrompt')
      await expect(comfyPage.vueNodes.getNodeInnerWrapper('1')).toHaveClass(
        /ring-warning/,
      )
      await expect(overlay).toContainText(/required input/i)

      const warningNode = await comfyPage.nodeOps.getNodeRefById(1)
      const previewNode = await comfyPage.nodeOps.getNodeRefById(2)
      await warningNode.connectOutput(0, previewNode, 0)
      await expect(comfyPage.vueNodes.getNodeInnerWrapper('2')).not.toHaveClass(
        /ring-destructive/,
      )

      await expect(overlay).toBeHidden()
    },
  )

  test(
    'rings the interior node only in the subgraph instance that warned',
    { tag: ['@vue-nodes', '@subgraph'] },
    async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow(
        'subgraphs/shared-subgraph-instance-warning',
      )
      const promptId = await queueBackendPrompt(comfyPage)
      await expect
        .poll(() => backendPromptStatus(comfyPage, promptId), {
          timeout: BACKEND_RUN_TIMEOUT,
        })
        .toBe('finished')
      await expect(comfyPage.vueNodes.getNodeInnerWrapper('5')).toHaveClass(
        /ring-warning/,
      )
      await expect(
        comfyPage.vueNodes.getNodeInnerWrapper('6'),
        'the quiet host sent no warning',
      ).not.toHaveClass(/ring-warning/)

      await comfyPage.vueNodes.enterSubgraph('6')
      await expect(comfyPage.vueNodes.getNodeLocator('3')).toBeVisible()

      await expect(comfyPage.vueNodes.getNodeInnerWrapper('3')).not.toHaveClass(
        /ring-warning/,
      )
    },
  )
})
