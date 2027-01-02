import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { PropertiesPanel } from '@e2e/fixtures/components/PropertiesPanel'
import type { WorkflowOverrides } from '@e2e/fixtures/helpers/WorkflowHelper'
import { TestIds } from '@e2e/fixtures/selectors'
import type { Response } from '@playwright/test'
import { expect } from '@playwright/test'

export async function waitForErrorOverlay(comfyPage: ComfyPage) {
  const overlay = comfyPage.page.getByTestId(TestIds.dialogs.errorOverlay)
  const missingModelsDialog = comfyPage.page.getByTestId(
    TestIds.dialogs.missingModelsDialog,
  )
  await expect(overlay.or(missingModelsDialog)).toBeVisible()
  if (await missingModelsDialog.isVisible()) {
    await missingModelsDialog
      .getByTestId(TestIds.dialogs.missingModelsDialogNotNow)
      .click()
    await expect(missingModelsDialog).toBeHidden()
  }
  await expect(overlay).toBeVisible()
  return overlay
}

/** Dismiss the error overlay (the floating dialog with the dismiss button). */
export async function dismissErrorOverlay(comfyPage: ComfyPage): Promise<void> {
  const overlay = await waitForErrorOverlay(comfyPage)
  await overlay.getByTestId(TestIds.dialogs.errorOverlayDismiss).click()
  await expect(overlay).toBeHidden()
}

export async function loadWorkflowAndOpenErrorsTab(
  comfyPage: ComfyPage,
  workflow: string,
  overrides?: WorkflowOverrides,
) {
  await comfyPage.workflow.loadWorkflow(workflow, overrides)

  const overlay = comfyPage.page.getByTestId(TestIds.dialogs.errorOverlay)
  const keepWorking = comfyPage.page
    .getByTestId(TestIds.dialogs.missingModelsDialog)
    .getByTestId(TestIds.dialogs.missingModelsDialogKeepWorking)
  const notNow = comfyPage.page
    .getByTestId(TestIds.dialogs.missingModelsDialog)
    .getByTestId(TestIds.dialogs.missingModelsDialogNotNow)
  await expect(overlay.or(notNow).or(keepWorking)).toBeVisible()
  if (await keepWorking.isVisible()) {
    await keepWorking.click()
    await expect(keepWorking).toBeHidden()
    await openErrorsTab(comfyPage)
    return
  }

  const errorOverlay = await waitForErrorOverlay(comfyPage)
  await errorOverlay.getByTestId(TestIds.dialogs.errorOverlaySeeErrors).click()
  await expect(errorOverlay).toBeHidden()
}

/** Queue a workflow that fails at runtime and open its Errors tab. */
export async function queueWorkflowAndOpenExecutionErrors(
  comfyPage: ComfyPage,
  workflow = 'nodes/execution_error',
) {
  await comfyPage.workflow.loadWorkflow(workflow)
  await comfyPage.command.executeCommand('Comfy.QueuePrompt')

  const errorOverlay = comfyPage.page.getByTestId(TestIds.dialogs.errorOverlay)
  await expect(errorOverlay).toBeVisible()
  await errorOverlay.getByTestId(TestIds.dialogs.errorOverlaySeeErrors).click()
  await expect(errorOverlay).toBeHidden()
}

export async function openErrorsTab(comfyPage: ComfyPage) {
  const panel = new PropertiesPanel(comfyPage.page)
  await panel.open(comfyPage.actionbar.propertiesButton)

  const errorsTab = comfyPage.page.getByTestId(
    TestIds.propertiesPanel.errorsTab,
  )
  await expect(errorsTab).toBeVisible()
  await errorsTab.click()
}

export async function expectNoErrorUiAfterVerification(
  comfyPage: ComfyPage,
  panel: PropertiesPanel,
  verificationResponse?: Promise<Response>,
  observationMs = 2_000,
): Promise<void> {
  const overlay = comfyPage.page.getByTestId(TestIds.dialogs.errorOverlay)
  const readiness =
    verificationResponse &&
    (await Promise.race([
      verificationResponse.then(() => 'verification' as const),
      overlay.waitFor({ state: 'visible' }).then(() => 'error-ui' as const),
      panel.errorsTab
        .waitFor({ state: 'visible' })
        .then(() => 'error-ui' as const),
    ]))
  let sawErrorUi = readiness === 'error-ui'
  const startedAt = Date.now()

  await expect
    .poll(
      async () => {
        sawErrorUi =
          sawErrorUi ||
          (await overlay.isVisible()) ||
          (await panel.errorsTab.isVisible())

        return {
          observed: Date.now() - startedAt >= observationMs,
          sawErrorUi,
        }
      },
      {
        timeout: observationMs + 1_000,
        intervals: [100],
      },
    )
    .toEqual({
      observed: true,
      sawErrorUi: false,
    })
}

/**
 * Remove the fake model file from the backend so it is detected as missing.
 * Fixture URLs (e.g. http://localhost:8188/...) are not actually downloaded
 * during tests — they only serve as metadata for the missing model UI.
 */
export async function cleanupFakeModel(comfyPage: ComfyPage) {
  await expect
    .poll(() =>
      comfyPage.page.evaluate(async (url: string) => {
        const response = await fetch(`${url}/api/devtools/cleanup_fake_model`)
        return response.ok
      }, comfyPage.url),
    )
    .toBeTruthy()
}
