import type { UploadImageResponse } from '@comfyorg/ingest-types'
import { promptHistoryTest as test } from '@e2e/fixtures/agentPromptHistoryFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { NewTabStartScreen } from '@e2e/fixtures/components/NewTabStartScreen'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { assetPath } from '@e2e/fixtures/utils/paths'
import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

test.use({ connectWebSocketToServer: false })

// https://github.com/christian-byrne/in-app-agent-program/blob/main/reports/jobs/oploop1607-screen-1.md
async function openBlankWorkflow(page: Page, width: number) {
  await page.setViewportSize({ width, height: 720 })
  const response: UploadImageResponse = {
    name: 'reference.png',
    subfolder: '',
    type: 'input',
  }
  await page.route('**/api/upload/image', (route) =>
    route.fulfill(jsonRoute(response)),
  )
  await page.route('**/view?filename=reference.png&type=input*', (route) =>
    route.fulfill({ path: assetPath('image32x32.webp') }),
  )

  const panel = new AgentPanel(page)
  await panel.open()
  await page
    .getByRole('button', {
      name: enMessages.sideToolbar.newBlankWorkflow,
      exact: true,
    })
    .click()
  const start = new NewTabStartScreen(page)
  await expect(start.root).toBeVisible()

  return { panel, start }
}

async function previewAttachment(page: Page, panel: AgentPanel) {
  await panel.fileInput.setInputFiles(assetPath('image32x32.webp'))
  const chip = panel.attachmentChip('image32x32.webp')
  await expect(chip).toBeVisible()
  const tabs = new Topbar(page)
  const blank = await tabs.getActiveTabName()
  // Locator actions can retry at a different point when a template covers the center.
  const center = await chip.evaluate((el) => {
    const rect = el.getBoundingClientRect()
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
  })
  await page.mouse.move(center.x, center.y)
  expect(await chip.evaluate((el) => el.matches(':hover'))).toBe(true)
  await page.mouse.click(center.x, center.y)
  const dialog = page.getByRole('dialog')
  await expect(dialog.locator('img').first()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(tabs.getActiveTab()).toHaveText(blank)

  return { tabs, blank }
}

const options = { tag: ['@cloud', '@agent', '@ui'] }
for (const width of [1280, 1024]) {
  test(
    `preview an attachment next to Popular templates at ${width}px`,
    options,
    async ({ page, promptHistory }) => {
      const { panel, start } = await openBlankWorkflow(page, width)
      await expect(start.listHeading('Popular templates')).toBeVisible()
      const row = start.root
        .locator('[data-testid^="new-tab-start-template-"]')
        .first()

      await expect(row).toBeVisible()
      const { tabs, blank } = await previewAttachment(page, panel)
      expect(promptHistory.requests).toHaveLength(0)
      await expect(start.root).toBeVisible()
      await row.click()
      await expect(start.root).toBeHidden()
      await expect(tabs.getActiveTab()).not.toHaveText(blank)
    },
  )

  test(
    `preview an attachment after dismissing the start screen at ${width}px`,
    options,
    async ({ page, promptHistory }) => {
      const { panel, start } = await openBlankWorkflow(page, width)
      await start.dismiss()
      await previewAttachment(page, panel)
      expect(promptHistory.requests).toHaveLength(0)
    },
  )
}
