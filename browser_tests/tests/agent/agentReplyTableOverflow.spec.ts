import { expect, mergeTests } from '@playwright/test'

import { webSocketFixture } from '@e2e/fixtures/ws'
import {
  MESSAGE_DONE_EVENT,
  agentMessageDeltaEvent,
  agentTest
} from '@e2e/tests/agent/agentPanelMocks'

// https://linear.app/comfyorg/issue/FRONT-4501
const test = mergeTests(agentTest, webSocketFixture)

test.describe('Agent reply tables', { tag: ['@cloud', '@ui'] }, () => {
  test.use({ connectWebSocketToServer: false })

  test('scrolls wide tables without shifting reply text or the composer', async ({
    agentPanel,
    getAgentSocket,
    postedMessages
  }) => {
    await agentPanel.open()
    await agentPanel.resizeTo(420)
    const socket = await getAgentSocket()
    await agentPanel.sendMessage('Compare these workflow settings')
    await expect.poll(() => postedMessages).toHaveLength(1)

    const table = [
      '| Input | Model | Steps | Sampler | Scheduler | Output |',
      '| --- | --- | --- | --- | --- | --- |',
      '| Portrait | Base | 24 | Euler | Normal | Preview |'
    ].join('\n')
    socket.send(
      JSON.stringify(
        agentMessageDeltaEvent(
          `Workflow settings\n\n${table}\n\nReady to continue.`
        )
      )
    )
    socket.send(JSON.stringify(MESSAGE_DONE_EVENT))

    const conversation = agentPanel.root.getByTestId(
      'agent-conversation-scroll'
    )
    const reply = conversation.getByTestId('markdown-stream').last()
    await expect(reply.getByRole('table')).toBeVisible()
    const prose = reply.getByText('Ready to continue.', { exact: true })
    await expect(prose).toBeVisible()
    await expect
      .poll(() =>
        conversation.evaluate(
          (element) => element.scrollWidth - element.clientWidth
        )
      )
      .toBe(0)

    const tableScroll = reply.getByRole('region', { name: 'Scrollable table' })
    const proseBefore = await prose.boundingBox()
    const composerBefore = await agentPanel.composer.boundingBox()
    await tableScroll.press('ArrowRight')
    await expect(tableScroll).toBeFocused()
    await expect
      .poll(() => tableScroll.evaluate((element) => element.scrollLeft))
      .toBeGreaterThan(0)
    expect(await prose.boundingBox()).toEqual(proseBefore)
    expect(await agentPanel.composer.boundingBox()).toEqual(composerBefore)

    await agentPanel.resizeTo(700)
    await expect
      .poll(() =>
        tableScroll.evaluate(
          (element) => element.scrollWidth - element.clientWidth
        )
      )
      .toBe(0)
    await expect(reply.getByRole('cell', { name: 'Preview' })).toBeInViewport()
  })
})
