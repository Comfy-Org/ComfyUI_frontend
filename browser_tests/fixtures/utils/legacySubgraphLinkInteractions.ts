import type { PromptResponse } from '@comfyorg/api-client/types'
import {
  bootAgentApp,
  mockAgentTurnApi,
  mockWorkflowPersistence,
} from '@e2e/fixtures/agentPanelFixture'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import {
  DEFINITION,
  NODE_DEFS,
  WORKFLOW_ID,
} from '@e2e/fixtures/data/legacySubgraphLinks'
import type { savedWorkflow } from '@e2e/fixtures/data/legacySubgraphLinks'

type ImportWorkflowOptions = {
  page: Page
  name: string
  saved: ReturnType<typeof savedWorkflow>
}

export async function importWorkflow({
  page,
  name,
  saved,
}: ImportWorkflowOptions) {
  const input = page.locator('#comfy-file-input')
  await input.setInputFiles({
    name: `${name}.json`,
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(saved)),
  })
  await expect(input).toHaveValue('')
  await expect(new Topbar(page).getWorkflowTab(name)).toBeVisible()
}

export async function enterAndCheckImageLinks(page: Page) {
  const vueNodes = new VueNodeHelpers(page)
  await expect(vueNodes.getSubgraphEnterButton('5')).toBeVisible()
  await vueNodes.enterSubgraph('5')
  await expect(
    page.getByTestId('node-title').getByText('Save Image', { exact: true }),
  ).toHaveCount(2)
  const expectPainted = expect.configure({ soft: true })
  await expectPainted
    .poll(() =>
      page.evaluate((definitionId) => {
        const canvas = window.app?.canvas
        const graph = canvas?.graph
        if (!canvas || graph?.id !== definitionId) return []
        return [...graph.links.values()]
          .filter(
            (link) =>
              link.origin_slot === 0 &&
              link.target_slot === 0 &&
              canvas.renderedPaths.has(link),
          )
          .map(({ origin_id, target_id }) => [
            String(origin_id),
            String(target_id),
          ])
          .sort((left, right) => left[1].localeCompare(right[1]))
      }, DEFINITION.id),
    )
    .toEqual([
      ['-10', '10'],
      ['-10', '12'],
    ])
}

export async function openSavedSubgraph({
  page,
  name,
  saved,
  attachAgent,
}: ImportWorkflowOptions & { attachAgent: boolean }) {
  const submitted: unknown[] = []
  await page.setViewportSize({ width: 1920, height: 1280 })
  await bootAgentApp(page, attachAgent, {
    objectInfo: NODE_DEFS,
    beforeNavigate: async (page) => {
      await mockAgentTurnApi(page, {
        message_id: '52620000-0000-4000-8000-000000000002',
        thread_id: '52620000-0000-4000-8000-000000000003',
        workflow_id: WORKFLOW_ID,
      })
      await mockWorkflowPersistence(page, WORKFLOW_ID)
      await page.route('**/api/prompt', async (route) => {
        if (route.request().method() !== 'POST') return route.fallback()
        submitted.push(route.request().postDataJSON())
        const accepted: PromptResponse = {
          prompt_id: '52620000-0000-4000-8000-000000000004',
          number: submitted.length,
          node_errors: {},
        }
        await route.fulfill(jsonRoute(accepted))
      })
    },
  })

  await importWorkflow({ page, name, saved })
  return submitted
}

export async function closeSavedSubgraph({
  page,
  name,
}: Pick<ImportWorkflowOptions, 'page' | 'name'>) {
  const topbar = new Topbar(page)
  await topbar.closeWorkflowTab(name)
  await page.getByRole('button', { name: 'Close anyway' }).click()
  await expect(topbar.getWorkflowTab(name)).toHaveCount(0)
}

export function expectedImageSubmission() {
  return expect.objectContaining({
    prompt: expect.objectContaining({
      '5:10': expect.objectContaining({
        class_type: 'SaveImage',
        inputs: expect.objectContaining({ images: ['11', 0] }),
      }),
      '5:12': expect.objectContaining({
        class_type: 'SaveImage',
        inputs: expect.objectContaining({ images: ['11', 0] }),
      }),
      '11': expect.objectContaining({ class_type: 'LoadImage' }),
    }),
  })
}
