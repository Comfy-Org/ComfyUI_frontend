import { webSocketFixture } from '@e2e/fixtures/ws'
import { agentTest, pushAgentEvent } from '@e2e/tests/agent/agentPanelMocks'
import { expect, mergeTests } from '@playwright/test'

const test = mergeTests(agentTest, webSocketFixture)

test.describe('Running tool call time', { tag: ['@cloud', '@ui'] }, () => {
  test.use({ connectWebSocketToServer: false })

  test('shows how long a command has run until it finishes', async ({
    acceptedTurns,
    agentPanel,
    getAgentSocket,
    page,
  }) => {
    await agentPanel.open()
    await agentPanel.sendMessage('Render the video')
    await expect.poll(() => acceptedTurns.length).toBe(1)
    const ws = await getAgentSocket()
    const call = {
      tool_call_id: 'long-command',
      tool_name: 'bash',
      message_id: acceptedTurns[0].message_id,
      thread_id: acceptedTurns[0].thread_id,
    }

    await page.clock.install()
    pushAgentEvent(ws, {
      type: 'agent_tool_call',
      data: { ...call, status: 'running' },
    })
    await expect(agentPanel.activityRows).toHaveText(['Bash'])

    await page.clock.fastForward('10:30')
    await expect(agentPanel.activityRows).toHaveText([/^Bash\s*10m 3\ds$/])

    pushAgentEvent(ws, {
      type: 'agent_tool_call',
      data: { ...call, status: 'success' },
    })
    await expect(agentPanel.activityRows).toHaveText(['Bash'])
  })

  test('names each command while it runs and after it finishes', async ({
    acceptedTurns,
    agentPanel,
    getAgentSocket,
  }) => {
    await agentPanel.open()
    await agentPanel.sendMessage('Train a style on my photos')
    await expect.poll(() => acceptedTurns.length).toBe(1)
    const ws = await getAgentSocket()
    const turn = {
      tool_name: 'bash',
      message_id: acceptedTurns[0].message_id,
      thread_id: acceptedTurns[0].thread_id,
    }
    const install = { ...turn, tool_call_id: 'install', command: 'pip install' }
    const train = { ...turn, tool_call_id: 'train', command: 'python train.py' }

    pushAgentEvent(ws, {
      type: 'agent_tool_call',
      data: { ...install, status: 'running' },
    })
    await expect(agentPanel.activityRows).toHaveText(['Running pip install'])

    pushAgentEvent(ws, {
      type: 'agent_tool_call',
      data: { ...install, status: 'success' },
    })
    pushAgentEvent(ws, {
      type: 'agent_tool_call',
      data: { ...train, status: 'running' },
    })
    await expect(agentPanel.activityRows).toHaveText([
      'Ran pip install',
      'Running python train.py',
    ])

    pushAgentEvent(ws, {
      type: 'agent_tool_call',
      data: { ...train, status: 'error' },
    })
    await expect(agentPanel.activityRows).toHaveText([
      'Ran pip install',
      'python train.py failed',
    ])
  })
})
