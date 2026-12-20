import { expect } from '@playwright/test'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'

const HINT = /hold Alt \(Option on Mac\) while dropping/

test.describe('Alt-drop hint', { tag: '@workflow' }, () => {
  test('hints at Alt after a dropped image opens its workflow', async ({
    comfyPage,
  }) => {
    await comfyPage.dragDrop.dragAndDropFile('workflowInMedia/workflow.webp')

    await expect
      .poll(() => comfyPage.workflow.getActiveWorkflowPath())
      .toMatch(/(^|\/)workflow\.json$/)
    await expect(comfyPage.toast.withText(HINT)).toBeVisible()
  })

  test('does not hint when a plain image becomes a Load node', async ({
    comfyPage,
  }) => {
    const upload = comfyPage.page.waitForRequest((req) =>
      req.url().includes('/upload/'),
    )

    await comfyPage.dragDrop.dragAndDropFile('workflowInMedia/no_workflow.webp')

    await upload
    await expect
      .poll(
        async () =>
          (await comfyPage.nodeOps.getNodeRefsByType('LoadImage')).length,
        {
          message:
            'the drop step that would show the hint has finished: its Load node exists',
        },
      )
      .toBeGreaterThan(0)
    await expect(comfyPage.toast.withText(HINT)).toHaveCount(0)
  })
})
