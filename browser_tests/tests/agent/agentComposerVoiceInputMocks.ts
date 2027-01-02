import { bootAgentApp, mockAgentTurnApi } from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import type { Page } from '@playwright/test'

/** Replaces the microphone with a tone, so the browser's real recorder runs. */
async function installToneMicrophone(
  page: Page,
  denied: boolean,
): Promise<void> {
  await page.addInitScript((isDenied) => {
    const tracks: MediaStreamTrack[] = []
    Object.assign(window, {
      liveMicrophoneTracks: () =>
        tracks.filter(({ readyState }) => readyState === 'live').length,
    })
    navigator.mediaDevices.getUserMedia = async () => {
      if (isDenied) throw new DOMException('denied', 'NotAllowedError')
      const audio = new AudioContext()
      const tone = audio.createOscillator()
      const output = audio.createMediaStreamDestination()
      tone.connect(output)
      tone.start()
      tracks.push(...output.stream.getTracks())
      return output.stream
    }
  }, denied)
}

export function liveMicrophoneTracks(page: Page): Promise<number> {
  return page.evaluate(() => {
    const probe: unknown = Reflect.get(window, 'liveMicrophoneTracks')
    return typeof probe === 'function' ? Number(probe()) : -1
  })
}

export async function openVoicePanel(
  page: Page,
  { enabled = true, denied = false } = {},
): Promise<AgentPanel> {
  await bootAgentApp(page, true, {
    features: { 'agent-voice-input': enabled },
    beforeNavigate: async (page) => {
      await mockAgentTurnApi(page, {
        message_id: 'turn',
        thread_id: 'thread',
      })
      await installToneMicrophone(page, denied)
    },
  })
  const agentPanel = new AgentPanel(page)
  await agentPanel.open()
  return agentPanel
}
