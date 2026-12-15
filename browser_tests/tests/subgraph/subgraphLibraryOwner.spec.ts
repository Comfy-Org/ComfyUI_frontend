import { randomUUID } from 'node:crypto'
import basic from '@e2e/assets/subgraphs/basic-subgraph.json' with { type: 'json' }
import {
  comfyExpect as expect,
  comfyPageFixture as test
} from '@e2e/fixtures/ComfyPage'

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/25503#discussion_r4922237707
for (const reorder of [false, true]) {
  test(
    `copies the displayed library version with ${reorder ? 'reordered' : 'original'} tabs`,
    { tag: ['@canvas', '@subgraph', '@vue-nodes'] },
    async ({ comfyPage }) => {
      const {
        workflow,
        vueNodes,
        menu: { topbar }
      } = comfyPage
      for (const version of ['Alpha', 'Bravo']) {
        const definitions = structuredClone(basic.definitions)
        const [definition] = definitions.subgraphs
        definition.name = 'Library ' + version
        const [sampler] = definition.nodes
        Object.assign(sampler, { title: 'Sampler ' + version })
        if (!sampler.widgets_values) throw new Error('Missing sampler widgets')
        sampler.widgets_values[2] = version === 'Bravo' ? 37 : 12
        await workflow.loadWorkflow('subgraphs/basic-subgraph', {
          fileName: version,
          workflow: { id: randomUUID(), definitions }
        })
        await expect(vueNodes.getNodeByTitle(definition.name)).toBeVisible()
      }
      await workflow.newBlankWorkflow()
      const target = await topbar.getActiveTabName()
      if (reorder) {
        await topbar
          .getWorkflowTab('Bravo')
          .dragTo(topbar.getWorkflowTab('Alpha'))
        await expect
          .poll(async () =>
            (await topbar.getTabNames()).filter((name) =>
              ['Alpha', 'Bravo'].includes(name)
            )
          )
          .toEqual(['Bravo', 'Alpha'])
      }
      await workflow.switchToTab(target)
      await comfyPage.page.evaluate(() => {
        const root = document.getElementById('vue-app')
        root?.__vue_app__?.config.globalProperties.$pinia._s
          .get('nodeDef')
          ?.unregisterNodeDefFilter('core.subgraph')
      })
      const tab = comfyPage.menu.nodeLibraryTabV2
      await tab.open()
      await tab.allTab.click()
      await tab.searchInput.fill('Library Bravo')
      await tab.getNode('Library Bravo').click()
      await comfyPage.page.mouse.click(700, 350)
      await expect.poll(() => workflow.getGraphNodeIds()).toHaveLength(1)
      const [id] = await workflow.getGraphNodeIds()
      await expect(vueNodes.getNodeLocator(id)).toContainText('Library Bravo')
      await vueNodes.enterSubgraph(id)
      const sampler = vueNodes.getNodeByTitle('Sampler Bravo')
      await expect(sampler).toBeVisible()
      const steps = vueNodes.getWidgetRowByLabel(sampler, 'steps')
      await expect(vueNodes.getInputNumberControls(steps).input).toHaveValue(
        '37'
      )
    }
  )
}
