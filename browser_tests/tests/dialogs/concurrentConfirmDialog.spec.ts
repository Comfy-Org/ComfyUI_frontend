import { expect } from '@playwright/test'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'

declare global {
  interface Window {
    __confirmOutcomes?: string[]
  }
}

test.describe('Concurrent confirm dialogs', () => {
  test('settles both promises when two confirmations are requested at once', async ({
    comfyPage,
  }) => {
    await comfyPage.page.evaluate(() => {
      window.__confirmOutcomes = []
      const { dialog } = window.app!.extensionManager
      const record = (label: string) => (value: boolean | null) => {
        window.__confirmOutcomes!.push(`${label}:${String(value)}`)
      }

      void dialog
        .confirm({ title: 'First', type: 'default', message: 'first request' })
        .then(record('first'))
      void dialog
        .confirm({
          title: 'Second',
          type: 'default',
          message: 'second request',
        })
        .then(record('second'))
    })

    const { root, confirm, reject } = comfyPage.confirmDialog
    await expect(root).toBeVisible()
    await expect(root).toContainText('first request')

    await confirm.click()

    await expect(
      root,
      'the queued second confirmation takes the freed dialog key instead of being lost',
    ).toContainText('second request')

    await reject.click()
    await expect(root).toBeHidden()

    await expect
      .poll(() => comfyPage.page.evaluate(() => window.__confirmOutcomes), {
        message:
          'cancel settles through onRemoved, the hook the queue releases on',
      })
      .toEqual(['first:true', 'second:null'])
  })
})
