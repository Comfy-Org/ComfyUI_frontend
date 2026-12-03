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
      status: 'running'
    })
  })
}

async function topLayerAt(page: Page, x: number, y: number) {
  return page.evaluate(
    ([pointX, pointY]) => {
      const hitEverything = document.createElement('style')
      hitEverything.textContent = '* { pointer-events: auto !important; }'
      document.head.append(hitEverything)
      const top = document.elementFromPoint(pointX, pointY)
      hitEverything.remove()
      if (top?.closest('[data-toast-dock]')) return 'toast'
      if (top?.closest('[data-slot="dialog-portal"]')) return 'frame'
      return 'other'
    },
    [x, y] as const
  )
}

test.describe('Platform frame over toasts', { tag: '@cloud' }, () => {
  test.describe.configure({ timeout: 120_000 })
  test.use({ viewport: { width: 1440, height: 900 } })

  test('shows the frame over the Importing models toast', async ({
    page,
    platformFrame
  }) => {
    const toast = new ModelImportProgressToast(page)
    await startModelImport(page)
    await expect(toast.root).toBeVisible()
    const box = await toast.root.boundingBox()
    if (!box) throw new Error('The Importing models toast has no box')

    await platformFrame.openBuildWizard()

    await expect
      .poll(() => topLayerAt(page, box.x + 24, box.y + box.height / 2))
      .toBe('frame')
  })
})
