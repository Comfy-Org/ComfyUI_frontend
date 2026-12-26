import type { WorkflowJSON } from '@comfyorg/comfy-multi-player'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { zComfyWorkflow } from '@comfyorg/graph-model/workflowSchema'
import { loadIntoBootWorkflow } from '@e2e/fixtures/agentPanelFixture'
import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

function highest(values: readonly unknown[]): number {
  return values.reduce<number>(
    (max, value) => (typeof value === 'number' && value > max ? value : max),
    0,
  )
}

/**
 * The backend mints a host doc from the workflow the frontend posts, so at
 * first subscribe the live graph and the doc hold the same nodes. Loading the
 * doc's seed into the tab a test is about to target keeps that parity.
 *
 * Seeds carry only the fields the doc projects; the per-node bookkeeping a
 * saved workflow always has is filled in so the strict schema accepts them.
 */
function seedAsComfyWorkflow(seed: WorkflowJSON): ComfyWorkflowJSON {
  const workflow = {
    last_node_id: highest(seed.nodes.map((node) => node.id)),
    last_link_id: highest(
      seed.links.map((link) => (Array.isArray(link) ? link[0] : undefined)),
    ),
    version: 0.4,
    ...seed,
    nodes: seed.nodes.map((node, order) => ({
      flags: {},
      order,
      mode: 0,
      properties: {},
      ...node,
    })),
  }
  // Like app.loadGraphData, a workflow the strict schema refuses (a custom
  // node's nameless slots) still loads as saved.
  const parsed = zComfyWorkflow.safeParse(workflow)
  return parsed.success
    ? parsed.data
    : (workflow as unknown as ComfyWorkflowJSON)
}

function liveNodeIds(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    window.app!.graph.nodes.map((node) => String(node.id)).sort(),
  )
}

export async function loadSeedIntoActiveTab(
  page: Page,
  seed: WorkflowJSON,
): Promise<void> {
  await loadIntoBootWorkflow(page, seedAsComfyWorkflow(seed))
  await expect
    .poll(() => liveNodeIds(page))
    .toEqual(seed.nodes.map((node) => String(node.id)).sort())
}
