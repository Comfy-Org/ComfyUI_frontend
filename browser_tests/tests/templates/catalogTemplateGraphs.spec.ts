import type { Page } from '@playwright/test'
import { expect, mergeTests } from '@playwright/test'

import { comfyPageFixture } from '@e2e/fixtures/ComfyPage'
import { makeTemplate } from '@e2e/fixtures/data/templateFixtures'
import { withTemplates } from '@e2e/fixtures/helpers/TemplateHelper'
import { templateApiFixture } from '@e2e/fixtures/templateApiFixture'

const test = mergeTests(comfyPageFixture, templateApiFixture)

const TEMPLATE = 'catalog-graph'
const CATALOG_GRAPH = '/api/v1/catalog/media/graph-uid/1'
const WORKFLOW = 'browser_tests/assets/nodes/single_ksampler.json'

test.describe('Template graphs from the catalog', { tag: '@workflow' }, () => {
  const requests: string[] = []

  test.beforeEach(async ({ page, templateApi }) => {
    requests.length = 0
    templateApi.configure(
      withTemplates([
        makeTemplate({
          name: TEMPLATE,
          title: 'Catalog Graph',
          workflowUrl: CATALOG_GRAPH
        })
      ])
    )
    await templateApi.mock()
    await templateApi.mockWorkflow(TEMPLATE, WORKFLOW)
    page.on('request', (request) => {
      const { pathname } = new URL(request.url())
      if (pathname === CATALOG_GRAPH || pathname.endsWith(`/${TEMPLATE}.json`))
        requests.push(pathname)
    })
  })

  async function serveCatalogGraph(page: Page, status: number) {
    await page.route(`**${CATALOG_GRAPH}`, (route) =>
      status === 200
        ? route.fulfill({
            status,
            path: WORKFLOW,
            headers: { 'Content-Type': 'application/json' }
          })
        : route.fulfill({ status, body: '' })
    )
  }

  test('opens the graph from catalog media', async ({ comfyPage }) => {
    await serveCatalogGraph(comfyPage.page, 200)
    await comfyPage.command.executeCommand('Comfy.BrowseTemplates')
    await comfyPage.templates.selectTemplate(TEMPLATE)

    await expect(comfyPage.templates.content).toBeHidden()
    await comfyPage.nodeOps.waitForGraphNodes(1)
    expect(requests).toEqual([CATALOG_GRAPH])
  })

  test('tries the static graph once when catalog media answers 503', async ({
    comfyPage
  }) => {
    await serveCatalogGraph(comfyPage.page, 503)
    await comfyPage.command.executeCommand('Comfy.BrowseTemplates')
    await comfyPage.templates.selectTemplate(TEMPLATE)

    await expect(comfyPage.templates.content).toBeHidden()
    await comfyPage.nodeOps.waitForGraphNodes(1)
    expect(requests).toEqual([CATALOG_GRAPH, `/templates/${TEMPLATE}.json`])
  })

  test('does not try the static graph when catalog media answers 404', async ({
    comfyPage
  }) => {
    await serveCatalogGraph(comfyPage.page, 404)
    await comfyPage.command.executeCommand('Comfy.BrowseTemplates')
    await comfyPage.templates.selectTemplate(TEMPLATE)

    await expect(
      comfyPage.toast.withText("Couldn't open the template")
    ).toBeVisible()
    expect(requests).toEqual([CATALOG_GRAPH])
  })
})
