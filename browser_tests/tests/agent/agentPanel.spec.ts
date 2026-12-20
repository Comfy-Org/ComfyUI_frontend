import assert from 'node:assert/strict'

import type { AgentMessage } from '@comfyorg/ingest-types'
import type { WebSocketRoute } from '@playwright/test'
import { expect, mergeTests } from '@playwright/test'

import { TopUpCreditsDialog } from '@e2e/fixtures/components/TopUpCreditsDialog'
import { TestIds } from '@e2e/fixtures/selectors'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { expectElementScreenshot } from '@e2e/fixtures/utils/screenshotRegion'
import { webSocketFixture } from '@e2e/fixtures/ws'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import frMessages from '@/locales/fr/main.json' with { type: 'json' }
import type { AgentWsEvent } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import {
  zAgentAdmissionError,
  zAgentWsEvent,
} from '@/workbench/extensions/agent/schemas/agentApiSchema'

import {
  INTERMEDIATE_MESSAGE_EVENT,
  MESSAGE_DELTA_EVENT,
  MESSAGE_DONE_EVENT,
  OPEN_TAB_TOOL_EVENT,
  RESIZE_IMAGE_TOOL_EVENT,
  RESUMED_THINKING_EVENT,
  THINKING_EVENT,
  THINKING_TEXT,
  TOOL_CALL_EVENT,
  agentMessageDeltaEvent,
  agentTest,
} from '@e2e/tests/agent/agentPanelMocks'

const test = mergeTests(agentTest, webSocketFixture)

function pushEvent(ws: WebSocketRoute, event: AgentWsEvent): void {
  ws.send(JSON.stringify(event))
}

// Parsed through the generated admission contract so a server-side rename of a
// `reason` or `type` breaks this fixture instead of silently passing.
const NO_FUNDS_ERROR = zAgentAdmissionError.parse({
  error: {
    message: 'Add credits to continue.',
    reason: 'no_funds',
    type: 'PAYMENT_REQUIRED',
  },
})

test.describe('In-App Agent panel', { tag: '@cloud' }, () => {
  test.use({ connectWebSocketToServer: false })

  test.describe('flag off', () => {
    test.use({ agentFlagEnabled: false })

    test('does not expose the Agent button', async ({
      agentPanel,
      page,
      postedMessages,
    }) => {
      expect(postedMessages).toHaveLength(0)

      // Positive anchor before either absence: the container that would hold
      // the entry button is mounted, so "no button" means gated off rather
      // than a topbar that never rendered. Without this, both negative
      // assertions below pass on a blank page.
      const tabBarActions = page.getByTestId(
        TestIds.topbar.integratedTabBarActions,
      )
      await expect(tabBarActions).toBeVisible()
      // The gate resolves asynchronously, and an auto-retrying `toHaveCount(0)`
      // is satisfied by the first poll. Waiting for the gate to settle is what
      // stops a late enable from passing as "never exposed".
      await expect(tabBarActions).toHaveAttribute(
        'data-agent-gate-settled',
        'true',
        { timeout: 30_000 },
      )

      await expect(agentPanel.openButton).toHaveCount(0)
      await expect(agentPanel.dockedPanel).toHaveCount(0)
    })
  })

  // The streaming activity label is the only place a user sees "the agent is
  // still working on this step". Both halves of that signal are untested from
  // a unit test: `ActivityTrace` has to tag the streaming row with
  // `agent-shimmer-text`, and `agentPanel.css` has to turn that class into a
  // running animation. happy-dom reports `animationName: 'none'` for this
  // shorthand even with the stylesheet loaded, so only a real engine resolves
  // it.
  test('shimmers the streaming activity label with a live animation', async ({
    agentPanel,
    page,
    postedMessages,
    getAgentSocket,
  }) => {
    // `.agent-shimmer-text` resolves to `animation: none` under
    // prefers-reduced-motion and the Playwright config pins no preference, so
    // the contract under test has to say which branch it means.
    await page.emulateMedia({ reducedMotion: 'no-preference' })

    await agentPanel.open()
    const ws = await getAgentSocket()
    await agentPanel.sendMessage('Set the positive prompt to a red fox scene.')
    // The turn has to be registered before the socket can narrate it; pushing
    // earlier drops the event and no streaming row ever renders.
    await expect.poll(() => postedMessages.length).toBeGreaterThanOrEqual(1)

    pushEvent(ws, THINKING_EVENT)
    // Located by the text the user reads rather than by the styling class, so
    // this fails if either half breaks: the component dropping the class and
    // the stylesheet losing the rule both resolve to `animationName: 'none'`.
    const streamingLabel = agentPanel.root.getByText(THINKING_TEXT, {
      exact: true,
    })
    await expect(streamingLabel).toBeVisible()

    await expect
      .poll(() =>
        streamingLabel.evaluate((el) => getComputedStyle(el).animationName),
      )
      .toBe('agent-shimmer')
  })

  test('shows the greeting, inserts a suggested prompt, and completes a chat turn', async ({
    agentPanel,
    postedMessages,
    getAgentSocket,
  }) => {
    test.setTimeout(30_000)

    await agentPanel.open()
    const panel = agentPanel.root

    await expect(panel.getByRole('note')).toHaveCount(1)
    await expect(
      panel.getByRole('note', { name: 'Free use notice' }),
    ).toBeVisible()
    await expect(panel.getByText(/^Hello/)).toBeVisible()
    await expect(panel.getByText('What do you want to make?')).toBeVisible()
    const firstPrompt = enMessages.agent.suggestedPrompts.treatment.cloud[0]
    const promptChip = panel.getByRole('button', { name: firstPrompt })
    await expect(promptChip).toBeVisible()

    const composer = agentPanel.composer
    const sendButton = panel.getByRole('button', { name: 'Send' })

    await expect(composer).toHaveText('')
    await promptChip.click()
    await expect(composer).toHaveText(firstPrompt)
    expect(
      postedMessages,
      'inserting a prompt must not POST a message',
    ).toHaveLength(0)

    const ws = await getAgentSocket()
    await sendButton.click()
    await expect.poll(() => postedMessages.length).toBeGreaterThanOrEqual(1)
    expect(postedMessages[0]).toContain(firstPrompt)
    await expect(composer).toHaveText('')

    pushEvent(ws, THINKING_EVENT)
    await expect(panel.getByText(THINKING_TEXT)).toBeVisible()

    pushEvent(ws, TOOL_CALL_EVENT)
    const summary = panel.getByRole('button', {
      name: new RegExp(`^${enMessages.agent.worked}(?: for .+)?$`),
    })
    await expect(summary).toHaveCount(0)
    await expect(panel.getByText('Set widget')).toBeVisible()
    await expect(panel.getByText(THINKING_TEXT, { exact: true })).toBeVisible()
    await expect(
      panel.getByText(enMessages.agent.working, { exact: true }),
    ).toBeVisible()

    pushEvent(ws, INTERMEDIATE_MESSAGE_EVENT)
    await expect(
      panel.getByText(
        'The first graph edit is complete. I will check the remaining work.',
      ),
    ).toBeVisible()
    await expect(summary).toHaveCount(0)
    await expect(panel.getByText('Set widget')).toBeVisible()
    await expect(
      panel.getByText(enMessages.agent.working, { exact: true }),
    ).toHaveCount(0)

    pushEvent(ws, RESUMED_THINKING_EVENT)
    await expect(
      panel.getByText('Checking the remaining edits.', { exact: true }),
    ).toBeVisible()
    await expect(summary).toHaveCount(0)
    await expect(panel.getByText('Set widget')).toBeVisible()

    pushEvent(ws, OPEN_TAB_TOOL_EVENT)

    await expect(summary).toHaveCount(0)
    await expect(
      panel.getByText('Checking the remaining edits.', { exact: true }),
    ).toBeVisible()

    pushEvent(ws, RESIZE_IMAGE_TOOL_EVENT)

    await expect(summary).toHaveCount(0)

    const activityRows = panel
      .getByTestId(TestIds.agent.activityTrace)
      .getByRole('listitem')
    await expect(activityRows).toHaveCount(5)
    await expect(activityRows.filter({ hasText: 'Set widget' })).toBeVisible()
    await expect(panel.getByText('0.5s', { exact: true })).toHaveCount(0)
    await expect(panel.getByText('0.2s', { exact: true })).toHaveCount(0)

    pushEvent(ws, MESSAGE_DELTA_EVENT)
    await expect(
      panel.locator('strong', { hasText: 'fully ready' }),
    ).toBeVisible()
    await expect(activityRows).toHaveCount(5)

    pushEvent(ws, RESUMED_THINKING_EVENT)
    await expect(
      panel.getByText('Checking the remaining edits.', { exact: true }),
    ).toHaveCount(2)
    await expect(activityRows).toHaveCount(6)
    await expect(summary).toHaveCount(0)
    await expect(panel.getByText('Opened a new tab')).toBeVisible()

    pushEvent(ws, MESSAGE_DONE_EVENT)
    await expect(panel.getByRole('button', { name: 'Send' })).toBeVisible()
    await expect(panel.getByRole('button', { name: 'Stop' })).toHaveCount(0)
    await expect(summary).toHaveCount(1)
    await expect(summary).toHaveAttribute('aria-expanded', 'false')
    await expect(activityRows).toHaveCount(0)
    await expect(
      panel.locator('strong', { hasText: 'fully ready' }),
    ).toBeVisible()

    await summary.click()
    await expect(summary).toHaveAttribute('aria-expanded', 'true')
    await expect(activityRows).toHaveCount(6)
    await expect(panel.getByText(THINKING_TEXT, { exact: true })).toBeVisible()
    await expect(
      panel.getByText('Checking the remaining edits.', { exact: true }),
    ).toHaveCount(2)
    await expect(panel.getByText('Set widget')).toBeVisible()
    await expect(panel.getByText('Opened a new tab')).toBeVisible()
    await expect(panel.getByText('Resize image node')).toBeVisible()
  })

  test(
    'shows a rebound canvas shortcut as semantic keycaps in a reply',
    { tag: '@keyboard' },
    async ({ agentPanel, comfyPage, getAgentSocket, postedMessages }) => {
      const commandId = 'Comfy.Canvas.ToggleSelectedNodes.Bypass'
      const keybindingPanel = comfyPage.settingDialog.keybindingPanel

      await comfyPage.settingDialog.open()
      await comfyPage.settingDialog.category('Keybinding').click()
      await keybindingPanel.search(commandId)
      await keybindingPanel.commandLabel(commandId).dblclick()
      await keybindingPanel.pressCombo('Alt+q')
      await keybindingPanel.saveKeybinding()
      await comfyPage.settingDialog.close()

      await agentPanel.open()
      const ws = await getAgentSocket()
      await agentPanel.sendMessage('How do I bypass the selected node?')
      await expect.poll(() => postedMessages.length).toBeGreaterThanOrEqual(1)

      pushEvent(
        ws,
        agentMessageDeltaEvent(
          'Select it and press Ctrl+B to bypass the node.',
        ),
      )
      pushEvent(ws, MESSAGE_DONE_EVENT)

      const reply = agentPanel.root
        .getByTestId('markdown-stream')
        .filter({ hasText: 'Select it and press' })
      await expect(reply).toBeVisible()
      await expect(reply.locator('kbd')).toHaveText(['Alt', 'Q'])
      await expect(reply).toContainText('Alt+Q')
      await expect(reply).not.toContainText('Ctrl+B')
    },
  )

  test('identifies a generated video and honors its play affordance', async ({
    agentPanel,
    comfyPage,
    getAgentSocket,
    postedMessages,
  }) => {
    await comfyPage.page.mouse.move(-1, -1)
    await agentPanel.open()

    await test.step('Receive a reply with an image and a video', async () => {
      await agentPanel.sendMessage('Generate a short video')
      await expect.poll(() => postedMessages.length).toBe(1)

      const ws = await getAgentSocket()
      pushEvent(
        ws,
        agentMessageDeltaEvent(
          '![generated_still.png](https://media.comfy.org/website/comfy-agent/generated_still.png)\n\n' +
            '[generated_clip.mp4](https://media.comfy.org/website/comfy-agent/generated_clip.mp4)',
        ),
      )
    })

    await test.step('Image-open navigation leaves video paused', async () => {
      await agentPanel.root
        .getByRole('button', { name: 'generated_still.png', exact: true })
        .click()
      const imageOpenedGallery = comfyPage.page.getByRole('dialog', {
        name: enMessages.g.gallery,
      })
      await imageOpenedGallery
        .getByRole('button', { name: enMessages.g.next })
        .click()
      const navigatedVideo = imageOpenedGallery.locator('video')
      await expect(navigatedVideo).toBeVisible()
      await expect
        .poll(() =>
          navigatedVideo.evaluate(
            (video: HTMLVideoElement) =>
              video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA,
          ),
        )
        .toBe(true)
      await expect
        .poll(() =>
          navigatedVideo.evaluate(
            (video: HTMLVideoElement) =>
              video.paused && video.currentTime === 0,
          ),
        )
        .toBe(true)
      await comfyPage.mediaLightbox.closeButton.click()
    })

    const videoTile = agentPanel.root.getByRole('button', {
      name: enMessages.agent.openVideo.replace('{name}', 'generated_clip.mp4'),
      exact: true,
    })
    const preview = videoTile.getByTestId('reply-video-preview')

    await test.step('Hover preview hides the play badge', async () => {
      await expect(videoTile).toBeVisible()

      const affordance = videoTile.getByTestId('reply-video-affordance')
      await expect(affordance).toBeVisible()
      await expect(affordance).toHaveCSS('opacity', '1')

      await preview.hover()
      await expect
        .poll(() =>
          preview.evaluate((video: HTMLVideoElement) => video.currentTime),
        )
        .toBeGreaterThan(0)
      await expect(affordance).toHaveCount(0)
    })

    await test.step('Clicking the video tile opens a playing player', async () => {
      await preview.click()
      const player = comfyPage.page
        .getByRole('dialog', { name: enMessages.g.gallery })
        .locator('video')
      await expect(player).toBeVisible()
      await expect
        .poll(() =>
          player.evaluate((video: HTMLVideoElement) => video.currentTime),
        )
        .toBeGreaterThan(0)
    })
  })

  test.describe('reply media whose file is missing', () => {
    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.page.route(/\/api\/view\?.*missing_clip/, (route) =>
        route.fulfill({ status: 404, body: '' }),
      )
    })

    test(
      'says a generated video could not be loaded',
      { tag: '@screenshot' },
      async ({ agentPanel, comfyPage, getAgentSocket, postedMessages }) => {
        await comfyPage.page.mouse.move(-1, -1)
        await agentPanel.open()

        await agentPanel.sendMessage('Generate a short video')
        await expect.poll(() => postedMessages.length).toBe(1)
        pushEvent(
          await getAgentSocket(),
          agentMessageDeltaEvent(
            '![your video](/api/view?filename=missing_clip_00001_.mp4&type=output)',
          ),
        )
        pushEvent(await getAgentSocket(), MESSAGE_DONE_EVENT)

        const tile = agentPanel.root.getByRole('button', {
          name: enMessages.agent.assetLoadFailed.replace(
            '{name}',
            'your video',
          ),
          exact: true,
        })
        await expect(tile).toBeDisabled()
        await expect(tile.getByTestId('reply-video-preview')).toHaveCount(0)
        await expect(tile.getByTestId('reply-video-affordance')).toHaveCount(0)
        await expectElementScreenshot(tile, 'agent-reply-missing-video.png')
      },
    )
  })

  test.describe('localized', () => {
    test.use({ initialSettings: { 'Comfy.Locale': 'fr' } })

    test('localizes an admission paywall without losing the rejected prompt', async ({
      agentPanel,
      comfyPage,
    }) => {
      const page = comfyPage.page
      const panel = agentPanel.root
      const composer = panel.getByRole('textbox', {
        name: frMessages.agent.placeholder,
        exact: true,
      })
      const prompt = 'Build a product photo workflow'

      await test.step('reject the next turn with a no-funds admission error', async () => {
        // Scoped to POST so the fixture's GET handler for the same URL still
        // serves the thread's message history.
        await page.route('**/api/agent/threads/*/messages', async (route) => {
          if (route.request().method() !== 'POST') return route.fallback()
          await route.fulfill({
            status: 402,
            contentType: 'application/json',
            body: JSON.stringify(NO_FUNDS_ERROR),
          })
        })
      })

      await test.step('open the agent panel on a workflow', async () => {
        await agentPanel.open()
      })

      await test.step('send a prompt the server will reject', async () => {
        await composer.fill(prompt)
        await panel.getByRole('button', { name: frMessages.agent.send }).click()
      })

      await test.step('keep the failed message in the chat and surface the localized paywall', async () => {
        await expect(panel.getByTestId('user-message-bubble')).toHaveText(
          prompt,
        )
        await expect(composer).toHaveText('')
        const paywall = agentPanel.conversation.getByRole('alert').filter({
          hasText: frMessages.agent.paywall.title,
        })
        await expect(paywall).toContainText(frMessages.agent.paywall.title)
        await expect(paywall).toContainText(
          frMessages.agent.paywall.body.subscribed,
        )
        await expect(paywall).not.toContainText(NO_FUNDS_ERROR.error.message)
        const retryButton = agentPanel.conversation.getByRole('button', {
          name: frMessages.g.retry,
          exact: true,
        })
        const deleteButton = agentPanel.conversation.getByRole('button', {
          name: frMessages.g.delete,
          exact: true,
        })
        await expect(retryButton).toBeEnabled()
        await expect(deleteButton).toBeEnabled()
      })
    })
  })

  test('keeps the standing paywall in sync across turn completion and panel close', async ({
    acceptedTurns,
    agentBilling,
    agentPanel,
    comfyPage,
    getAgentSocket,
    postedMessages,
  }) => {
    test.setTimeout(30_000)
    const page = comfyPage.page
    const paywall = page.getByTestId('agent-credits-exhausted-paywall')

    await test.step('show the standing paywall after an accepted turn exhausts credits', async () => {
      await agentPanel.open()
      agentBilling.setFundingState('exhausted')
      await agentPanel.sendMessage('Complete this workflow without a refusal')
      await expect.poll(() => postedMessages.length).toBe(1)
      pushEvent(await getAgentSocket(), THINKING_EVENT)
      await expect(
        agentPanel.root.getByRole('button', { name: enMessages.agent.stop }),
      ).toBeVisible()
      await expect(paywall).toHaveCount(0)
      pushEvent(await getAgentSocket(), MESSAGE_DONE_EVENT)
      await expect(paywall).toBeVisible()
    })

    await test.step('finish the funded recovery while the panel is closed', async () => {
      const firstTurn = acceptedTurns.at(0)
      assert(firstTurn)
      const history: AgentMessage[] = [
        {
          id: `user-${firstTurn.message_id}`,
          thread_id: firstTurn.thread_id,
          turn_id: firstTurn.message_id,
          seq: 1,
          role: 'user',
          status: 'complete',
          content: { text: 'Complete this workflow without a refusal' },
        },
        {
          id: firstTurn.message_id,
          thread_id: firstTurn.thread_id,
          turn_id: firstTurn.message_id,
          seq: 2,
          role: 'assistant',
          status: 'complete',
          content: { text: 'Done.' },
        },
      ]
      await page.route('**/api/agent/threads/*/messages', (route) =>
        route.request().method() === 'GET'
          ? route.fulfill(jsonRoute(history))
          : route.fallback(),
      )
      agentBilling.setFundingState('funded')
      const recovery = agentBilling.holdNextFundedRefresh()
      await paywall
        .getByRole('button', { name: enMessages.agent.paywall.addCredits })
        .click()
      const topUpDialog = new TopUpCreditsDialog(page)
      await topUpDialog.waitForVisible()
      await recovery.entered
      agentBilling.failSubsequentRefreshes()
      await topUpDialog.close()
      await agentPanel.close()
      recovery.release()
      await recovery.completed
    })

    await test.step('reopen without the stale paywall', async () => {
      await agentPanel.open()
      await expect(
        agentPanel.root.getByTestId('user-message-bubble'),
      ).toHaveText(['Complete this workflow without a refusal'])
      await expect(paywall).toHaveCount(0)
      agentBilling.resumeRefreshes()
    })

    await test.step('show the standing paywall after a second exhaustion', async () => {
      agentBilling.setFundingState('exhausted')
      await agentPanel.sendMessage(
        'Complete another workflow without a refusal',
      )
      await expect.poll(() => postedMessages.length).toBe(2)
      expect(acceptedTurns).toHaveLength(2)
      const secondTurn = acceptedTurns.at(-1)
      assert(secondTurn)
      pushEvent(
        await getAgentSocket(),
        zAgentWsEvent.parse({
          ...THINKING_EVENT,
          data: { ...THINKING_EVENT.data, message_id: secondTurn.message_id },
        }),
      )
      await expect(
        agentPanel.root.getByRole('button', { name: enMessages.agent.stop }),
      ).toBeVisible()
      pushEvent(
        await getAgentSocket(),
        zAgentWsEvent.parse({
          ...MESSAGE_DONE_EVENT,
          data: {
            ...MESSAGE_DONE_EVENT.data,
            message_id: secondTurn.message_id,
          },
        }),
      )
      await expect(paywall).toBeVisible()
    })

    await test.step('remove the standing paywall after the final funded refresh', async () => {
      const recovery = agentBilling.holdNextFundedRefresh()
      agentBilling.setFundingState('funded')
      await paywall
        .getByRole('button', { name: enMessages.agent.paywall.addCredits })
        .click()
      await new TopUpCreditsDialog(page).waitForVisible()
      await recovery.entered
      recovery.release()
      await recovery.completed
      await expect(paywall).toHaveCount(0)
    })
  })

  test('keeps a failed prompt available to retry', async ({
    agentPanel,
    comfyPage,
  }) => {
    // Regression: https://github.com/Comfy-Org/ComfyUI_frontend/pull/16628
    await comfyPage.page.route(
      '**/api/agent/threads/*/messages',
      async (route) => {
        if (route.request().method() !== 'POST') return route.fallback()
        await route.fulfill({
          status: 500,
          body: 'Agent temporarily unavailable',
        })
      },
    )
    await agentPanel.open()

    const prompt = 'Build a product photo workflow'
    await agentPanel.composer.fill(prompt)
    await agentPanel.sendButton.click()

    await expect(agentPanel.root.getByTestId('user-message-bubble')).toHaveText(
      prompt,
    )
    await expect(agentPanel.pendingSendError).toContainText(
      enMessages.agent.sendFailed,
    )
    await expect(agentPanel.composer).toHaveText('')
    await expect(agentPanel.retryPendingButton).toBeEnabled()
    await expect(agentPanel.deletePendingButton).toBeEnabled()
  })

  test('shows a privacy-safe failure without retrying an unreadable accepted response', async ({
    agentPanel,
    comfyPage,
  }) => {
    // Regression: https://github.com/Comfy-Org/ComfyUI_frontend/pull/19740
    let postCount = 0
    await comfyPage.page.route(
      '**/api/agent/threads/*/messages',
      async (route) => {
        if (route.request().method() !== 'POST') return route.fallback()
        postCount += 1
        await route.fulfill({
          status: 202,
          contentType: 'application/json',
          body: 'not-json',
        })
      },
    )
    await agentPanel.open()

    await agentPanel.sendMessage('Build a product photo workflow')

    await expect(agentPanel.pendingSendError).toHaveText(
      enMessages.agent.sendFailedUncertain,
    )
    await expect(agentPanel.composer).toHaveText('')
    await expect(agentPanel.retryPendingButton).toHaveCount(0)
    await expect(agentPanel.deletePendingButton).toBeEnabled()
    expect(postCount).toBe(1)
  })

  test('offers Retry after Cloud rejects the send before starting a turn', async ({
    agentPanel,
    comfyPage,
  }) => {
    let postCount = 0
    let releaseRetryAcknowledgement!: () => void
    const retryAcknowledgement = new Promise<void>((resolve) => {
      releaseRetryAcknowledgement = resolve
    })
    await comfyPage.page.route(
      '**/api/agent/threads/*/messages',
      async (route) => {
        if (route.request().method() !== 'POST') return route.fallback()
        postCount += 1
        if (postCount === 1) {
          await route.fulfill({
            status: 400,
            contentType: 'application/json',
            body: JSON.stringify({
              error: { message: 'Turn could not start' },
            }),
          })
          return
        }
        await retryAcknowledgement
        await route.fulfill({
          status: 202,
          contentType: 'application/json',
          body: JSON.stringify({ thread_id: 'th-html', message_id: 'm-html' }),
        })
      },
    )
    await agentPanel.open()

    await agentPanel.sendMessage('Build a product photo workflow')

    await expect(agentPanel.pendingSendError).toHaveText(
      `${enMessages.agent.sendFailed}: Turn could not start`,
    )
    await expect(agentPanel.retryPendingButton).toBeEnabled()

    await agentPanel.retryPendingButton.click()

    try {
      await expect.poll(() => postCount).toBe(2)
      await expect(agentPanel.sendingSpinner).toBeVisible()
    } finally {
      releaseRetryAcknowledgement()
    }
    await expect(agentPanel.sendingSpinner).toHaveCount(0)
    await expect(agentPanel.pendingSendError).toHaveCount(0)
  })

  test.describe('diagnostic report', () => {
    test.use({
      permissions: ['clipboard-read', 'clipboard-write'],
      crdtDebugEnabled: true,
    })

    test('copies retained tool metadata with privacy sources turned off', async ({
      agentPanel,
      comfyPage,
      getAgentSocket,
    }) => {
      await test.step('turn off every optional privacy source', async () => {
        await agentPanel.open()
        await expect(agentPanel.debugHeading).toBeVisible()
        await agentPanel.turnOffOptionalReportSources()
      })

      await test.step('retain tool metadata without conversation content', async () => {
        const composer = agentPanel.composer
        await composer.fill('private diagnostic prompt')
        await agentPanel.root.getByRole('button', { name: 'Send' }).click()
        await expect(
          agentPanel.root.getByRole('button', { name: 'Stop' }),
        ).toBeVisible()
        await expect(
          agentPanel.root.getByTestId('user-message-bubble'),
        ).toHaveText('private diagnostic prompt')
        await expect(agentPanel.sendingSpinner).toHaveCount(0)
        const ws = await getAgentSocket()
        pushEvent(ws, THINKING_EVENT)
        await expect(
          agentPanel.root.getByText(THINKING_TEXT, { exact: true }),
        ).toBeVisible()

        pushEvent(ws, TOOL_CALL_EVENT)
        await expect(agentPanel.root.getByText('Set widget')).toBeVisible()
      })

      await test.step('copy a report with bounded tool metadata', async () => {
        await agentPanel.copyReportButton.click()
        await expect(agentPanel.copiedButton).toBeVisible()
        await expect
          .poll(async () => {
            const report = await comfyPage.clipboard.readText()
            return {
              serverLogs: report.includes('- Server logs: turned off'),
              settings: report.includes('- Settings: turned off'),
              workflow: report.includes('- Workflow: turned off'),
              toolStatus: report.includes(
                '- Agent tool calls: collected (1/1 retained calls)',
              ),
              toolName: report.includes('"name": "set_widget"'),
              privateThinking: report.includes(THINKING_TEXT),
            }
          })
          .toEqual({
            serverLogs: true,
            settings: true,
            workflow: true,
            toolStatus: true,
            toolName: true,
            privateThinking: false,
          })
      })
    })
  })

  test.describe('composer sizing', () => {
    test.use({
      viewport: { width: 1920, height: 1080 },
      permissions: ['clipboard-read', 'clipboard-write'],
    })

    test('caps long text at 400px and scrolls internally', async ({
      agentPanel,
      comfyPage,
    }) => {
      await agentPanel.open()

      const panel = agentPanel.root
      const composer = agentPanel.composer
      const input = panel.getByTestId('composer-inline-input')

      await comfyPage.clipboard.writeText('A growing prompt line\n'.repeat(14))
      await composer.press('ControlOrMeta+v')
      await expect
        .poll(() =>
          input.evaluate((element) =>
            Math.round(element.getBoundingClientRect().height),
          ),
        )
        .toBeGreaterThan(200)

      await comfyPage.clipboard.writeText(
        'An overflowing prompt line\n'.repeat(60),
      )
      await composer.press('ControlOrMeta+a')
      await composer.press('ControlOrMeta+v')
      await expect
        .poll(() =>
          input.evaluate((element) => ({
            height: Math.round(element.getBoundingClientRect().height),
            scrolls: element.scrollHeight > element.clientHeight,
          })),
        )
        .toEqual({ height: 400, scrolls: true })
      await expect(
        panel.getByText('What do you want to make?'),
      ).toBeInViewport()

      await panel
        .getByRole('button', { name: enMessages.agent.maximize })
        .click()
      await expect
        .poll(() =>
          input.evaluate((element) => ({
            height: Math.round(element.getBoundingClientRect().height),
            scrolls: element.scrollHeight > element.clientHeight,
          })),
        )
        .toEqual({ height: 400, scrolls: true })
      await expect(
        panel.getByText('What do you want to make?'),
      ).toBeInViewport()
    })

    test('starts typing from a click below the first prompt line', async ({
      agentPanel,
      comfyPage,
    }) => {
      await agentPanel.open()

      await agentPanel.clickBelowFirstPromptLine()

      await expect(agentPanel.composer).toBeFocused()
      await comfyPage.page.keyboard.type('hello')
      await expect(agentPanel.composer).toHaveText('hello')
    })
  })

  test('T-28 / PM-677 / FE-1320 keeps the Agent scrollbar track transparent', async ({
    agentPanel,
  }) => {
    await agentPanel.open()

    const scrollContainer = agentPanel.root
      .locator('div.overflow-y-auto')
      .first()
    await expect(scrollContainer).toBeVisible()

    const track = await scrollContainer.evaluate((element) => ({
      backgroundColor: getComputedStyle(element, '::-webkit-scrollbar-track')
        .backgroundColor,
      backgroundImage: getComputedStyle(element, '::-webkit-scrollbar-track')
        .backgroundImage,
      scrollbarColor: getComputedStyle(element).scrollbarColor,
    }))

    expect(track.backgroundColor).toBe('rgba(0, 0, 0, 0)')
    expect(track.backgroundImage).toBe('none')
    expect(track.scrollbarColor).toMatch(/rgba\(0, 0, 0, 0\)$/)
  })

  test('sizes the add-to-prompt menu around its longest item', async ({
    agentPanel,
    comfyPage,
  }) => {
    const page = comfyPage.page
    await agentPanel.open()

    const panel = agentPanel.root
    await panel
      .getByRole('button', { name: enMessages.agent.addToPrompt })
      .click()

    const menu = page.getByRole('menu')
    const longestItem = menu.getByRole('menuitem', {
      name: enMessages.agent.addFromAssets,
    })
    const icon = longestItem.locator('[class*="icon-["]')
    const label = longestItem.getByText(enMessages.agent.addFromAssets, {
      exact: true,
    })
    const items = menu.getByRole('menuitem')

    await expect(longestItem).toBeVisible()
    await expect(items.nth(0)).toHaveAccessibleName(
      enMessages.agent.addFromAssets,
    )
    await expect(items.nth(1)).toHaveAccessibleName(enMessages.agent.nodes)
    await expect(items.nth(2)).toHaveAccessibleName(enMessages.agent.workflows)
    await expect
      .poll(() => menu.boundingBox().then((box) => box?.width))
      .toBeGreaterThan(186)
    await expect
      .poll(async () => {
        const [itemBox, iconBox, labelBox] = await Promise.all([
          longestItem.boundingBox(),
          icon.boundingBox(),
          label.boundingBox(),
        ])
        if (!itemBox || !iconBox || !labelBox) return Number.POSITIVE_INFINITY

        const leftInset = iconBox.x - itemBox.x
        const rightInset =
          itemBox.x + itemBox.width - (labelBox.x + labelBox.width)
        return Math.abs(leftInset - rightInset)
      })
      .toBeLessThanOrEqual(1)
  })

  test('uses the server upload limit for Agent file attachments', async ({
    comfyPage,
    agentPanel,
  }) => {
    test.setTimeout(60_000)
    const page = comfyPage.page
    let uploadCount = 0
    await page.route('**/api/upload/image', async (route) => {
      uploadCount += 1
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          name: 'uploaded_movie.mp4',
          subfolder: '',
          type: 'input',
        }),
      })
    })
    await page.evaluate(() => {
      window.app!.api.serverFeatureFlags.value = {
        ...window.app!.api.serverFeatureFlags.value,
        max_upload_size: 24 * 1024 * 1024,
      }
    })

    await agentPanel.open()
    const panel = page.locator('#agent-panel-root')
    const fileInput = panel.getByTestId('agent-file-input')
    function mp4Buffer(size: number) {
      const buffer = Buffer.alloc(size)
      buffer.write('ftyp', 4, 'ascii')
      return buffer
    }

    const uploadResponse = page.waitForResponse('**/api/upload/image')
    await fileInput.setInputFiles({
      name: 'movie.mp4',
      mimeType: 'video/mp4',
      buffer: mp4Buffer(21 * 1024 * 1024),
    })
    expect((await uploadResponse).ok()).toBe(true)
    await expect(
      panel
        .getByTestId('composer-asset-section')
        .getByRole('group', { name: 'movie.mp4' }),
    ).toBeVisible()
    await expect.poll(() => uploadCount).toBe(1)

    await fileInput.setInputFiles({
      name: 'too-large.mp4',
      mimeType: 'video/mp4',
      buffer: mp4Buffer(25 * 1024 * 1024),
    })
    await expect(
      comfyPage.toast.withText('too-large.mp4 is larger than 24 MB'),
    ).toBeVisible()
    await expect(
      panel.getByRole('group', { name: 'too-large.mp4' }),
    ).toHaveCount(0)
    await expect.poll(() => uploadCount).toBe(1)
  })

  test('exits node selection when the active workflow changes', async ({
    agentPanel,
    comfyPage,
  }) => {
    const page = comfyPage.page
    await agentPanel.open()

    const panel = agentPanel.root
    await panel
      .getByRole('button', { name: enMessages.agent.addToPrompt })
      .click()
    await page.getByRole('menuitem', { name: enMessages.agent.nodes }).click()
    const selectionBanner = page.getByTestId('node-selection-mode-banner')
    await expect(selectionBanner).toBeVisible()

    await comfyPage.menu.topbar.newWorkflowButton.click()

    await expect(selectionBanner).toHaveCount(0)
  })

  test('edits and resubmits the last prompt after stopping its turn', async ({
    agentPanel,
    postedMessages,
    getAgentSocket,
  }) => {
    await agentPanel.open()

    const panel = agentPanel.root
    const composer = agentPanel.composer
    const originalPrompt = 'Build a rainy city at night'
    const revisedPrompt = 'Build a rainy city at sunrise'

    await composer.fill(originalPrompt)
    await panel.getByRole('button', { name: enMessages.agent.send }).click()
    await expect.poll(() => postedMessages.length).toBe(1)

    await expect(
      panel.getByRole('button', { name: enMessages.g.edit, exact: true }),
    ).toHaveCount(0)
    await panel.getByRole('button', { name: enMessages.agent.stop }).click()
    await expect(
      panel.getByRole('button', { name: enMessages.g.edit, exact: true }),
    ).toHaveCount(0)

    pushEvent(await getAgentSocket(), MESSAGE_DONE_EVENT)
    const editButton = panel.getByRole('button', {
      name: enMessages.g.edit,
      exact: true,
    })
    await expect(editButton).toHaveCount(1)
    await expect(editButton).toHaveCSS('pointer-events', 'none')

    await editButton.focus()
    await expect(editButton).toHaveCSS('pointer-events', 'auto')
    await composer.focus()
    await expect(editButton).toHaveCSS('pointer-events', 'none')

    await panel.getByText(originalPrompt, { exact: true }).last().hover()
    await expect(editButton).toHaveCSS('pointer-events', 'auto')
    await editButton.click()

    await expect(composer).toHaveText(originalPrompt)
    await expect(composer).toBeFocused()

    await composer.fill(revisedPrompt)
    await panel.getByRole('button', { name: enMessages.agent.send }).click()
    await expect.poll(() => postedMessages.length).toBe(2)
    expect(postedMessages[1]).toContain(revisedPrompt)
  })
})
