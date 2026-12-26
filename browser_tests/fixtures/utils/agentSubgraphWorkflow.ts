import type { WorkflowJSON } from '@comfyorg/comfy-multi-player'
import type { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import type { Page } from '@playwright/test'

function isWorkflowJson(value: unknown): value is WorkflowJSON {
  return (
    typeof value === 'object' &&
    value !== null &&
    'nodes' in value &&
    Array.isArray(value.nodes) &&
    'links' in value &&
    Array.isArray(value.links)
  )
}

export async function savedCanvas(page: Page): Promise<WorkflowJSON> {
  const saved: unknown = await page.evaluate(() =>
    window.app!.graph.serialize(),
  )
  if (!isWorkflowJson(saved)) throw new Error('Canvas did not serialize')
  return saved
}

export function definitionNameOf(
  op: Parameters<HostDoc['apply']>[0][number],
): string {
  const definition: unknown =
    op.op === 'define_subgraph' ? op.subgraph_definition : undefined
  const name =
    typeof definition === 'object' &&
    definition !== null &&
    'name' in definition
      ? definition.name
      : undefined
  if (typeof name !== 'string')
    throw new Error('Expected a named define_subgraph')
  return name
}
