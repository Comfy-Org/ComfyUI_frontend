import { webSocketFixture } from '@e2e/fixtures/ws'
import { agentTest, pushAgentEvent } from '@e2e/tests/agent/agentPanelMocks'
import { expect, mergeTests } from '@playwright/test'

const test = mergeTests(agentTest, webSocketFixture)

// Regression for https://github.com/Comfy-Org/ComfyUI_frontend/pull/24875
test.describe('Model download activity', { tag: ['@cloud', '@ui'] }, () => {
  test.use({ connectWebSocketToServer: false })

  test('updates one row from bytes to percentages to completion', async ({
    acceptedTurns,
    agentPanel,
    getAgentSocket,
  }) => {
    await agentPanel.open()
    await agentPanel.sendMessage('Download flux1-dev.safetensors')
    await expect.poll(() => acceptedTurns).toHaveLength(1)

    const ws = await getAgentSocket()
    const file = 'flux1-dev.safetensors'
    const mb = 1024 * 1024
    const call = {
      tool_call_id: 'download-model',
      tool_name: 'bash',
      download: file,
      message_id: acceptedTurns[0].message_id,
      thread_id: acceptedTurns[0].thread_id,
    }
    const progress = (download_bytes: number, download_total_bytes?: number) =>
      pushAgentEvent(ws, {
        type: 'agent_tool_call',
        data: {
          ...call,
          status: 'running',
          download_bytes,
          download_total_bytes,
        },
      })

    progress(mb)
    await expect(
      agentPanel.activityRow(`Downloading ${file} (1 MB)`),
    ).toBeVisible()

    progress(2 * mb, 8 * mb)
    await expect(
      agentPanel.activityRow(`Downloading ${file} (25%)`),
    ).toBeVisible()

    progress(6 * mb, 8 * mb)
    await expect(
      agentPanel.activityRow(`Downloading ${file} (75%)`),
    ).toBeVisible()

    pushAgentEvent(ws, {
      type: 'agent_tool_call',
      data: { ...call, status: 'success' },
    })
    await expect(agentPanel.activityRow(`Downloaded ${file}`)).toBeVisible()
    await expect(agentPanel.activityRows).toHaveCount(1)
  })
})
