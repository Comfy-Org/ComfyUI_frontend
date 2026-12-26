import { assetPath } from '@e2e/fixtures/utils/paths'
import { webSocketFixture } from '@e2e/fixtures/ws'
import {
  MESSAGE_DONE_EVENT,
  agentMessageDeltaEvent,
  agentTest,
} from '@e2e/tests/agent/agentPanelMocks'
import { expect, mergeTests } from '@playwright/test'
import type { Locator } from '@playwright/test'

const test = mergeTests(agentTest, webSocketFixture)

function pausedBeforeEnd(button: Locator): Promise<boolean> {
  return button.evaluate((element) => {
    const audio = element.parentElement?.querySelector('audio')
    return audio instanceof HTMLMediaElement && audio.paused && !audio.ended
  })
}

function isPlaying(button: Locator): Promise<boolean> {
  return button.evaluate((element) => {
    const audio = element.parentElement?.querySelector('audio')
    return audio instanceof HTMLMediaElement && !audio.paused
  })
}

test.describe('Agent reply table audio', { tag: ['@cloud', '@ui'] }, () => {
  test.use({ connectWebSocketToServer: false })

  test(
    'plays audio links in a table one at a time',
    {
      annotation: {
        type: 'feature',
        description: 'https://linear.app/comfyorg/issue/FRONT-5460',
      },
    },
    async ({ agentPanel, getAgentSocket, page, postedMessages }) => {
      await page.route('**/view?filename=take_*', (route) =>
        route.fulfill({
          path: assetPath('silence.wav'),
          contentType: 'audio/wav',
        }),
      )
      await agentPanel.open()
      const socket = await getAgentSocket()
      await agentPanel.sendMessage('Give me two voice takes')
      await expect.poll(() => postedMessages).toHaveLength(1)
      socket.send(
        JSON.stringify(
          agentMessageDeltaEvent(
            [
              '| # | Delivery | Link |',
              '| --- | --- | --- |',
              '| 1 | Calm | [play](/api/view?filename=take_1.wav&type=output) |',
              '| 2 | Excited | [play](/api/view?filename=take_2.wav&type=output) |',
            ].join('\n'),
          ),
        ),
      )
      socket.send(JSON.stringify(MESSAGE_DONE_EVENT))

      const table = agentPanel.root
        .getByTestId('markdown-stream')
        .last()
        .getByRole('table')
      const first = table.getByRole('button', { name: 'Play take_1.wav' })
      const second = table.getByRole('button', { name: 'Play take_2.wav' })
      await expect(first).toBeVisible()
      await expect(second).toBeVisible()
      await expect(table.getByRole('link', { name: 'play' })).toHaveCount(2)

      // Loop the first take so it cannot end on its own before the second
      // starts; only the exclusive-playback pause can stop it.
      await first.evaluate((element) => {
        const audio = element.parentElement?.querySelector('audio')
        if (audio instanceof HTMLMediaElement) audio.loop = true
      })
      await first.click()
      const firstPause = table.getByRole('button', {
        name: 'Pause take_1.wav',
      })
      await expect.poll(() => isPlaying(firstPause)).toBe(true)

      await second.click()
      const secondPause = table.getByRole('button', {
        name: 'Pause take_2.wav',
      })
      await expect.poll(() => isPlaying(secondPause)).toBe(true)
      await expect(first).toBeVisible()
      expect(await pausedBeforeEnd(first)).toBe(true)
    },
  )
})
