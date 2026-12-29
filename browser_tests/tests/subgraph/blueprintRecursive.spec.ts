import type { UserDataFullInfo } from '@comfyorg/api-client/types'
import blueprint from '@e2e/assets/subgraphs/recursive-hidden-seed.json' with { type: 'json' }
import {
  comfyPageFixture,
  comfyExpect as expect,
} from '@e2e/fixtures/ComfyPage'

const name = 'Seed controls'
const path = name + '.json'
const test = comfyPageFixture.extend({
  page: async ({ page }, use) => {
    let body = JSON.stringify(blueprint)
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
      (route) => {
        if (route.request().method() === 'POST') {
          body = route.request().postData()!
          return route.fulfill({
            json: {
              path: 'subgraphs/' + path,
              modified: Date.now(),
              size: body.length,
            },
          })
        }
        return route.fulfill({ body })
      },
    )
    await use(page)
  },
})

test.describe(() => {
  // Two app boots and two sidebar insertions can exceed 30s on slow runners.
  // https://github.com/Comfy-Org/ComfyUI_frontend/actions/jobs/160721724096
  test.slow()

  test(
    'a recursive blueprint copy shows seed before and after reload',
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
        const { vueNodes } = comfyPage
        const enter = vueNodes.getSubgraphEnterButton()
        await expect(enter).toBeVisible()
        await enter.press('Enter')
        await expect(vueNodes.getNodeByTitle('Middle')).toBeVisible()
        await enter.press('Enter')
        await expect(vueNodes.getNodeByTitle('Inner seed')).toBeVisible()
        const row = vueNodes.getWidgetRowByLabel('Inner seed', 'seed')
        const seed = row.getByRole('spinbutton', { name: 'seed', exact: true })
        await expect(seed).toBeVisible()
        await expect(seed).toHaveValue('0')
      }
      await insertAndCheckSeed()
      await comfyPage.workflow.reloadAndWaitForApp()
      await comfyPage.workflow.newBlankWorkflow()
      await insertAndCheckSeed()
    },
  )
})

test(
  'saving a recursive blueprint keeps the original hidden and exposes seed on a new copy',
  { tag: ['@subgraph', '@vue-nodes'] },
  async ({ comfyPage }) => {
    // Two app boots and both library traversals can consume 30s before reinsertion.
    // https://github.com/Comfy-Org/ComfyUI_frontend/actions/runs/52375868479/job/162006030735
    test.setTimeout(45_000)

    const { page } = comfyPage
    const tab = comfyPage.menu.nodeLibraryTabV2
    await comfyPage.settings.setSetting(
      'Comfy.Workflow.WarnBlueprintOverwrite',
      false,
    )
    await tab.open()
    await tab.getFolder('My Blueprints').click()
    await tab.getFolder('User').click()
    await tab.getNode(name).getByRole('button', { name: 'Edit' }).click()
    await tab.close()
    await expect(
      page.getByText('Middle', { exact: true }).first(),
    ).toBeVisible()
    await comfyPage.subgraph.descendSubgraphs(1)
    const title = page
      .getByTestId('node-title')
      .filter({ hasText: 'Inner seed' })
    await expect(title).toBeVisible()
    const seed = page.getByRole('spinbutton', { name: 'seed', exact: true })
    await expect(seed).toHaveCount(0)
    await comfyPage.vueNodes.renameNode(
      await comfyPage.subgraph.findSubgraphNodeId(),
      'Saved seed',
    )
    const write = page.waitForResponse(
      (r) =>
        r.url().includes('/api/userdata/') &&
        r.url().includes('subgraphs') &&
        r.request().method() === 'POST',
      { timeout: 10000 },
    )
    await page.keyboard.press('Control+s')
    expect((await write).ok()).toBeTruthy()
    await expect(
      page.getByTestId('node-title').filter({ hasText: 'Saved seed' }),
    ).toBeVisible()
    await expect(seed).toHaveCount(0)
    await comfyPage.workflow.reloadAndWaitForApp()
    await comfyPage.workflow.newBlankWorkflow()
    await tab.open()
    await tab.getFolder('My Blueprints').click()
    await tab.getFolder('User').click()
    await tab.getNode(name).click()
    await tab.close()
    await comfyPage.subgraph.descendSubgraphs(2)
    await expect(
      page.getByTestId('node-title').filter({ hasText: 'Saved seed' }),
    ).toBeVisible()
    await expect(seed).toBeVisible()
  },
)
