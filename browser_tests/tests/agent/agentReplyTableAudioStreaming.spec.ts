import assert from 'node:assert/strict'

import { promptHistoryTest } from '@e2e/fixtures/agentPromptHistoryFixture'
import { WorkflowsSidebarTab } from '@e2e/fixtures/components/SidebarTab'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import { webSocketFixture } from '@e2e/fixtures/ws'
import {
  agentMessageDeltaEvent,
  agentTest,
} from '@e2e/tests/agent/agentPanelMocks'
import { expect, mergeTests } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

const test = mergeTests(agentTest, webSocketFixture)

import { tone } from '@e2e/tests/agent/replyAudioTone'

function row(name: string) {
  return `| ${name} | [listen](/api/view?filename=${name}.wav&type=output) | Conversational | 30 seconds | 8000 Hz | Recording studio |`
}

async function tabTo(page: Page, target: Locator) {
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab')
    if (await target.evaluate((el) => el === document.activeElement)) return
  }
}

async function trackAudio(page: Page) {
  const players = await page.evaluateHandle(() => {
    const seen = new Set(document.querySelectorAll('audio'))
    document.addEventListener(
      'play',
      (event) => {
        if (event.target instanceof HTMLAudioElement) seen.add(event.target)
      },
      true,
    )
    return seen
  })
  const playing = () =>
    players.evaluate(
      (seen) => Array.from(seen).filter((el) => !el.paused && !el.ended).length,
    )
  return { players, playing }
}

async function play(scope: Locator, name: string) {
  const row = scope.getByRole('row').filter({ hasText: name })
  await row.getByRole('button', { name: 'Play ' + name + '.wav' }).click()
  const audio = row.locator('audio')
  await expect
    .poll(() => audio.evaluate((el: HTMLAudioElement) => el.currentTime))
    .toBeGreaterThan(0)
  const original = await audio.elementHandle()
  assert(original)
  return original
}

const table = [
  '| Take | Audio | Delivery | Duration | Sample rate | Recording location |',
  '| --- | --- | --- | --- | --- | --- |',
  row('tone1'),
  row('tone2'),
].join('\n')
async function expectStopped(first: Awaited<ReturnType<typeof play>>) {
  try {
    await expect
      .poll(() =>
        first.evaluate((el: HTMLMediaElement) => el.paused && !el.ended),
      )
      .toBe(true)
  } finally {
    await first.dispose()
  }
}

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26044
test.describe(
  'Agent reply table audio during streaming',
  { tag: '@cloud' },
  () => {
    test.use({ connectWebSocketToServer: false })

    test.beforeEach(
      async ({ agentPanel, getAgentSocket, page, postedMessages }) => {
        await page.route('**/api/view?filename=tone*.wav*', (route) =>
          route.fulfill({ contentType: 'audio/wav', body: tone() }),
        )
        await agentPanel.open()
        await agentPanel.resizeTo(420)
        const socket = await getAgentSocket()
        await agentPanel.sendMessage('Compare these takes')
        await expect.poll(() => postedMessages).toHaveLength(1)
        socket.send(JSON.stringify(agentMessageDeltaEvent(table)))
      },
    )

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26053
    test('streaming audio does not pull focus from composer', async ({
      agentPanel,
      getAgentSocket,
    }) => {
      const scope = agentPanel.root
      const control = agentPanel.composer
      const original = await play(scope, 'tone1')
      await control.focus()
      await expect(control).toBeFocused()
      const socket = await getAgentSocket()
      socket.send(JSON.stringify(agentMessageDeltaEvent('\n' + row('tone3'))))
      await expect(
        scope.getByRole('button', { name: 'Play tone3.wav' }),
      ).toBeVisible()
      await expect(control).toBeFocused()
      await original.dispose()
    })

    test('streaming audio does not pull focus from Copy table', async ({
      agentPanel,
      getAgentSocket,
      page,
    }) => {
      await agentPanel.root
        .getByRole('button', { name: 'Expand table' })
        .click()
      const scope = page.getByRole('dialog', { name: 'Table' })
      const control = scope.getByRole('button', { name: 'Copy table' })
      const original = await play(scope, 'tone1')
      await control.focus()
      await expect(control).toBeFocused()
      const socket = await getAgentSocket()
      socket.send(JSON.stringify(agentMessageDeltaEvent('\n' + row('tone3'))))
      await expect(
        scope.getByRole('button', { name: 'Play tone3.wav' }),
      ).toBeVisible()
      await expect(control).toBeFocused()
      await original.dispose()
    })

    test('closing the expanded table stops playback', async ({
      agentPanel,
      page,
    }) => {
      await agentPanel.root
        .getByRole('button', { name: 'Expand table' })
        .click()
      const dialog = page.getByRole('dialog', { name: 'Table' })
      const first = await play(dialog, 'tone1')
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
      await expectStopped(first)
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26044#discussion_r5053674355
    test('playback continues while another row streams in chunks and stops on close', async ({
      agentPanel,
      getAgentSocket,
      page,
    }) => {
      const { playing } = await trackAudio(page)
      const first = await play(agentPanel.root, 'tone1')
      const socket = await getAgentSocket()
      const pause = agentPanel.root.getByRole('button', {
        name: 'Pause tone1.wav',
      })
      await page.keyboard.press('Tab')
      await page.keyboard.press('Shift+Tab')
      await expect(pause).toBeFocused()
      const next = row('tone3')
      const split = next.indexOf('[listen]')
      const third = agentPanel.root
        .getByRole('row')
        .filter({ hasText: 'tone3' })

      async function expectProgress() {
        const audio = agentPanel.root
          .getByRole('row')
          .filter({ hasText: 'tone1' })
          .locator('audio')
        expect(
          await audio.evaluate((el, original) => el === original, first),
        ).toBe(true)
        await expect(
          agentPanel.root.getByRole('button', { name: 'Pause tone1.wav' }),
        ).toBeVisible()
        await expect(pause).toBeFocused()
        const position = await first.evaluate(
          (el: HTMLMediaElement) => el.currentTime,
        )
        expect(position).toBeGreaterThanOrEqual(previous)
        await expect
          .poll(() => first.evaluate((el: HTMLMediaElement) => el.currentTime))
          .toBeGreaterThan(position)
        previous = await first.evaluate(
          (el: HTMLMediaElement) => el.currentTime,
        )
        await expect.poll(playing).toBe(1)
      }

      let previous = await first.evaluate(
        (el: HTMLMediaElement) => el.currentTime,
      )
      socket.send(
        JSON.stringify(agentMessageDeltaEvent('\n' + next.slice(0, split))),
      )
      await expect(third).toBeVisible()
      await expectProgress()
      socket.send(JSON.stringify(agentMessageDeltaEvent(next.slice(split))))
      await expect(
        third.getByRole('button', { name: 'Play tone3.wav' }),
      ).toBeVisible()
      await expectProgress()

      await agentPanel.close()
      await expectStopped(first)
      await expect.poll(playing).toBe(0)
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26053
    test('two rapid streamed rows keep the expanded player focused and playing', async ({
      agentPanel,
      getAgentSocket,
      page,
    }) => {
      await agentPanel.root
        .getByRole('button', { name: 'Expand table' })
        .click()
      const dialog = page.getByRole('dialog', { name: 'Table' })
      const { playing } = await trackAudio(page)
      const first = await play(dialog, 'tone1')
      const pause = dialog.getByRole('button', { name: 'Pause tone1.wav' })
      await expect(pause).toBeFocused()
      const socket = await getAgentSocket()
      socket.send(JSON.stringify(agentMessageDeltaEvent('\n' + row('tone3'))))
      socket.send(JSON.stringify(agentMessageDeltaEvent('\n' + row('tone4'))))
      await expect(
        dialog.getByRole('button', { name: 'Play tone3.wav' }),
      ).toBeVisible()
      await expect(
        dialog.getByRole('button', { name: 'Play tone4.wav' }),
      ).toBeVisible()
      await expect(pause).toBeFocused()
      const position = await first.evaluate(
        (el: HTMLAudioElement) => el.currentTime,
      )
      await expect
        .poll(() =>
          first.evaluate((el: HTMLAudioElement) =>
            el.isConnected && !el.paused ? el.currentTime : 0,
          ),
        )
        .toBeGreaterThan(position)
      expect(await playing()).toBe(1)
      await page.keyboard.press('Enter')
      await expectStopped(first)
      await expect.poll(playing).toBe(0)
    })

    test('playing a second row pauses the first', async ({ agentPanel }) => {
      const first = await play(agentPanel.root, 'tone1')
      const second = await play(agentPanel.root, 'tone2')
      await expectStopped(first)
      expect(await second.evaluate((el: HTMLMediaElement) => el.paused)).toBe(
        false,
      )
      await second.dispose()
    })
  },
)

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26046
test.describe('Expanded table draft replacement', { tag: '@cloud' }, () => {
  test.use({ connectWebSocketToServer: false })

  test('removing the playing row silences it and preserves keyboard access', async ({
    agentPanel,
    getAgentSocket,
    page,
    postedMessages,
  }) => {
    await page.route('**/api/view?filename=tone*.wav*', (route) =>
      route.fulfill({ contentType: 'audio/wav', body: tone() }),
    )
    await agentPanel.open()
    await agentPanel.resizeTo(420)
    const socket = await getAgentSocket()
    await agentPanel.sendMessage('Compare these takes')
    await expect.poll(() => postedMessages).toHaveLength(1)
    const event = agentMessageDeltaEvent('')
    assert(event.type === 'agent_message_delta')
    const { thread_id, message_id } = event.data
    function replaceRows(first: string, second?: string) {
      const text = [
        '| Take | Audio | Delivery | Duration | Sample rate | Recording location |',
        '| --- | --- | --- | --- | --- | --- |',
        row(first),
        ...(second ? [row(second)] : []),
      ].join('\n')
      socket.send(
        JSON.stringify({
          type: 'agent_message_draft',
          data: { thread_id, message_id, text },
        }),
      )
    }
    replaceRows('tone1', 'tone2')
    const expand = agentPanel.root.getByRole('button', { name: 'Expand table' })
    await expand.focus()
    await page.keyboard.press('Enter')
    const dialog = page.getByRole('dialog', { name: 'Table' })
    await dialog.getByRole('button', { name: 'Play tone1.wav' }).focus()
    await page.keyboard.press('Enter')
    const original = await dialog
      .getByRole('row')
      .filter({ hasText: 'tone1' })
      .locator('audio')
      .elementHandle()
    assert(original)
    await expect
      .poll(() => original.evaluate((el: HTMLAudioElement) => el.currentTime))
      .toBeGreaterThan(0)
    const { players, playing } = await trackAudio(page)
    expect(await playing()).toBe(1)
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26053
    async function expectPlaybackAfterRefresh(next: string) {
      const before = await original.evaluate(
        (el: HTMLAudioElement) => el.currentTime,
      )
      replaceRows('tone1', next)
      await expect(
        dialog.getByRole('button', { name: `Play ${next}.wav` }),
      ).toBeVisible()
      await expect(
        dialog.getByRole('button', { name: 'Pause tone1.wav' }),
      ).toBeFocused()
      await expect
        .poll(() =>
          original.evaluate((el: HTMLAudioElement) =>
            el.isConnected && !el.paused ? el.currentTime : 0,
          ),
        )
        .toBeGreaterThan(before)
      expect(await playing()).toBe(1)
    }
    await expectPlaybackAfterRefresh('tone4')
    await expectPlaybackAfterRefresh('tone5')
    replaceRows('tone2', 'tone3')
    await expect(
      dialog.getByRole('button', { name: 'Play tone3.wav' }),
    ).toBeVisible()
    await expect(dialog.getByText('tone1', { exact: true })).toHaveCount(0)
    await expect
      .poll(() =>
        original.evaluate(
          (el: HTMLAudioElement) => !el.isConnected && el.paused && !el.ended,
        ),
      )
      .toBe(true)
    expect(await playing()).toBe(0)
    await page.keyboard.press('Tab')
    await expect(
      dialog.getByRole('button', { name: 'Copy table' }),
    ).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(expand).toBeFocused()
    // Remove the last row completely before reusing its position.
    async function startLastTake(name: string) {
      await page.keyboard.press('Enter')
      const take = dialog.getByRole('row').filter({ hasText: name })
      const button = take.getByRole('button', {
        name: 'Play ' + name + '.wav',
        exact: true,
      })
      await expect(button).toHaveCount(1)
      expect(await playing()).toBe(0)
      await tabTo(page, button)
      await expect(button).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(
        take.getByRole('button', { name: 'Pause ' + name + '.wav' }),
      ).toBeFocused()
      const audio = await take.locator('audio').elementHandle()
      assert(audio)
      await expect
        .poll(() =>
          audio.evaluate(
            (el: HTMLAudioElement, file) =>
              !el.paused &&
              new URL(el.currentSrc).searchParams.get('filename') === file
                ? el.currentTime
                : 0,
            name + '.wav',
          ),
        )
        .toBeGreaterThan(0)
      expect(await playing()).toBe(1)
      return audio
    }
    const removed = await startLastTake('tone3')
    replaceRows('tone2')
    await expect(dialog.getByRole('row')).toHaveCount(2)
    await expect(dialog.getByText('tone3', { exact: true })).toHaveCount(0)
    await expect.poll(playing).toBe(0)
    replaceRows('tone2', 'tone6')
    const replacement = dialog.getByRole('button', { name: 'Play tone6.wav' })
    await expect(replacement).toBeVisible()
    await expect(replacement).not.toBeFocused()
    await page.keyboard.press('Escape')
    await expect(expand).toBeFocused()
    const reopened = await startLastTake('tone6')
    async function expectReopenedPlayback() {
      const time = () =>
        reopened.evaluate((el: HTMLAudioElement) =>
          el.isConnected &&
          !el.paused &&
          new URL(el.currentSrc).searchParams.get('filename') === 'tone6.wav'
            ? el.currentTime
            : 0,
        )
      const baseline = await time()
      await expect.poll(time).toBeGreaterThan(baseline)
    }
    await expectReopenedPlayback()
    replaceRows('tone7', 'tone6')
    await expect(
      dialog.getByRole('button', { name: 'Play tone7.wav' }),
    ).toBeVisible()
    await expect(
      dialog.getByRole('button', { name: 'Pause tone6.wav' }),
    ).toBeFocused()
    expect(await playing()).toBe(1)
    await expectReopenedPlayback()
    await expectStopped(removed)
    await page.keyboard.press('Escape')
    await expect(expand).toBeFocused()
    await expectStopped(reopened)
    await expect.poll(playing).toBe(0)
    await tabTo(page, agentPanel.composer)
    await expect(agentPanel.composer).toBeFocused()
    await page.keyboard.type('next')
    await expect(agentPanel.composer).toContainText('next')
    expect(await playing()).toBe(0)
    await original.dispose()
    await players.dispose()
  })
})

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26046
promptHistoryTest.describe('Interrupted reply table', { tag: '@cloud' }, () => {
  promptHistoryTest.use({ connectWebSocketToServer: false })
  promptHistoryTest(
    'cancelled table audio stays silent with one keyboard target per take after reopening',
    async ({ agentPanel, page, promptHistory }) => {
      await page.route('**/api/view?filename=tone*.wav*', (route) =>
        route.fulfill({ contentType: 'audio/wav', body: tone() }),
      )
      await agentPanel.open()
      await agentPanel.resizeTo(420)
      await agentPanel.sendMessage('Compare these takes')
      await expect.poll(() => promptHistory.requests).toHaveLength(1)
      await promptHistory.streamLatestTurn(table)
      const first = await play(agentPanel.root, 'tone1')
      const { players, playing } = await trackAudio(page)
      expect(await playing()).toBe(1)
      promptHistory.persistDraft(table)
      await agentPanel.stopButton.click()
      await expect(agentPanel.stopButton).toHaveCount(0)
      // Stop ends generation. A retained player must still be controllable.
      const active = await playing()
      expect(active).toBeLessThanOrEqual(1)
      await expect(
        agentPanel.root.getByRole('button', { name: 'Pause tone1.wav' }),
      ).toHaveCount(active)
      expect(
        await first.evaluate(
          (el: HTMLAudioElement) => el.paused || el.isConnected,
        ),
      ).toBe(true)
      await agentPanel.close()
      await expect.poll(playing).toBe(0)
      await agentPanel.open()
      await expectStopped(first)
      const expand = agentPanel.root.getByRole('button', {
        name: 'Expand table',
      })
      await expect(expand).toBeVisible()
      await expand.focus()
      await page.keyboard.press('Enter')
      const dialog = page.getByRole('dialog', { name: 'Table' })
      async function expectKeyboardTarget(take: string) {
        const button = dialog.getByRole('button', {
          name: 'Play ' + take + '.wav',
          exact: true,
        })
        await expect(button).toHaveCount(1)
        await tabTo(page, button)
        await expect(button).toBeFocused()
      }
      await expectKeyboardTarget('tone1')
      await expectKeyboardTarget('tone2')
      await page.keyboard.press('Escape')
      await expect(expand).toBeFocused()
      await expect(
        agentPanel.root.getByRole('button', { name: /^Play tone/ }),
      ).toHaveCount(2)
      expect(await playing()).toBe(0)
      await players.dispose()
    },
  )
})

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26046
promptHistoryTest.describe(
  'Streaming table across workflows',
  { tag: '@cloud' },
  () => {
    promptHistoryTest.use({ connectWebSocketToServer: false })
    const name = 'Audio study'
    const scenarios = [
      {
        action: 'switching workflows',
        leave: async (page: Page) => {
          await page
            .getByRole('button', {
              name: enMessages.sideToolbar.newBlankWorkflow,
              exact: true,
            })
            .click()
          const tabs = page.getByTestId('workflow-tab')
          await expect(tabs).toHaveCount(2)
          await expect(tabs.last().getByRole('tab')).toHaveAttribute(
            'aria-selected',
            'true',
          )
        },
        restore: async (page: Page) => {
          await new Topbar(page).getWorkflowTab(name).click()
        },
      },
      {
        action: 'closing a saved workflow',
        leave: async (page: Page) => {
          const topbar = new Topbar(page)
          await topbar.closeWorkflowTab(name)
          await expect(topbar.getWorkflowTab(name)).toHaveCount(0)
        },
        restore: async (page: Page) => {
          const sidebar = new WorkflowsSidebarTab(page)
          await sidebar.open()
          await sidebar.getPersistedItem(name).click()
          await sidebar.close()
        },
      },
    ]
    for (const { action, leave, restore } of scenarios) {
      promptHistoryTest(
        `${action} stops hidden audio and restores one usable player`,
        async ({ agentPanel, page, promptHistory, workflowSelection }) => {
          await page.route('**/api/view?filename=tone*.wav*', (route) =>
            route.fulfill({ contentType: 'audio/wav', body: tone() }),
          )
          await agentPanel.open()
          const topbar = new Topbar(page)
          const saving = topbar.saveWorkflowAs(name)
          await expect.poll(() => workflowSelection.savedPaths.length).toBe(1)
          workflowSelection.finishSave(true)
          await saving
          await agentPanel.sendMessage('Compare these takes')
          await expect.poll(() => promptHistory.requests).toHaveLength(1)
          await promptHistory.streamLatestTurn(table)
          promptHistory.persistDraft(table)
          const { players, playing } = await trackAudio(page)
          const first = await play(agentPanel.root, 'tone1')
          await expect(agentPanel.stopButton).toBeVisible()
          expect(await playing()).toBe(1)
          const saved = topbar.getWorkflowTab(name)
          await expect(saved).toBeVisible()
          await leave(page)
          const control = agentPanel.root.getByRole('button', {
            name: /^(Play|Pause) tone1\.wav$/,
          })
          await expect(control).toHaveCount(0)
          await expectStopped(first)
          expect(await playing()).toBe(0)
          await restore(page)
          await expect(saved.getByRole('tab')).toHaveAttribute(
            'aria-selected',
            'true',
          )
          await expect(control).toHaveCount(1)
          expect(await playing()).toBe(0)
          const resumed = await play(agentPanel.root, 'tone1')
          expect(await playing()).toBe(1)
          await control.click()
          await expectStopped(resumed)
          expect(await playing()).toBe(0)
          await players.dispose()
        },
      )
    }
  },
)
