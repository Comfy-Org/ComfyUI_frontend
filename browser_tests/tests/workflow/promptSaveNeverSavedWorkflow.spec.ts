import { expect } from '@playwright/test'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { collectConsoleErrors } from '@e2e/fixtures/utils/consoleErrorCollector'

test.describe('Save a never-saved workflow', { tag: ['@ui'] }, () => {
  test.beforeEach(async ({ comfyPage }) => {
    await comfyPage.workflow.setupWorkflowsDirectory({})
  })

  test('first Save on a fresh workflow completes without an uncaught crash', async ({
    comfyPage,
  }) => {
    await expect
      .poll(() => comfyPage.menu.topbar.getTabNames())
      .toEqual(['Unsaved Workflow'])

    const consoleErrors = collectConsoleErrors(comfyPage.page)
    try {
      const workflowName = `promptSave-first-save-${test.info().title}`
      await comfyPage.menu.topbar.saveWorkflow(workflowName)

      await expect
        .poll(() => comfyPage.menu.topbar.getTabNames())
        .toEqual([workflowName])

      expect(
        consoleErrors.errors.filter((error) =>
          error.startsWith('Uncaught page error:'),
        ),
        'Save must not surface an uncaught page error (see PR #18121)',
      ).toEqual([])
      expect(
        consoleErrors.errors.filter((error) =>
          error.includes('useDialogService'),
        ),
        'promptSave() must not crash on the dialogService import (see PR #18121)',
      ).toEqual([])
    } finally {
      consoleErrors.stop()
    }
  })
})
