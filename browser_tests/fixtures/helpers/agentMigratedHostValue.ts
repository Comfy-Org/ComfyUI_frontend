import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'
import { z } from 'zod'

import type { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import type { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'

interface Counts {
  stored: number | null
  declared: number | null
}

function documentHost(host: HostDoc) {
  const projected = host.projection()
  const definitions = z
    .array(z.object({ id: z.string(), inputs: z.array(z.unknown()) }))
    .parse(projected.definitions?.subgraphs ?? [])
  const node = projected.nodes.find(({ type }) =>
    definitions.some(({ id }) => id === type)
  )
  const definition = definitions.find(({ id }) => id === node?.type)
  return { node, definition }
}

export function documentCounts(host: HostDoc): Counts {
  const { node, definition } = documentHost(host)
  return {
    stored: Array.isArray(node?.widgets_values)
      ? node.widgets_values.length
      : null,
    declared: definition?.inputs.length ?? null
  }
}

export function documentText(host: HostDoc): unknown {
  const { node } = documentHost(host)
  return Array.isArray(node?.widgets_values)
    ? node.widgets_values[0]
    : undefined
}

export function livePromotedNames(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const host = window.app!.graph.nodes.find((node) => node.isSubgraphNode())
    return (host?.inputs ?? [])
      .filter((input) => input.widgetId || input.widget)
      .map((input) => input.name)
  })
}

const savedWorkflow = z.object({
  nodes: z.array(
    z.object({ type: z.string(), widgets_values: z.unknown().optional() })
  ),
  definitions: z
    .object({ subgraphs: z.array(z.object({ id: z.string() })).optional() })
    .optional()
})

export function savedHostValues(
  content: string | undefined
): unknown[] | undefined {
  if (content === undefined) return undefined
  const saved = savedWorkflow.parse(JSON.parse(content))
  const ids = new Set((saved.definitions?.subgraphs ?? []).map(({ id }) => id))
  const values = saved.nodes.find(({ type }) => ids.has(type))?.widgets_values
  return Array.isArray(values) ? values : undefined
}

export async function promptAndAttach(
  page: Page,
  hostSocket: AgentFollowerHostSocket,
  prompt: string,
  messageId: string,
  threadId: string
) {
  const before = hostSocket.subscribeCount()
  const panel = new AgentPanel(page)
  await panel.open()
  await panel.sendMessage(prompt)
  await expect(panel.userMessageBubbles.last()).toHaveText(prompt)
  await expect(panel.sendingSpinner).toHaveCount(0)
  await expect.poll(() => hostSocket.subscribeCount()).toBeGreaterThan(before)
  hostSocket.send({
    type: 'agent_message_done',
    data: { message_id: messageId, thread_id: threadId }
  })
  await panel.expectTurnSettled()
}
