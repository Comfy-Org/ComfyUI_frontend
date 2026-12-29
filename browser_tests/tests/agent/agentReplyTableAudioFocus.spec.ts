import assert from 'node:assert/strict'

import { webSocketFixture } from '@e2e/fixtures/ws'
import {
  agentMessageDeltaEvent,
  agentTest,
} from '@e2e/tests/agent/agentPanelMocks'
import { expect, mergeTests } from '@playwright/test'
import type { ElementHandle, Locator, Page } from '@playwright/test'

declare global {
  interface Window {
    __agentAudioSeen?: Set<HTMLAudioElement>
  }
}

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

function audioRow(name: string) {
  return `| ${name} | [listen](/api/view?filename=${name}.wav&type=output) | Conversational | 30 seconds | 8000 Hz | Recording studio |`
}

function playingCount(page: Page) {
  return page.evaluate(
    () =>
      Array.from(document.querySelectorAll('audio')).filter(
        (el) => !el.paused && !el.ended,
      ).length,
  )
}

async function startPlayback(scope: Locator, name: string) {
  const audio = scope
    .getByRole('row')
    .filter({ hasText: name })
    .locator('audio')
  await expect
    .poll(() => audio.evaluate((el: HTMLAudioElement) => el.currentTime))
    .toBeGreaterThan(0)
  const original = await audio.elementHandle()
  assert(original)
  return original as ElementHandle<HTMLAudioElement>
}

async function expectOrphanSilent(original: ElementHandle<HTMLAudioElement>) {
  await expect
    .poll(() =>
      original.evaluate((el) => ({
        connected: el.isConnected,
        paused: el.paused,
        ended: el.ended,
      })),
    )
    .toEqual({ connected: false, paused: true, ended: false })
}

// Sends each new row as its own delta with no await between them, so the
// second replacement lands while the first restore is still pending.
function streamRowsBackToBack(
  socket: { send(data: string): void },
  count: number,
) {
  for (let i = 3; i < 3 + count; i++) {
    socket.send(
      JSON.stringify(agentMessageDeltaEvent('\n' + audioRow(`tone${i}`))),
    )
  }
}

// Retains every audio element ever rendered, so a detached or hidden copy that
// keeps playing still counts.
async function trackAudio(page: Page) {
  await page.evaluate(() => {
    const seen = new Set<HTMLAudioElement>()
    const collect = () =>
      document.querySelectorAll('audio').forEach((el) => seen.add(el))
    collect()
    new MutationObserver(collect).observe(document.body, {
      childList: true,
      subtree: true,
    })
    window.__agentAudioSeen = seen
  })
}

function playingAnywhere(page: Page) {
  return page.evaluate(() => {
    const seen = window.__agentAudioSeen
    if (!seen) throw new Error('trackAudio has not run')
    return Array.from(seen).filter((el) => !el.paused && !el.ended).length
  })
}

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26053
async function expectContinuity(
  scope: Locator,
  original: ElementHandle<HTMLAudioElement>,
) {
  await expect(
    scope.getByRole('button', { name: 'Pause tone1.wav' }),
  ).toBeFocused()
  const before = await original.evaluate((el) => el.currentTime)
  await expect
    .poll(() =>
      original.evaluate((el) =>
        el.isConnected && !el.paused ? el.currentTime : 0,
      ),
    )
    .toBeGreaterThan(before)
}

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26044
// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26046
test.describe(
  'Agent reply table audio keyboard focus across a streamed update',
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
        const table = [
          '| Take | Audio | Delivery | Duration | Sample rate | Recording location |',
          '| --- | --- | --- | --- | --- | --- |',
          audioRow('tone1'),
          audioRow('tone2'),
        ].join('\n')
        socket.send(JSON.stringify(agentMessageDeltaEvent(table)))
      },
    )

    test('keyboard focus on the playing take survives the replacement', async ({
      agentPanel,
      getAgentSocket,
      page,
    }) => {
      const play = agentPanel.root.getByRole('button', {
        name: 'Play tone1.wav',
      })
      await play.focus()
      await page.keyboard.press('Enter')
      const original = await startPlayback(agentPanel.root, 'tone1')
      const socket = await getAgentSocket()
      socket.send(
        JSON.stringify(agentMessageDeltaEvent('\n' + audioRow('tone3'))),
      )
      await expect(
        agentPanel.root.getByRole('button', { name: 'Play tone3.wav' }),
      ).toBeVisible()
      await expectContinuity(agentPanel.root, original)
      await page.keyboard.press('Enter')
      await expect(play).toBeFocused()
      expect(await playingCount(page)).toBe(0)
      await page.keyboard.press('Enter')
      await startPlayback(agentPanel.root, 'tone1')
      expect(await playingCount(page)).toBe(1)
      await original.dispose()
    })

    test('a take playing while focus is elsewhere does not pull focus', async ({
      agentPanel,
      getAgentSocket,
    }) => {
      await agentPanel.root
        .getByRole('button', { name: 'Play tone1.wav' })
        .click()
      await startPlayback(agentPanel.root, 'tone1')
      await agentPanel.composer.focus()
      const socket = await getAgentSocket()
      socket.send(
        JSON.stringify(agentMessageDeltaEvent('\n' + audioRow('tone3'))),
      )
      await expect(
        agentPanel.root.getByRole('button', { name: 'Play tone3.wav' }),
      ).toBeVisible()
      await expect(agentPanel.composer).toBeFocused()
    })
  },
)

// FRONT-5460: the expanded Table dialog traps focus, so a replaced player
// parks focus on the dialog instead of the page body.
test.describe(
  'Agent expanded reply table keeps keyboard focus across streamed updates',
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
        const table = [
          '| Take | Audio | Delivery | Duration | Sample rate | Recording location |',
          '| --- | --- | --- | --- | --- | --- |',
          audioRow('tone1'),
          audioRow('tone2'),
        ].join('\n')
        socket.send(JSON.stringify(agentMessageDeltaEvent(table)))
      },
    )

    for (const updates of [1, 2]) {
      test(`Enter pauses the focused take after ${updates} streamed update(s), Escape silences it`, async ({
        agentPanel,
        getAgentSocket,
        page,
      }) => {
        const expand = agentPanel.root.getByRole('button', {
          name: 'Expand table',
        })
        await expand.focus()
        await page.keyboard.press('Enter')
        const dialog = page.getByRole('dialog', { name: 'Table' })
        await expect(dialog).toBeVisible()
        const play = dialog.getByRole('button', { name: 'Play tone1.wav' })
        await play.focus()
        await page.keyboard.press('Enter')
        const original = await startPlayback(dialog, 'tone1')
        await trackAudio(page)

        const socket = await getAgentSocket()
        streamRowsBackToBack(socket, updates)
        await expect(
          dialog.getByRole('button', { name: `Play tone${2 + updates}.wav` }),
        ).toBeVisible()
        await expectContinuity(dialog, original)
        expect(await playingAnywhere(page)).toBe(1)
        await page.keyboard.press('Enter')
        await expect.poll(() => playingAnywhere(page)).toBe(0)

        await expect(play).toBeFocused()
        await page.keyboard.press('Enter')
        const restarted = await startPlayback(dialog, 'tone1')
        expect(await playingAnywhere(page)).toBe(1)

        await page.keyboard.press('Escape')
        await expect(dialog).toBeHidden()
        await expectOrphanSilent(restarted)
        expect(await playingAnywhere(page)).toBe(0)
        await expect(expand).toBeFocused()
        await original.dispose()
        await restarted.dispose()
      })
    }

    test('a take playing while focus is on another dialog control does not pull focus', async ({
      agentPanel,
      getAgentSocket,
      page,
    }) => {
      await agentPanel.root
        .getByRole('button', { name: 'Expand table' })
        .click()
      const dialog = page.getByRole('dialog', { name: 'Table' })
      await dialog.getByRole('button', { name: 'Play tone1.wav' }).click()
      await startPlayback(dialog, 'tone1')
      const copy = dialog.getByRole('button', { name: 'Copy table' })
      await copy.focus()
      const socket = await getAgentSocket()
      socket.send(
        JSON.stringify(agentMessageDeltaEvent('\n' + audioRow('tone3'))),
      )
      await expect(
        dialog.getByRole('button', { name: 'Play tone3.wav' }),
      ).toBeVisible()
      await expect(copy).toBeFocused()
    })
  },
)
