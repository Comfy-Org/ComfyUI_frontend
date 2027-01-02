import { agentTest as test } from '@e2e/fixtures/agentPanelFixture'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import {
  liveMicrophoneTracks,
  openVoicePanel,
} from '@e2e/tests/agent/agentComposerVoiceInputMocks'
import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import type { AgentTranscription } from '@/workbench/extensions/agent/schemas/agentApiSchema'

const voice = enMessages.agent.voice
const TRANSCRIPTIONS = '**/api/agent/transcriptions'

test.describe('Agent composer voice input', { tag: '@cloud' }, () => {
  test('turns speech into an editable draft and sends nothing by itself', async ({
    page,
  }) => {
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const uploads: { contentType?: string; bytes: number }[] = []
    await page.route(TRANSCRIPTIONS, async (route) => {
      uploads.push({
        contentType: route.request().headers()['content-type'],
        bytes: route.request().postDataBuffer()?.byteLength ?? 0,
      })
      await held
      await route.fulfill(
        jsonRoute({ text: 'make the sky warmer' } satisfies AgentTranscription),
      )
    })
    let sentMessages = 0
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().endsWith('/messages'))
        sentMessages++
    })

    const agentPanel = await openVoicePanel(page)
    await agentPanel.composer.fill('Please')
    await agentPanel.root.getByRole('button', { name: voice.start }).click()

    await expect(agentPanel.root.getByRole('timer')).toHaveText('0:01')
    await expect(agentPanel.sendButton).toBeHidden()
    await agentPanel.root.getByRole('button', { name: voice.finish }).click()
    await expect(
      agentPanel.root.getByTestId('composer-voice-row'),
    ).toContainText(voice.transcribing)
    expect(await liveMicrophoneTracks(page)).toBe(0)

    release()
    await expect(agentPanel.composer).toHaveText('Please make the sky warmer')
    await expect(agentPanel.composer).toBeFocused()
    await expect(agentPanel.sendButton).toBeVisible()
    expect(uploads).toHaveLength(1)
    expect(uploads[0].contentType).toBe('audio/webm')
    expect(uploads[0].bytes).toBeGreaterThan(0)
    expect(sentMessages).toBe(0)
  })

  test('Escape cancels the recording and uploads nothing', async ({ page }) => {
    let uploads = 0
    await page.route(TRANSCRIPTIONS, async (route) => {
      uploads++
      await route.fulfill(
        jsonRoute({ text: 'unwanted' } satisfies AgentTranscription),
      )
    })
    const agentPanel = await openVoicePanel(page)
    await agentPanel.root.getByRole('button', { name: voice.start }).click()
    await expect(
      agentPanel.root.getByRole('button', { name: voice.finish }),
    ).toBeFocused()
    await page.keyboard.press('Escape')

    await expect(
      agentPanel.root.getByRole('button', { name: voice.start }),
    ).toBeVisible()
    await expect(agentPanel.composer).toBeFocused()
    expect(await liveMicrophoneTracks(page)).toBe(0)
    await expect(agentPanel.composer).toHaveText('')
    expect(uploads).toBe(0)
  })

  test('explains a blocked microphone', async ({ page }) => {
    const agentPanel = await openVoicePanel(page, { denied: true })
    await agentPanel.root.getByRole('button', { name: voice.start }).click()
    await expect(
      agentPanel.root.getByTestId('composer-voice-error'),
    ).toContainText(voice.errors.permissionDenied)
    await expect(
      agentPanel.root.getByRole('button', { name: voice.start }),
    ).toBeVisible()
  })

  test('shows no microphone while the flag is off', async ({ page }) => {
    const agentPanel = await openVoicePanel(page, { enabled: false })
    await expect(agentPanel.composer).toBeVisible()
    await expect(
      agentPanel.root.getByRole('button', { name: voice.start }),
    ).toHaveCount(0)
  })
})
