import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { ModelImportProgressToast } from '@e2e/fixtures/components/ModelImportProgressToast'
import { platformFrameTest as test } from '@e2e/fixtures/platformFrameFixture'

async function startModelImport(page: Page) {
  await page.evaluate(() => {
    window.app!.api.dispatchCustomEvent('asset_download', {
      task_id: 'importing-model',
      asset_name: 'importing-model.safetensors',
      bytes_total: 1000,
      bytes_downloaded: 400,
      progress: 40,
      status: 'running',
    })
  })
}

test.describe('Platform frame over toasts', { tag: '@cloud' }, () => {
  test.describe.configure({ timeout: 120_000 })
  test.use({ viewport: { width: 1440, height: 900 } })

  test('keeps the Importing models toast off the frame until it closes', async ({
    page,
    platformFrame,
  }) => {
    const toast = new ModelImportProgressToast(page)
    await startModelImport(page)
    await expect(toast.root).toBeVisible()

    await platformFrame.openBuildWizard()
    await expect(toast.root).toBeHidden()

    const frame = page.getByTestId('platform-frame-host')
    await frame.getByRole('button', { name: 'Close' }).click()
    await expect(frame).toBeHidden()
    await expect(toast.root).toBeVisible()
  })
})
