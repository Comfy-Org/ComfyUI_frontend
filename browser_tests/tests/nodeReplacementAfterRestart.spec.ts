import { comfyExpect as expect } from '@e2e/fixtures/ComfyPage'
import { mockCompatibilityReplacements } from '@e2e/fixtures/data/nodeReplacements'
import {
  addSliders,
  setupNodeReplacement
} from '@e2e/fixtures/helpers/NodeReplacementHelper'
import { routeObjectInfoFromSetupApi } from '@e2e/fixtures/utils/objectInfo'
import { restartableServerTest as test } from '@e2e/fixtures/restartableComfyServer'
import type { NodeReplacementResponse } from '@/platform/workflowErrors/nodeReplacement/types'

test.describe(
  'Compatible replacements after a ComfyUI restart',
  { tag: ['@node', '@vue-nodes'] },
  () => {
    test('Offers the compatible replacement once ComfyUI restarts with the compatibility pack, without a page reload', async ({
      comfyPage,
      server
    }) => {
      const installed: Parameters<typeof addSliders>[1] = ['E2E_Slider']
      const replacements: NodeReplacementResponse = {}
      await routeObjectInfoFromSetupApi(comfyPage.page, (objectInfo) =>
        addSliders(objectInfo, installed)
      )
      await setupNodeReplacement(comfyPage, replacements)
      await comfyPage.workflow.reloadAndWaitForApp()
      await comfyPage.workflow.loadWorkflow('nodes/compatible_sliders')
      const { header } =
        await comfyPage.vueNodes.getFixtureByTitle(/^E2E_Slider$/)

      await test.step('Without the compatibility pack, the node menu has no compatible replacement', async () => {
        await comfyPage.contextMenu.openFor(header)
        await expect(comfyPage.contextMenu.menuItem('Color')).toBeVisible()
        await expect(
          comfyPage.contextMenu.menuItem('Use Compatible Replacement')
        ).toBeHidden()
        await comfyPage.page.keyboard.press('Escape')
        await comfyPage.contextMenu.waitForHidden()
      })

      await test.step('Install the compatibility pack and restart ComfyUI: it serves the stand-in and its entry together', async () => {
        installed.push('E2E_Slider (Compat)')
        Object.assign(replacements, mockCompatibilityReplacements)
        await server.restart('missing')
        await expect
          .poll(() =>
            comfyPage.page.evaluate(
              () =>
                'E2E_Slider (Compat)' in window.LiteGraph!.registered_node_types
            )
          )
          .toBe(true)
      })

      await test.step('The node menu now offers the compatible replacement', async () => {
        await comfyPage.contextMenu.openFor(header)
        await expect(comfyPage.contextMenu.menuItem('Repair')).toBeVisible()
        await expect(
          comfyPage.contextMenu.menuItem('Use Compatible Replacement')
        ).toBeVisible()
      })
    })
  }
)
