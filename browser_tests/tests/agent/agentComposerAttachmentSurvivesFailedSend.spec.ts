import type { UploadImageResponse } from '@comfyorg/ingest-types'
import { zAgentPostMessageRequest } from '@comfyorg/ingest-types/zod'
import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { assetPath } from '@e2e/fixtures/utils/paths'
import { agentTest as test } from '@e2e/tests/agent/agentPanelMocks'

const ATTACHMENT = 'image32x32.webp'

test.describe(
  'Agent composer attachment preservation',
  { tag: '@cloud' },
  () => {
    test('keeps an attached image sendable when the send fails, and retries it', async ({
      agentPanel,
      comfyPage,
      postedMessages,
    }) => {
      const page = comfyPage.page
      const prompt = 'Describe this reference image'

      await page.route('**/api/upload/image', (route) =>
        route.fulfill(
          jsonRoute({
            name: ATTACHMENT,
            subfolder: '',
            type: 'input',
          } satisfies UploadImageResponse),
        ),
      )
      await page.route(`**/view?filename=${ATTACHMENT}&type=input*`, (route) =>
        route.fulfill({ path: assetPath(ATTACHMENT) }),
      )

      let failNextSend = true
      await page.route('**/api/agent/threads/*/messages', async (route) => {
        if (route.request().method() !== 'POST' || !failNextSend)
          return route.fallback()
        failNextSend = false
        await route.fulfill({
          status: 500,
          body: 'Agent temporarily unavailable',
        })
      })

      await agentPanel.open()

      const chip = agentPanel.attachmentChip(ATTACHMENT)
      const messagePreview = agentPanel.conversation.getByRole('img', {
        name: ATTACHMENT,
      })

      await test.step('compose a prompt carrying an uploaded image', async () => {
        await agentPanel.composer.fill(prompt)
        await agentPanel.fileInput.setInputFiles(assetPath(ATTACHMENT))
        await expect(chip).toHaveCount(1)
        await expect(agentPanel.sendButton).toBeEnabled()
      })

      await test.step('fail the send', async () => {
        await agentPanel.sendButton.click()
        await expect(agentPanel.pendingSendError).toContainText(
          enMessages.agent.sendFailed,
        )
      })

      await test.step('the failed message keeps the prompt and attachment while the composer clears', async () => {
        await expect(agentPanel.composer).toHaveText('')
        await expect(chip).toHaveCount(0)
        await expect(agentPanel.userMessageBubbles).toHaveText([prompt])
        await expect(agentPanel.retryPendingButton).toBeEnabled()
      })

      await test.step('the attached preview still resolves', async () => {
        await expect(messagePreview).toBeVisible()
        await messagePreview.evaluate((image: HTMLImageElement) =>
          image.decode(),
        )
        await expect(
          messagePreview,
          'decoded, since a preview whose URL died still renders a sized box',
        ).toHaveJSProperty('naturalWidth', 32)
      })

      await test.step('the retry posts the same attachment in place', async () => {
        await agentPanel.retryPendingButton.click()
        await expect.poll(() => postedMessages.length).toBe(1)
        expect(
          zAgentPostMessageRequest.parse(JSON.parse(postedMessages[0])),
        ).toMatchObject({ attachments: [ATTACHMENT] })
        await expect(agentPanel.pendingSendError).toHaveCount(0)
        await expect(agentPanel.userMessageBubbles).toHaveText([prompt])
      })
    })
  },
)
