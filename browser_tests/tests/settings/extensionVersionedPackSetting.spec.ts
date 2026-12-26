import type { GetExtensionsResponse } from '@comfyorg/ingest-types'
import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'

const CONTENT_PATH =
  '/extensions/agent-cushions@v1-0123456789abcdef0123456789abcdef/'

test.beforeEach(async ({ page }) => {
  await page.route('**/extensions', (route) =>
    route.fulfill({
      json: [`${CONTENT_PATH}main.js`] satisfies GetExtensionsResponse,
    }),
  )
  await page.route(`**${CONTENT_PATH}main.js*`, (route) =>
    route.fulfill({ contentType: 'text/javascript', body: '' }),
  )
})

test.describe(
  'Versioned extension pack setting',
  { tag: ['@settings', '@ui'] },
  () => {
    test('saves both canonical and active scoped paths for rollback compatibility', async ({
      comfyPage,
    }) => {
      const dialog = comfyPage.settingDialog
      await dialog.open()
      await dialog.category('Extension').click()

      await dialog.root
        .getByRole('switch', { name: 'Extension folder agent-cushions' })
        .click()

      await expect
        .poll(() =>
          comfyPage.settings.getPersistedSetting(
            'Comfy.Extension.DisabledPacks',
          ),
        )
        .toEqual(['/extensions/agent-cushions/', CONTENT_PATH])
    })
  },
)
