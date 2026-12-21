import type { UserDataFullInfo } from '@comfyorg/api-client/types'
import blueprint from '@e2e/assets/subgraphs/agent-subgraph-with-two-promoted-widgets.json' with { type: 'json' }
import {
  comfyPageFixture,
  comfyExpect as expect,
} from '@e2e/fixtures/ComfyPage'

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/25478#pullrequestreview-6395552848
const name = 'Seed controls'
const path = name + '.json'
const test = comfyPageFixture.extend({
  page: async ({ page }, use) => {
    const data = structuredClone(blueprint)
    Object.assign(data.nodes[0].properties, { hiddenInputs: ['seed'] })
    const body = JSON.stringify(data)
    await page.route(
      (url) =>
        url.pathname === '/api/userdata' &&
        url.searchParams.get('dir') === 'subgraphs',
      (route) =>
        route.fulfill({
          json: [
            { path, size: body.length, modified: Date.now() },
          ] satisfies UserDataFullInfo[],
        }),
    )
    await page.route(
      (url) =>
        url.pathname ===
        '/api/userdata/' + encodeURIComponent('subgraphs/' + path),
      (route) => route.fulfill({ body }),
    )
    await use(page)
  },
})

test(
  'a new blueprint instance shows seed even when the source hides it',
  { tag: ['@subgraph', '@vue-nodes'] },
  async ({ comfyPage }) => {
    const tab = comfyPage.menu.nodeLibraryTabV2
    const insertAndCheckSeed = async () => {
      await tab.open()
      await tab.getFolder('My Blueprints').click()
      await tab.getFolder('User').click()
      const item = tab.getNode(name)
      await item.click()
      await tab.close()
      const row = comfyPage.vueNodes.getWidgetRowByLabel(name, 'seed')
      await expect(
        row.getByRole('spinbutton', { name: 'seed', exact: true }),
      ).toBeVisible()
    }
    await insertAndCheckSeed()
    await comfyPage.workflow.reloadAndWaitForApp()
    await comfyPage.workflow.newBlankWorkflow()
    await insertAndCheckSeed()
  },
)
