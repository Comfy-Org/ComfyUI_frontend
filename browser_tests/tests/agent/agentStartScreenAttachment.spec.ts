import { attachmentTest as test } from '@e2e/fixtures/agentStartScreenAttachmentFixture'
import { SettingsHelper } from '@e2e/fixtures/helpers/SettingsHelper'
import { requireBox } from '@e2e/fixtures/utils/agentPanelLayout'
import { expect } from '@playwright/test'

test.use({ connectWebSocketToServer: false })

const options = { tag: ['@cloud', '@agent', '@ui'] }
for (const width of [1280, 1024]) {
  test.describe(`${width}px`, () => {
    test.use({
      previewWidth: width,
      viewport: { width: 1440, height: 720 },
      reducedMotion: 'no-preference',
    })

    test(
      'preview an attachment after moving the sidebar without resizing',
      options,
      async ({ page, blankStart: start, previewAttachment, promptHistory }) => {
        const workspace = page.locator('#graph-workspace')
        const before = await requireBox(workspace)
        await new SettingsHelper(page).setSetting(
          'Comfy.Sidebar.Location',
          'right',
        )
        await expect
          .poll(async () => (await requireBox(workspace)).x)
          .toBeGreaterThan(before.x)
        const after = await requireBox(workspace)
        expect(after.width).toBe(before.width)
        expect(after.height).toBe(before.height)
        await expect
          .poll(async () => (await requireBox(start.root)).x)
          .toBe(after.x)
        await expect(start.listHeading('Popular templates')).toBeVisible()
        await previewAttachment()
        expect(promptHistory.requests).toHaveLength(0)
      },
    )

    test(
      'reopen the same preview after the dock changes sides and resizes',
      options,
      async ({
        page,
        agentPanel,
        blankStart: start,
        attachImage,
        openPreview,
        promptHistory,
      }) => {
        await expect(start.listHeading('Popular templates')).toBeVisible()
        const workspace = page.locator('#graph-workspace')
        const { chip, tabs, blank } = await attachImage()
        const first = await openPreview(chip)
        const source = (await first.image.getAttribute('src')) ?? ''
        expect(source).not.toBe('')
        await expect(agentPanel.resizeHandle).toHaveAttribute(
          'data-handle-side',
          'left',
        )

        await new SettingsHelper(page).setSetting(
          'Comfy.Sidebar.Location',
          'right',
        )
        await expect(agentPanel.resizeHandle).toHaveAttribute(
          'data-handle-side',
          'right',
        )
        await expect(first.region).toBeVisible()
        await expect(first.image).toHaveAttribute('src', source)
        await page.keyboard.press('Escape')
        await expect(first.dialog).toBeHidden()

        const docked = await requireBox(agentPanel.dockedPanel)
        await agentPanel.resizeTo(docked.width + 40, agentPanel.dockedPanel)
        await expect
          .poll(async () => (await requireBox(start.root)).x)
          .toBe((await requireBox(workspace)).x)
        await expect(start.listHeading('Popular templates')).toBeVisible()

        const second = await openPreview(chip)
        await expect(second.image).toHaveAttribute('src', source)
        await page.keyboard.press('Escape')
        await expect(second.dialog).toBeHidden()
        await expect(start.root).toBeVisible()
        await expect(tabs.getActiveTab()).toHaveText(blank)
        expect(promptHistory.requests).toHaveLength(0)
      },
    )

    test(
      'preview an attachment next to Popular templates',
      options,
      async ({ blankStart: start, previewAttachment, promptHistory }) => {
        await expect(start.listHeading('Popular templates')).toBeVisible()
        const row = start.root
          .locator('[data-testid^="new-tab-start-template-"]')
          .first()

        await expect(row).toBeVisible()
        const { tabs, blank } = await previewAttachment()
        expect(promptHistory.requests).toHaveLength(0)
        await expect(start.root).toBeVisible()
        await row.click()
        await expect(start.root).toBeHidden()
        await expect(tabs.getActiveTab()).not.toHaveText(blank)
      },
    )

    test(
      'preview an attachment after dismissing the start screen',
      options,
      async ({ blankStart: start, previewAttachment, promptHistory }) => {
        await start.dismiss()
        await previewAttachment()
        expect(promptHistory.requests).toHaveLength(0)
      },
    )
  })
}
