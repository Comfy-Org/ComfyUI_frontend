import type { UploadImageResponse } from '@comfyorg/ingest-types'
import { expect, mergeTests } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { assetPath } from '@e2e/fixtures/utils/paths'
import { webSocketFixture } from '@e2e/fixtures/ws'
import {
  agentTest,
  pushAgentEvent,
  thinkingEvent
} from '@e2e/tests/agent/agentPanelMocks'

const test = mergeTests(agentTest, webSocketFixture)

const PROMPT = 'Build a rainy city at night'
const ATTACHMENT = 'image32x32.webp'

test.describe(
  'Escape stops a turn that was submitted by clicking Send',
  { tag: '@cloud' },
  () => {
    test.use({ connectWebSocketToServer: false })

    test('the turn stops without the composer ever regaining focus', async ({
      agentPanel,
      postedMessages,
      page
    }) => {
      test.setTimeout(30_000)

      const cancelled: string[] = []
      await page.route('**/api/agent/threads/*/messages/*/cancel', (route) => {
        cancelled.push(route.request().url())
        return route.fallback()
      })

      await agentPanel.open()

      const panel = agentPanel.root
      const stopButton = panel.getByRole('button', {
        name: enMessages.agent.stop
      })

      await test.step('user types a prompt and clicks Send', async () => {
        await agentPanel.composer.fill(PROMPT)
        await agentPanel.sendButton.click()
        await expect.poll(() => postedMessages.length).toBe(1)
        await expect(stopButton).toBeVisible()
      })

      await test.step('focus is not inside the prompt editor', async () => {
        await expect(
          agentPanel.composer,
          'a clicked Send leaves focus outside the editor; otherwise this degrades into the Enter path'
        ).not.toBeFocused()
      })

      await test.step('user presses Escape', async () => {
        await page.keyboard.press('Escape')
      })

      await test.step('the turn is cancelled, judged by the cancel request since Stop stays until the server confirms', async () => {
        await expect
          .poll(() => cancelled.length, {
            message:
              'Escape after a clicked Send did not cancel the running turn'
          })
          .toBe(1)
      })
    })

    test.describe('with an attachment preview', () => {
      let cancelled: string[]

      test.beforeEach(async ({ page }) => {
        const uploaded: UploadImageResponse = {
          name: ATTACHMENT,
          subfolder: '',
          type: 'input'
        }
        await page.route('**/api/upload/image', (route) =>
          route.fulfill(jsonRoute(uploaded))
        )
        await page.route(`**/view?filename=${ATTACHMENT}&type=input`, (route) =>
          route.fulfill({ path: assetPath(ATTACHMENT) })
        )
        cancelled = []
        await page.route(
          '**/api/agent/threads/*/messages/*/cancel',
          (route) => {
            cancelled.push(route.request().url())
            return route.fallback()
          }
        )
      })

      test(
        'an attachment preview closes before the active turn is cancelled',
        { tag: '@ui' },
        async ({ agentPanel, getAgentSocket, postedMessages, page }) => {
          await agentPanel.open()
          await agentPanel.composer.fill(PROMPT)
          await agentPanel.sendButton.click()
          await expect.poll(() => postedMessages.length).toBe(1)
          await expect(agentPanel.stopButton).toBeVisible()

          await agentPanel.fileInput.setInputFiles(assetPath(ATTACHMENT))
          const trigger = agentPanel.previewAssetButton(ATTACHMENT)
          const preview = agentPanel.assetPreview(ATTACHMENT)
          await expect(trigger).toBeVisible()
          await trigger.hover()
          await expect(preview).toBeVisible()

          await page.keyboard.press('Escape')
          await expect(preview).toHaveCount(0)
          const stillRunning = 'The active turn continued after preview closed.'
          pushAgentEvent(await getAgentSocket(), thinkingEvent(stillRunning))
          await expect(
            agentPanel.root.getByText(stillRunning, { exact: true })
          ).toBeVisible()
          await expect(agentPanel.sendButton).toBeVisible()
          expect(cancelled).toHaveLength(0)

          await page.keyboard.press('Escape')
          await expect.poll(() => cancelled.length).toBe(1)
        }
      )
    })
  }
)
