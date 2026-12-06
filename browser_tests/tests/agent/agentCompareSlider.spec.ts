import { expect } from '@playwright/test'
import type { AgentRunMode } from '@comfyorg/ingest-types'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'
import {
  agentTest as test,
  bootAgentApp
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import {
  COMPARE_THREAD_ID,
  compareMessages,
  compareThreads
} from '@e2e/fixtures/data/agent/agentCompareSlider'
import { assetPath } from '@e2e/fixtures/utils/paths'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'

test.describe(
  'Agent reply before/after compare',
  { tag: ['@cloud', '@ui'] },
  () => {
    test.beforeEach(async ({ page, agentFlagEnabled }) => {
      await bootAgentApp(page, agentFlagEnabled, {
        objectInfo: {},
        beforeNavigate: async (page) => {
          const runMode: AgentRunMode = {
            mode: 'ask_approval',
            credit_limit: null
          }
          await page.route('**/api/experiment/models', (route) =>
            route.fulfill(jsonRoute([]))
          )
          await page.route('**/api/agent/threads?*', (route) =>
            route.fulfill(jsonRoute(compareThreads))
          )
          await page.route('**/api/agent/run-mode', (route) =>
            route.fulfill(jsonRoute(runMode))
          )
          await page.route(
            `**/api/agent/threads/${COMPARE_THREAD_ID}/messages`,
            (route) => route.fulfill(jsonRoute(compareMessages))
          )
          await page.route(/\/api\/view\?filename=/, (route) =>
            route.fulfill({ path: assetPath('test_upload_image.png') })
          )
          await page.addInitScript(
            ({ key, id }) => localStorage.setItem(key, id),
            {
              key: StorageKeys.agentThread('personal'),
              id: COMPARE_THREAD_ID
            }
          )
        }
      })
    })

    test('compares only the paired reply image, also after a reload', async ({
      page
    }) => {
      const panel = await new AgentPanel(page).open()
      const divider = panel.getByRole('slider', {
        name: enMessages.agent.compare.divider.replace('{name}', 'upscaled.png')
      })

      await expect(divider).toHaveAttribute('aria-valuetext', '50%')
      await divider.press('ArrowRight')
      await expect(divider).toHaveAttribute('aria-valuetext', '55%')
      await expect(panel.getByRole('slider')).toHaveCount(1)
      await expect(
        panel.getByRole('img', { name: 'controlled.png' })
      ).toBeVisible()

      await page.reload()
      await new AgentPanel(page).open()
      await expect(divider).toBeVisible()
      await expect(panel.getByRole('slider')).toHaveCount(1)
    })

    // Regression for https://github.com/Comfy-Org/ComfyUI_frontend/pull/24952.
    test('keeps the visible comparison split when closing the zoomed inspector', async ({
      page
    }) => {
      const panel = await new AgentPanel(page).open()
      const tileDivider = panel.getByRole('slider')
      await tileDivider.press('ArrowRight')
      await expect(tileDivider).toHaveAttribute('aria-valuetext', '55%')
      await panel
        .getByRole('button', { name: 'Inspect before and after' })
        .click()

      const dialog = page.getByRole('dialog')
      const divider = dialog.getByRole('slider')
      const after = dialog.getByTestId('agent-compare-after')
      await expect
        .poll(() =>
          after.evaluate((image: HTMLImageElement) => image.naturalWidth)
        )
        .toBeGreaterThan(0)
      await divider.press('ArrowRight')
      const screenSplit = await divider.getAttribute('aria-valuetext')
      const transform = dialog.getByTestId('agent-compare-transform')
      const beforeZoom = await transform.getAttribute('style')
      await dialog.getByTestId('agent-compare-viewport').hover()
      await page.mouse.wheel(0, -Math.log(2) / 0.002)
      await expect(transform).not.toHaveAttribute('style', beforeZoom ?? '')
      await expect(divider).toHaveAttribute('aria-valuetext', screenSplit ?? '')
      const visibleSplit = await dialog
        .getByTestId('agent-compare-before')
        .evaluate((image: HTMLImageElement) => {
          const rightInset = Number.parseFloat(
            image.style.clipPath.split(' ')[1]
          )
          const width =
            Number.parseFloat(image.style.width) || image.offsetWidth
          return 100 * (1 - rightInset / width)
        })
      await divider.press('Escape')
      await expect(dialog).toBeHidden()
      const tileSplit = await tileDivider.getAttribute('aria-valuetext')
      expect(Number.parseFloat(tileSplit ?? '')).toBeCloseTo(visibleSplit)
    })

    test('opens the result alone from the compare tile', async ({ page }) => {
      const panel = await new AgentPanel(page).open()

      await panel
        .getByRole('button', {
          name: enMessages.agent.compare.openResult.replace(
            '{name}',
            'upscaled.png'
          )
        })
        .click()

      await expect(
        page.getByRole('dialog').getByRole('img', { name: 'upscaled.png' })
      ).toBeVisible()
    })
  }
)
