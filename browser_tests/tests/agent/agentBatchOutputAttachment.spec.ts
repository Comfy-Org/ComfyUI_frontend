import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { MIME_ASSET_INFO } from '@/platform/assets/constants/assetDrag'

import { promptHistoryTest as test } from '@e2e/fixtures/agentPromptHistoryFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { assetPath } from '@e2e/fixtures/utils/paths'
import { AGENT_COMPOSER_LABEL } from '@e2e/fixtures/utils/agentComposerLabel'

test.use({ connectWebSocketToServer: false })

test(
  'shows the dragged non-first batch output in the sent message, not a type=input lookup',
  { tag: ['@cloud', '@agent', '@ui'] },
  async ({ page, promptHistory }) => {
    const droppedFilename = 'ComfyUI_00002_.png'
    const correctPreviewPath = '/api/assets/asset-e2e-batch-output-2/content'

    await page.route(`**${correctPreviewPath}`, (route) =>
      route.fulfill({ path: assetPath('image32x32.webp') }),
    )
    await page.route(
      `**/view?filename=${droppedFilename}&type=input`,
      (route) => route.fulfill({ path: assetPath('image64x64.webp') }),
    )

    const panel = await new AgentPanel(page).open()
    await page
      .getByRole('button', {
        name: enMessages.sideToolbar.newBlankWorkflow,
        exact: true,
      })
      .click()

    const correctPreviewUrl = new URL(correctPreviewPath, page.url()).toString()

    await test.step('drop the shape MediaAssetCard puts on the DataTransfer: a hashless attachment_ref with its own preview_url', async () => {
      await panel.dispatchEvent('drop', {
        dataTransfer: await page.evaluateHandle(
          ({ mime, filename, previewUrl }) => {
            const dataTransfer = new DataTransfer()
            dataTransfer.setData(
              mime,
              JSON.stringify({
                filename,
                subfolder: '',
                type: 'output',
                attachment_ref: filename,
                media_kind: 'image',
                preview_url: previewUrl,
              }),
            )
            return dataTransfer
          },
          {
            mime: MIME_ASSET_INFO,
            filename: droppedFilename,
            previewUrl: correctPreviewUrl,
          },
        ),
      })
    })

    const composer = panel.getByRole('textbox', { name: AGENT_COMPOSER_LABEL })
    await composer.pressSequentially('use this generation')
    await panel
      .getByRole('button', { name: enMessages.agent.send, exact: true })
      .click()
    await expect.poll(() => promptHistory.requests.length).toBe(1)

    const bubble = panel.getByTestId('user-message-bubble')
    await expect(bubble).toContainText('use this generation')
    const image = panel.getByTestId('reply-image-preview')
    await expect(image).toBeVisible()
    await expect(image).toHaveAttribute('alt', droppedFilename)

    await expect(
      image,
      "the dragged asset's own preview URL, not a reconstructed one",
    ).toHaveAttribute('src', correctPreviewUrl)

    await image.evaluate((el: HTMLImageElement) => el.decode())
    const naturalWidth = await image.evaluate(
      (el: HTMLImageElement) => el.naturalWidth,
    )
    await bubble
      .locator('..')
      .screenshot({ path: 'test-results/batch-output-attachment.png' })
    expect(
      naturalWidth,
      'the dragged 32px image decoded, not the 64px type=input fixture',
    ).toBe(32)
  },
)
