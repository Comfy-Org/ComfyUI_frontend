import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { desktopModelDownloadFixture as test } from '@e2e/fixtures/desktopModelDownloadFixture'
import { cleanupFakeModel } from '@e2e/fixtures/helpers/ErrorsTabHelper'
import { TestIds } from '@e2e/fixtures/selectors'
import { expect } from '@playwright/test'

async function loadWorkflowAndOpenErrorsTab(
  comfyPage: ComfyPage,
  workflow: string,
) {
  await comfyPage.workflow.loadWorkflow(workflow)
  const dialog = comfyPage.page.getByTestId(TestIds.dialogs.missingModelsDialog)
  await expect(dialog).toBeVisible()
  await dialog.getByTestId(TestIds.dialogs.missingModelsDialogNotNow).click()
  await expect(dialog).toBeHidden()

  const errorOverlay = comfyPage.page.getByTestId(TestIds.dialogs.errorOverlay)
  await expect(errorOverlay).toBeVisible()
  await errorOverlay.getByTestId(TestIds.dialogs.errorOverlaySeeErrors).click()
  await expect(errorOverlay).toBeHidden()
}

test.describe('Desktop missing model download', { tag: '@desktop' }, () => {
  test.use({ initialSettings: { 'Comfy.RightSidePanel.ShowErrorsTab': true } })

  test.beforeEach(async ({ comfyPage }) => {
    await cleanupFakeModel(comfyPage)
  })

  test('downloads every missing model from the dialog instead of the overlay', async ({
    comfyPage,
    modelDownloadHost,
  }) => {
    await comfyPage.workflow.loadWorkflow('missing/missing_models')
    const dialog = comfyPage.page.getByTestId(
      TestIds.dialogs.missingModelsDialog,
    )
    await expect(dialog).toBeVisible()
    await expect(
      comfyPage.page.getByTestId(TestIds.dialogs.errorOverlay),
    ).toBeHidden()

    await dialog
      .getByTestId(TestIds.dialogs.missingModelsDialogDownloadAll)
      .click()

    await expect
      .poll(() => modelDownloadHost.downloads())
      .toEqual([
        {
          url: 'http://localhost:8188/api/devtools/fake_model.safetensors',
          filename: 'fake_model.safetensors',
          directory: 'checkpoints',
        },
      ])
  })

  test('brings the overlay back when the dialog is put off', async ({
    comfyPage,
    modelDownloadHost,
  }) => {
    await loadWorkflowAndOpenErrorsTab(comfyPage, 'missing/missing_models')

    await expect(
      comfyPage.page.getByTestId(TestIds.dialogs.missingModelsGroup),
    ).toBeVisible()
    expect(await modelDownloadHost.downloads()).toEqual([])
  })

  test('shows download progress on the missing model row until it completes', async ({
    comfyPage,
    modelDownloadHost,
  }) => {
    const fakeModel = {
      id: 'job-1',
      url: 'http://localhost:8188/api/devtools/fake_model.safetensors',
      filename: 'fake_model.safetensors',
      directory: 'checkpoints',
      progress: 0,
    }
    await loadWorkflowAndOpenErrorsTab(comfyPage, 'missing/missing_models')
    const group = comfyPage.page.getByTestId(TestIds.dialogs.missingModelsGroup)
    await group.getByTestId(TestIds.dialogs.missingModelDownload).click()
    await expect.poll(() => modelDownloadHost.downloads()).toHaveLength(1)

    await test.step('progress replaces the Download button', async () => {
      await modelDownloadHost.emitProgress({ ...fakeModel, status: 'pending' })
      await modelDownloadHost.emitProgress({
        ...fakeModel,
        status: 'downloading',
        progress: 0.5,
        receivedBytes: 512 * 1024 * 1024,
        totalBytes: 1024 * 1024 * 1024,
      })

      await expect(
        group.getByRole('progressbar', {
          name: 'Downloading fake_model.safetensors',
        }),
      ).toHaveAttribute('aria-valuetext', '512 MB / 1 GB')
      await expect(
        group.getByTestId(TestIds.dialogs.missingModelDownload),
      ).toBeHidden()
    })

    await test.step('completion re-checks and offers the download again while the file is still missing', async () => {
      await modelDownloadHost.emitProgress({
        ...fakeModel,
        status: 'completed',
        progress: 1,
      })

      await expect(
        group.getByTestId(TestIds.dialogs.missingModelDownload),
      ).toBeVisible()
      await expect(group.getByRole('progressbar')).toBeHidden()
    })
  })

  test('shows a download started outside the errors tab', async ({
    comfyPage,
    modelDownloadHost,
  }) => {
    await loadWorkflowAndOpenErrorsTab(comfyPage, 'missing/missing_models')
    const group = comfyPage.page.getByTestId(TestIds.dialogs.missingModelsGroup)
    await expect(
      group.getByTestId(TestIds.dialogs.missingModelDownload),
    ).toBeVisible()

    await modelDownloadHost.emitProgress({
      id: 'template-job',
      url: 'http://localhost:8188/api/devtools/fake_model.safetensors',
      filename: 'fake_model.safetensors',
      directory: 'checkpoints',
      status: 'downloading',
      progress: 0.25,
      receivedBytes: 256 * 1024 * 1024,
      totalBytes: 1024 * 1024 * 1024,
    })

    await expect(
      group.getByRole('progressbar', {
        name: 'Downloading fake_model.safetensors',
      }),
    ).toHaveAttribute('aria-valuenow', '25')
    expect(await modelDownloadHost.downloads()).toEqual([])
  })

  test('pauses and cancels a running download from the missing model row', async ({
    comfyPage,
    modelDownloadHost,
  }) => {
    const fakeModel = {
      id: 'job-1',
      url: 'http://localhost:8188/api/devtools/fake_model.safetensors',
      filename: 'fake_model.safetensors',
      directory: 'checkpoints',
      progress: 0.5,
      receivedBytes: 512,
      totalBytes: 1024,
    }
    await loadWorkflowAndOpenErrorsTab(comfyPage, 'missing/missing_models')
    const group = comfyPage.page.getByTestId(TestIds.dialogs.missingModelsGroup)
    await modelDownloadHost.emitProgress({
      ...fakeModel,
      status: 'downloading',
    })

    await test.step('pause hands the job id to the host', async () => {
      await group
        .getByRole('button', {
          name: 'Pause download for fake_model.safetensors',
        })
        .click()
      await modelDownloadHost.emitProgress({ ...fakeModel, status: 'paused' })

      await expect(
        group.getByRole('button', {
          name: 'Resume download for fake_model.safetensors',
        }),
      ).toBeVisible()
    })

    await test.step('cancel offers the download again', async () => {
      await group
        .getByRole('button', {
          name: 'Cancel download for fake_model.safetensors',
        })
        .click()
      await modelDownloadHost.emitProgress({
        ...fakeModel,
        status: 'cancelled',
      })

      await expect(
        group.getByTestId(TestIds.dialogs.missingModelDownload),
      ).toBeVisible()
      await expect
        .poll(() => modelDownloadHost.controls())
        .toEqual([
          { action: 'pause', ref: 'job-1' },
          { action: 'cancel', ref: 'job-1' },
        ])
    })
  })

  test.describe('with a paused download the host already holds', () => {
    test.use({
      heldModelDownloads: [
        {
          id: 'held-job',
          url: 'http://localhost:8188/api/devtools/fake_model.safetensors',
          filename: 'fake_model.safetensors',
          directory: 'checkpoints',
          status: 'paused',
          progress: 0.5,
          receivedBytes: 512,
          totalBytes: 1024,
        },
      ],
    })

    test('shows it as paused and resumes it from the missing model row', async ({
      comfyPage,
      modelDownloadHost,
    }) => {
      await loadWorkflowAndOpenErrorsTab(comfyPage, 'missing/missing_models')
      const group = comfyPage.page.getByTestId(
        TestIds.dialogs.missingModelsGroup,
      )

      await group
        .getByRole('button', {
          name: 'Resume download for fake_model.safetensors',
        })
        .click()

      await expect
        .poll(() => modelDownloadHost.controls())
        .toEqual([{ action: 'resume', ref: 'held-job' }])
      expect(await modelDownloadHost.downloads()).toEqual([])
    })
  })
})
