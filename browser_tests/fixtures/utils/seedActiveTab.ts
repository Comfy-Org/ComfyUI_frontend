import type { WorkflowJSON } from '@comfyorg/comfy-multi-player'
import { loadIntoBootWorkflow } from '@e2e/fixtures/agentPanelFixture'
import { seedAsComfyWorkflow } from '@e2e/fixtures/utils/seedWorkflow'
import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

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
