import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import { DEFINITION } from '@e2e/fixtures/data/legacySubgraphLinks'
import type { savedWorkflow } from '@e2e/fixtures/data/legacySubgraphLinks'

interface ImportWorkflowOptions {
  page: Page
  name: string
  saved: ReturnType<typeof savedWorkflow>
}

export async function importWorkflow({
  page,
  name,
  saved
}: ImportWorkflowOptions) {
  const input = page.locator('#comfy-file-input')
  await input.setInputFiles({
    name: `${name}.json`,
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(saved))
  })
  await expect(input).toHaveValue('')
  await expect(new Topbar(page).getWorkflowTab(name)).toBeVisible()
}

export async function enterAndCheckImageLinks(page: Page) {
  const vueNodes = new VueNodeHelpers(page)
  await expect(vueNodes.getSubgraphEnterButton('5')).toBeVisible()
  await vueNodes.enterSubgraph('5')
  await expect(
    page.getByTestId('node-title').getByText('Save Image', { exact: true })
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
              canvas.renderedPaths.has(link)
          )
          .map(({ origin_id, target_id }) => [
            String(origin_id),
            String(target_id)
          ])
          .sort((left, right) => left[1].localeCompare(right[1]))
      }, DEFINITION.id)
    )
    .toEqual([
      ['-10', '10'],
      ['-10', '12']
    ])
}
