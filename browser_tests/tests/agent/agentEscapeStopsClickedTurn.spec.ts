import type { UploadImageResponse } from '@comfyorg/ingest-types'
import { expect, mergeTests } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { assetPath } from '@e2e/fixtures/utils/paths'
import { webSocketFixture } from '@e2e/fixtures/ws'
import {
  MESSAGE_DONE_EVENT,
  agentTest,
  pushAgentEvent,
  thinkingEvent
} from '@e2e/tests/agent/agentPanelMocks'

// Story 39 of qa/user-story-test-matrix.md (in-app-agent-program):
// "Escape does not stop the turn -- reproduces specifically for a turn
// submitted by clicking Send rather than pressing Enter."
// Sources: regr-26 (PM-1525, PM-1526, PRs 18296 ...), slack-51.
// Send focus and Stop placement: https://github.com/Comfy-Org/ComfyUI_frontend/pull/25029
//
const test = mergeTests(agentTest, webSocketFixture)

const PROMPT = 'Build a rainy city at night'
const ATTACHMENT = 'image32x32.webp'

test.describe(
  'Escape stops a turn that was submitted by clicking Send',
  { tag: '@cloud' },
  () => {
    test.use({ connectWebSocketToServer: false })

    test('Escape stops the turn after focus leaves the composer', async ({
      agentPanel,
      postedMessages,
      page
    }) => {
      test.setTimeout(30_000)

      // Stopping a turn means one thing to the user: the work, and the spend,
      // stop. The panel keeps showing Stop until the server confirms (see
      // agentPanel.spec.ts, "edits and resubmits the last prompt after
      // stopping its turn"), so the cancel the panel issues is the observable
      // that separates "Escape stopped it" from "Escape did nothing".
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
        await expect(agentPanel.composer).toBeFocused()
      })

      await test.step('user moves focus to Stop', async () => {
        await stopButton.focus()
        await expect(stopButton).toBeFocused()
        await expect(agentPanel.composer).not.toBeFocused()
      })

      await test.step('user presses Escape', async () => {
        await page.keyboard.press('Escape')
      })

      await test.step('the turn is cancelled', async () => {
        await expect
          .poll(() => cancelled.length, {
            message:
              'Escape after a clicked Send did not cancel the running turn'
          })
          .toBe(1)
      })
    })

    test('Stop keeps its position and preserves a draft typed during the turn', async ({
      agentPanel,
      getAgentSocket,
      page,
      postedMessages
    }) => {
      const draft = 'Use a wider shot'
      await agentPanel.open()
      await agentPanel.composer.fill(PROMPT)
      await agentPanel.sendButton.click()

      await expect(agentPanel.stopButton).toBeVisible()
      const stopPosition = await agentPanel.stopButton.boundingBox()
      expect(stopPosition).not.toBeNull()

      await agentPanel.composer.fill(draft)
      await expect(agentPanel.sendButton).toBeVisible()
      await expect(agentPanel.stopButton).toBeVisible()
      await expect
        .poll(async () => (await agentPanel.stopButton.boundingBox())?.x)
        .toBe(stopPosition?.x)

      const cancelResponse = page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' &&
          response.url().endsWith('/cancel')
      )
      await agentPanel.stopButton.click()
      expect((await cancelResponse).ok()).toBe(true)
      pushAgentEvent(await getAgentSocket(), MESSAGE_DONE_EVENT)

      await expect(agentPanel.stopButton).toHaveCount(0)
      await expect(agentPanel.composer).toHaveText(draft)
      await expect(agentPanel.composer).toBeFocused()
      expect(postedMessages).toHaveLength(1)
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
