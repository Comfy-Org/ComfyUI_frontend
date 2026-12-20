import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

import { parseServerDocFrame } from '@/workbench/extensions/agent/crdt/docFrameClient'
import { parseAgentWsEvent } from '@/workbench/extensions/agent/schemas/agentApiSchema'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { AGENT_SOCKET_URL } from '@e2e/fixtures/agentSocket'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'

function collectAgentFrames(page: Page): {
  docUpdates: () => number
  doneMessageIds: string[]
} {
  let docUpdates = 0
  const doneMessageIds: string[] = []
  page.on('websocket', (socket) => {
    if (!AGENT_SOCKET_URL.test(socket.url())) return
    socket.on('framereceived', ({ payload }) => {
      const frame: unknown = JSON.parse(String(payload))
      const parsed = parseAgentWsEvent(frame)
      if (parsed.success && parsed.data.type === 'agent_message_done')
        doneMessageIds.push(parsed.data.data.message_id)
      else if (parseServerDocFrame(frame)?.type === 'doc_update')
        docUpdates += 1
    })
  })
  return { docUpdates: () => docUpdates, doneMessageIds }
}

function runNonce(label: string): string {
  const nonce = `${label}-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 10)}`
  console.log(`[${label}] nonce=${nonce}`)
  return nonce
}

async function submitTurn(agentPanel: AgentPanel, text: string) {
  await agentPanel.composer.fill(text)
  await agentPanel.composer.press('Enter')
}

test.describe('Agent harness smoke', { tag: '@agent-harness' }, () => {
  test('one unmocked turn streams a reply the backend completes', async ({
    comfyPage,
  }) => {
    test.setTimeout(180_000)
    const { doneMessageIds } = collectAgentFrames(comfyPage.page)
    const nonce = runNonce('agent-harness-smoke')

    const agentPanel = new AgentPanel(comfyPage.page)
    const panel = await agentPanel.open()
    await submitTurn(
      agentPanel,
      `Reply with one short sentence acknowledging this session. Nonce: ${nonce}`,
    )

    const assistantText = panel.getByTestId('markdown-stream').last()
    await expect(
      assistantText,
      'assistant text marks the turn as started; Stop is too transient to observe on a fast turn',
    ).toBeVisible({ timeout: 30_000 })
    await expect
      .poll(() => doneMessageIds, { timeout: 150_000 })
      .toHaveLength(1)
    await expect(agentPanel.stopButton).toBeHidden()
    await expect(assistantText).not.toHaveText('')
  })

  test('lands an agent-added node on the canvas over the agent socket', async ({
    comfyPage,
  }) => {
    test.setTimeout(180_000)
    const { docUpdates, doneMessageIds } = collectAgentFrames(comfyPage.page)
    const nonce = runNonce('agent-harness-canvas')
    const nodeClass = 'EmptyLatentImage'

    const agentPanel = new AgentPanel(comfyPage.page)
    await agentPanel.open()
    const countNodes = async () =>
      (await comfyPage.nodeOps.getNodeRefsByType(nodeClass)).length
    const before = await countNodes()

    await submitTurn(
      agentPanel,
      `Add one ${nodeClass} node to the canvas. Nonce: ${nonce}`,
    )

    await expect
      .poll(() => doneMessageIds, { timeout: 150_000 })
      .toHaveLength(1)
    await expect.poll(docUpdates).toBeGreaterThan(0)
    await expect.poll(countNodes).toBeGreaterThan(before)
    await expect(agentPanel.stopButton).toBeHidden()
  })
})
