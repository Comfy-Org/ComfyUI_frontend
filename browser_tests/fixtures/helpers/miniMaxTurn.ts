import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

import type { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import { mockAgentTurnApi } from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { workflowId } from '@e2e/fixtures/data/agent/miniMaxMissing'
export function widget(page: Page, name: string) {
  return page.getByRole(
    name === 'a' || name === 'b' ? 'spinbutton' : 'textbox',
    { name, exact: true },
  )
}
export async function turn(
  page: Page,
  socket: AgentFollowerHostSocket,
  reopened: boolean,
  beforeLoad = 0,
) {
  const message_id = reopened
    ? 'a7476100-0000-4000-8000-000000000004'
    : 'a7476100-0000-4000-8000-000000000002'
  const thread_id = reopened
    ? 'a7476100-0000-4000-8000-000000000005'
    : 'a7476100-0000-4000-8000-000000000003'
  await mockAgentTurnApi(page, {
    message_id,
    thread_id,
    workflow_id: workflowId,
  })
  const panel = new AgentPanel(page)
  await panel.open()
  if (reopened) await panel.newChatButton.click()

  const prompt = reopened
    ? 'Check the reopened workflow'
    : 'Check this workflow'
  const accepted = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      response.url().endsWith('/messages'),
  )
  await panel.sendMessage(prompt)
  expect(await (await accepted).json()).toMatchObject({ thread_id, message_id })
  await expect(panel.userMessageBubbles.last()).toHaveText(prompt)
  await expect.poll(() => socket.subscribeCount()).toBeGreaterThan(beforeLoad)
  await expect(panel.stopButton).toBeVisible()
  const delta = reopened
    ? 'Reopened workflow checked'
    : 'Initial workflow checked'
  socket.send({
    type: 'agent_message_delta',
    data: { thread_id, message_id, delta },
  })
  await expect(panel.root.getByText(delta, { exact: true })).toBeVisible()
  socket.send({ type: 'agent_message_done', data: { message_id, thread_id } })
  await panel.expectTurnSettled()
}
