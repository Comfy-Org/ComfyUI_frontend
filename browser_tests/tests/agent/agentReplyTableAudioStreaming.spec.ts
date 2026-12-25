import assert from 'node:assert/strict'

import { webSocketFixture } from '@e2e/fixtures/ws'
import {
  agentMessageDeltaEvent,
  agentTest,
} from '@e2e/tests/agent/agentPanelMocks'
import { expect, mergeTests } from '@playwright/test'
import type { Locator } from '@playwright/test'

const test = mergeTests(agentTest, webSocketFixture)

// A 30-second 440 Hz tone keeps natural completion outside the assertion window.
function tone() {
  const rate = 8000
  const samples = rate * 30
  const wav = Buffer.alloc(44 + samples)
  wav.write('RIFF')
  wav.writeUInt32LE(36 + samples, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(rate, 24)
  wav.writeUInt32LE(rate, 28)
  wav.writeUInt16LE(1, 32)
  wav.writeUInt16LE(8, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(samples, 40)
  for (let i = 0; i < samples; i++) {
    wav[44 + i] = 128 + Math.round(8 * Math.sin((2 * Math.PI * 440 * i) / rate))
  }
  return wav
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

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26044
test.describe(
  'Agent reply table audio during streaming',
  { tag: '@cloud' },
  () => {
    test.use({ connectWebSocketToServer: false })
    function row(name: string) {
      return `| ${name} | [listen](/api/view?filename=${name}.wav&type=output) | Conversational | 30 seconds | 8000 Hz | Recording studio |`
    }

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
        const table = [
          '| Take | Audio | Delivery | Duration | Sample rate | Recording location |',
          '| --- | --- | --- | --- | --- | --- |',
          row('tone1'),
          row('tone2'),
        ].join('\n')
        socket.send(JSON.stringify(agentMessageDeltaEvent(table)))
      },
    )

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

    test('streaming a row stops the replaced player', async ({
      agentPanel,
      getAgentSocket,
    }) => {
      const first = await play(agentPanel.root, 'tone1')
      const socket = await getAgentSocket()
      socket.send(JSON.stringify(agentMessageDeltaEvent('\n' + row('tone3'))))
      await expect(
        agentPanel.root.getByRole('button', { name: 'Play tone3.wav' }),
      ).toBeVisible()
      await expectStopped(first)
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
