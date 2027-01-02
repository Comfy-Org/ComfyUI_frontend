import type { UploadImageResponse } from '@comfyorg/ingest-types'
import { promptHistoryTest } from '@e2e/fixtures/agentPromptHistoryFixture'
import type { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { NewTabStartScreen } from '@e2e/fixtures/components/NewTabStartScreen'
import { PropertiesPanel } from '@e2e/fixtures/components/PropertiesPanel'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { assetPath } from '@e2e/fixtures/utils/paths'
import type { Locator, Page } from '@playwright/test'
import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

async function attachImage(page: Page, panel: AgentPanel) {
  await panel.fileInput.setInputFiles(assetPath('image32x32.webp'))
  const chip = panel.attachmentChip('image32x32.webp')
  await expect(chip).toBeVisible()
  const tabs = new Topbar(page)
  const blank = await tabs.getActiveTabName()
  return { chip, tabs, blank }
}

async function openPreview(page: Page, chip: Locator) {
  const center = await chip.evaluate((el) => {
    const rect = el.getBoundingClientRect()
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
  })
  await page.mouse.move(center.x, center.y)
  expect(await chip.evaluate((el) => el.matches(':hover'))).toBe(true)
  await page.mouse.click(center.x, center.y)
  const dialog = page.getByRole('dialog')
  const image = dialog.locator('img').first()
  await expect(image).toBeVisible()
  const region = dialog.getByRole('region', { name: 'image32x32.webp' })
  await expect(region).toBeFocused()
  return { dialog, image, region }
}

async function previewAttachment(page: Page, panel: AgentPanel) {
  const { chip, tabs, blank } = await attachImage(page, panel)
  const { dialog } = await openPreview(page, chip)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(tabs.getActiveTab()).toHaveText(blank)

  return { tabs, blank }
}

export const attachmentTest = promptHistoryTest.extend<{
  previewWidth: number
  blankStart: NewTabStartScreen
  previewAttachment: () => ReturnType<typeof previewAttachment>
  attachImage: () => ReturnType<typeof attachImage>
  openPreview: (chip: Locator) => ReturnType<typeof openPreview>
}>({
  previewWidth: [1280, { option: true }],
  blankStart: async (
    { page, agentPanel: panel, promptHistory, previewWidth },
    use,
  ) => {
    void promptHistory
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

    await panel.open()
    const properties = new PropertiesPanel(page)
    await properties.open(properties.toggleButton.first())
    await page.setViewportSize({ width: previewWidth, height: 720 })
    await page
      .getByRole('button', {
        name: enMessages.sideToolbar.newBlankWorkflow,
        exact: true,
      })
      .click()
    const start = new NewTabStartScreen(page)
    await expect(start.root).toBeVisible()

    await expect(properties.root).toBeHidden()
    await use(start)
  },
  previewAttachment: async ({ page, agentPanel }, use) => {
    await use(() => previewAttachment(page, agentPanel))
  },
  attachImage: async ({ page, agentPanel }, use) => {
    await use(() => attachImage(page, agentPanel))
  },
  openPreview: async ({ page }, use) => {
    await use((chip) => openPreview(page, chip))
  },
})
