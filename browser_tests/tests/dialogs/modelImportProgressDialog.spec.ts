import type { TaskResponse } from '@comfyorg/api-client/taskSchema'
import {
  comfyPageFixture,
  comfyExpect as expect,
} from '@e2e/fixtures/ComfyPage'
import { modelImportProgressFixture } from '@e2e/fixtures/modelImportProgressFixture'
import { TestIds } from '@e2e/fixtures/selectors'
import { expectElementScreenshot } from '@e2e/fixtures/utils/screenshotRegion'
import { mergeTests } from '@playwright/test'

const test = mergeTests(comfyPageFixture, modelImportProgressFixture)

test.describe('Model import progress toast', { tag: ['@screenshot'] }, () => {
  test('filters failed imports through the popover above the expanded toast', async ({
    modelImportProgress,
  }) => {
    await modelImportProgress.expand()
    await expect(
      modelImportProgress.job('completed-model.safetensors'),
    ).toBeVisible()
    await expect(
      modelImportProgress.job('failed-model.safetensors'),
    ).toBeVisible()

    await modelImportProgress.filterBy('Failed')

    await expect(
      modelImportProgress.job('completed-model.safetensors'),
    ).toBeHidden()
    await expect(
      modelImportProgress.job('failed-model.safetensors'),
    ).toBeVisible()
  })

  test('keeps a panel reachable when expanded panels outgrow a short viewport', async ({
    comfyPage,
    modelImportProgress,
  }) => {
    await comfyPage.page.setViewportSize({ width: 1280, height: 360 })
    await comfyPage.assets.dispatchExport({
      task_id: 'stacked-export',
      export_name: 'outputs.zip',
      assets_total: 4,
      assets_attempted: 1,
      assets_failed: 0,
      bytes_total: 1000,
      bytes_processed: 250,
      progress: 0.25,
      status: 'running',
    })
    const exportPanel = comfyPage.page
      .getByTestId(TestIds.toast.panel)
      .filter({ hasText: 'Exporting Assets' })

    await modelImportProgress.expand()
    await exportPanel.getByRole('button', { name: 'Expand' }).click()
    await modelImportProgress.filterBy('Failed')
    await expect(
      modelImportProgress.job('completed-model.safetensors'),
    ).toBeHidden()

    const panelBounds = await modelImportProgress.root.boundingBox()
    const collapseBounds = await modelImportProgress.root
      .getByRole('button', { name: 'Collapse' })
      .boundingBox()
    expect(panelBounds).not.toBeNull()
    expect(collapseBounds).not.toBeNull()
    expect(
      collapseBounds!.y + collapseBounds!.height,
      'the footer must not be clipped by a squashed panel',
    ).toBeLessThanOrEqual(panelBounds!.y + panelBounds!.height)
  })

  test('recovers from a premature failed status once the backend silently retries and completes it (PM-1302)', async ({
    comfyPage,
  }) => {
    const { page } = comfyPage
    const taskId = 'pm-1302-repro-task'
    const assetName = 'stuck-model.safetensors'

    await test.step('show a running model import', async () => {
      await comfyPage.assets.dispatchDownload({
        task_id: taskId,
        asset_name: assetName,
        bytes_total: 1000,
        bytes_downloaded: 200,
        progress: 0.2,
        status: 'running',
      })

      await expect(
        comfyPage.toast.panels.getByText('Importing Models', { exact: true }),
      ).toBeVisible()
    })

    const failedFooterText = comfyPage.toast.panels.getByText(
      '1 download failed',
      { exact: true },
    )

    await test.step('show the retryable failure reported by the backend', async () => {
      await comfyPage.assets.dispatchDownload({
        task_id: taskId,
        asset_name: assetName,
        bytes_total: 1000,
        bytes_downloaded: 200,
        progress: 0.2,
        status: 'failed',
        error: 'Source server error',
      })

      await expect(failedFooterText).toBeVisible()
    })

    await test.step('recover after the backend retry succeeds', async () => {
      await comfyPage.assets.dispatchDownload({
        task_id: taskId,
        asset_name: assetName,
        asset_id: 'asset-pm-1302',
        bytes_total: 1000,
        bytes_downloaded: 1000,
        progress: 1,
        status: 'completed',
      })
      await comfyPage.nextFrame()

      await expect(failedFooterText).toBeHidden()
      await expect(
        comfyPage.toast.panels.getByText('All downloads completed', {
          exact: true,
        }),
      ).toBeVisible()
    })

    const toast = page
      .getByTestId(TestIds.toast.panel)
      .filter({ hasText: 'All downloads completed' })

    await expectElementScreenshot(
      toast,
      'model-import-progress-toast-recovered-completed.png',
      { mask: [toast.locator('.timestamp')] },
    )
  })

  test('a failed download toast can still be manually dismissed when no later recovery message arrives (PM-1302)', async ({
    comfyPage,
  }) => {
    const { page } = comfyPage
    const taskId = 'pm-1302-dismiss-task'
    const assetName = 'stuck-model.safetensors'

    await test.step('show a failed model import', async () => {
      await comfyPage.assets.dispatchDownload({
        task_id: taskId,
        asset_name: assetName,
        bytes_total: 1000,
        bytes_downloaded: 200,
        progress: 0.2,
        status: 'running',
      })
      await comfyPage.assets.dispatchDownload({
        task_id: taskId,
        asset_name: assetName,
        bytes_total: 1000,
        bytes_downloaded: 200,
        progress: 0.2,
        status: 'failed',
        error: 'Source server error',
      })
    })

    const toast = page
      .getByTestId(TestIds.toast.panel)
      .filter({ hasText: '1 download failed' })
    await expect(toast).toBeVisible()
    await expect(
      comfyPage.toast.panels.getByText('1 download failed', { exact: true }),
    ).toBeVisible()

    await test.step('dismiss the failed model import', async () => {
      await toast.getByRole('button', { name: 'Close' }).click()
      await expect(toast).toBeHidden()
    })
  })

  test('cancels a running download and renders the backend terminal state (PM-1309)', async ({
    comfyPage,
  }) => {
    const { page } = comfyPage
    const taskId = '1396cc07-bab2-4f12-9b54-741f83f9224c'
    const assetName = 'cancelled-model.safetensors'
    let releaseCancellation!: () => void
    const cancellationReady = new Promise<void>((resolve) => {
      releaseCancellation = resolve
    })
    const cancellationResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith(`/tasks/${taskId}`) &&
        response.request().method() === 'DELETE',
    )
    await page.route(`**/tasks/${taskId}`, async (route) => {
      if (route.request().method() === 'DELETE') {
        await cancellationReady
        await route.fulfill({ status: 204 })
        return
      }

      await route.fulfill({
        json: {
          id: taskId,
          idempotency_key: taskId,
          task_name: 'task:download_file',
          payload: {},
          status: 'running',
          create_time: new Date().toISOString(),
          update_time: new Date().toISOString(),
        } satisfies TaskResponse,
      })
    })

    await test.step('show the running download', async () => {
      await comfyPage.assets.dispatchDownload({
        task_id: taskId,
        asset_name: assetName,
        bytes_total: 1000,
        bytes_downloaded: 200,
        progress: 0.2,
        status: 'running',
      })
    })

    const toast = page
      .getByTestId(TestIds.toast.panel)
      .filter({ hasText: assetName })
    await expect(toast).toBeVisible()

    await test.step('cancel from the keyboard and keep focus in the toast', async () => {
      await toast.getByRole('button', { name: 'Expand' }).click()
      await expect(
        toast.getByRole('button', { name: 'Collapse' }),
      ).toBeVisible()
      const cancelButton = toast.getByRole('button', {
        name: 'Cancel Download',
      })
      await expect(cancelButton).toBeVisible()
      await cancelButton.press('Enter')
      try {
        await expect(cancelButton).toBeDisabled()
        await expect(cancelButton).toHaveCSS('opacity', '0.5')
        await expect(cancelButton).toBeFocused()
      } finally {
        releaseCancellation()
      }

      const response = await cancellationResponse
      expect(response.status()).toBe(204)
      await expect(
        toast.getByText('Canceled', { exact: true }).first(),
      ).toBeVisible()
      await expect(toast.getByRole('button', { name: 'Close' })).toBeVisible()
      await expect(
        toast.getByRole('button', { name: 'Collapse' }),
      ).toBeFocused()
    })

    await test.step('keep the terminal backend state rendered', async () => {
      await comfyPage.assets.dispatchDownload({
        task_id: taskId,
        asset_name: assetName,
        bytes_total: 1000,
        bytes_downloaded: 200,
        progress: 0.2,
        status: 'cancelled',
      })

      await expect(
        toast.getByText('Canceled', { exact: true }).first(),
      ).toBeVisible()
      await expect(
        toast.getByRole('button', { name: 'Cancel Download' }),
      ).toBeHidden()
      await expect(toast.getByRole('button', { name: 'Close' })).toBeVisible()
    })
  })

  test('a cancelled download whose task row is purged can still be dismissed', async ({
    comfyPage,
  }) => {
    test.setTimeout(60_000)

    const { page } = comfyPage
    const taskId = '1396cc07-bab2-4f12-9b54-741f83f9224d'
    const assetName = 'purged-model.safetensors'
    await page.route(`**/tasks/${taskId}`, async (route) => {
      if (route.request().method() === 'DELETE') {
        await route.fulfill({ status: 204 })
        return
      }
      await route.fulfill({ status: 404, json: { detail: 'Task not found' } })
    })

    const toast = page
      .getByTestId(TestIds.toast.panel)
      .filter({ hasText: assetName })

    await test.step('cancel a running download', async () => {
      await comfyPage.assets.dispatchDownload({
        task_id: taskId,
        asset_name: assetName,
        bytes_total: 1000,
        bytes_downloaded: 200,
        progress: 0.2,
        status: 'running',
      })

      await expect(toast).toBeVisible()
      await toast.getByRole('button', { name: 'Expand' }).click()
      await toast.getByRole('button', { name: 'Cancel Download' }).click()

      await expect(
        toast.getByText('Canceled', { exact: true }).first(),
      ).toBeVisible()
      await expect(toast.getByRole('button', { name: 'Close' })).toBeVisible()
    })

    await test.step('settle the cancellation once the task lookup 404s', async () => {
      await page.waitForResponse(
        (response) =>
          response.url().endsWith(`/tasks/${taskId}`) &&
          response.request().method() === 'GET',
        { timeout: 30_000 },
      )

      await expect(toast.getByRole('button', { name: 'Close' })).toBeVisible()
    })

    await test.step('dismiss the settled cancellation', async () => {
      await toast.getByRole('button', { name: 'Close' }).click()
      await expect(toast).toBeHidden()
    })
  })

  test('a dismissed unconfirmed cancellation stays hidden from late progress', async ({
    comfyPage,
  }) => {
    test.setTimeout(30_000)
    const { page } = comfyPage
    const taskId = '1396cc07-bab2-4f12-9b54-741f83f9224e'
    const assetName = 'unconfirmed-cancel-model.safetensors'
    await page.route(`**/tasks/${taskId}`, async (route) => {
      if (route.request().method() === 'DELETE') {
        await route.fulfill({ status: 204 })
        return
      }
      await route.fulfill({
        json: {
          id: taskId,
          idempotency_key: taskId,
          task_name: 'task:download_file',
          payload: {},
          status: 'running',
          create_time: new Date().toISOString(),
          update_time: new Date().toISOString(),
        } satisfies TaskResponse,
      })
    })

    await comfyPage.assets.dispatchDownload({
      task_id: taskId,
      asset_name: assetName,
      bytes_total: 1000,
      bytes_downloaded: 200,
      progress: 0.2,
      status: 'running',
    })

    const toast = page
      .getByTestId(TestIds.toast.panel)
      .filter({ hasText: assetName })
    await expect(toast).toBeVisible()
    await toast.getByRole('button', { name: 'Expand' }).click()
    const cancellation = page.waitForResponse(
      (candidate) =>
        candidate.url().endsWith(`/tasks/${taskId}`) &&
        candidate.request().method() === 'DELETE',
    )
    await toast.getByRole('button', { name: 'Cancel Download' }).click()
    await cancellation
    await expect(
      toast.getByText('Canceled', { exact: true }).first(),
    ).toBeVisible()

    const advanceReconciliation = async () => {
      const response = page.waitForResponse(
        (candidate) =>
          candidate.url().endsWith(`/tasks/${taskId}`) &&
          candidate.request().method() === 'GET',
      )
      await (await response).finished()
    }
    await advanceReconciliation()
    await expect(
      toast.getByText('Canceled', { exact: true }).first(),
    ).toBeVisible()
    await toast.getByRole('button', { name: 'Close' }).click()
    await expect(toast).toBeHidden()

    await comfyPage.assets.dispatchDownload({
      task_id: taskId,
      asset_name: assetName,
      bytes_total: 1000,
      bytes_downloaded: 750,
      progress: 0.75,
      status: 'running',
    })
    await expect(toast).toBeHidden()
  })

  test('closing a failed download while polling does not reopen its toast', async ({
    comfyPage,
  }) => {
    const { page } = comfyPage
    const taskId = '1396cc07-bab2-4f12-9b54-741f83f9224b'
    const assetName = 'failed-model.safetensors'
    let releaseResponse!: () => void
    const responseReady = new Promise<void>((resolve) => {
      releaseResponse = resolve
    })
    const response: TaskResponse = {
      id: taskId,
      idempotency_key: taskId,
      task_name: 'task:download_file',
      payload: {},
      status: 'failed',
      error_message: 'Download failed',
      create_time: new Date().toISOString(),
      update_time: new Date().toISOString(),
    }
    await page.route(`**/tasks/${taskId}`, async (route) => {
      await responseReady
      await route.fulfill({ json: response })
    })

    await test.step('start reconciling a failed model import', async () => {
      await page.clock.install()
      await comfyPage.assets.dispatchDownload({
        task_id: taskId,
        asset_name: assetName,
        bytes_total: 1000,
        bytes_downloaded: 200,
        progress: 0.2,
        status: 'failed',
        error: 'Source server error',
      })
      const request = page.waitForRequest(`**/tasks/${taskId}`)
      await page.clock.runFor(10_000)
      await request
    })

    const toast = page
      .getByTestId(TestIds.toast.panel)
      .filter({ hasText: '1 download failed' })

    await test.step('dismiss the model import during reconciliation', async () => {
      await toast.getByRole('button', { name: 'Close' }).click()
      await expect(toast).toBeHidden()
    })

    await test.step('keep the model import dismissed after polling settles', async () => {
      const completedResponse = page.waitForResponse(`**/tasks/${taskId}`)
      releaseResponse()
      await (await completedResponse).finished()
      await page.clock.runFor(100)

      await expect(toast).toBeHidden()
    })
  })
})
