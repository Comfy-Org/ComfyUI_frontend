import { mergeTests } from '@playwright/test'

import {
  comfyExpect as expect,
  comfyPageFixture,
} from '@e2e/fixtures/ComfyPage'
import { test as simulacraTest } from '@e2e/fixtures/ecosystemSimulacraFixture'

const test = mergeTests(comfyPageFixture, simulacraTest)

test.use({
  initialSettings: {
    'Comfy.Graph.CanvasMenu': true,
    'Comfy.Keybinding.NewBindings': [
      {
        commandId: 'Workspace.NextOpenedWorkflow',
        combo: { key: 'j', ctrl: true, alt: true, shift: false },
      },
    ],
  },
})

test(
  'a Repair item opened before a keyboard workflow switch cannot change either workflow',
  { tag: ['@canvas', '@vue-nodes'] },
  async ({ comfyPage }) => {
    const { canvasOps, contextMenu, menu, page, workflow } = comfyPage
    const topbar = menu.topbar
    const snapshot = async () => ({
      nodes: await page.evaluate(() =>
        window.app!.rootGraph.nodes.map(({ id, title }) => [id, title]),
      ),
      undo: await workflow.getUndoQueueSize(),
    })

    await workflow.loadWorkflow('links/kjnodes_set_get', {
      fileName: 'Repair-A',
    })
    await workflow.loadWorkflow('links/kjnodes_set_get', {
      fileName: 'Repair-B',
    })
    await expect(topbar.getActiveTab()).toContainText('Repair-B')
    const beforeB = await snapshot()
    const tabA = topbar.getWorkflowTab('Repair-A')
    await tabA.click()
    await workflow.waitForWorkflowIdle()
    await expect(topbar.getActiveTab()).toContainText('Repair-A')
    const beforeA = await snapshot()

    const repair = contextMenu.menuItem('Convert Set/Get Nodes to Named Links')

    await test.step('Open Repair on A and switch to B with the configured shortcut', async () => {
      const { x, y } = await canvasOps.canvasPosToClientPos([600, 600])
      await page.mouse.click(x, y)
      await canvasOps.rightClick(x, y)
      await expect(repair).toBeVisible()
      await page.keyboard.press('Control+Alt+j')
      await expect(topbar.getActiveTab()).toContainText('Repair-B')
      await workflow.waitForWorkflowIdle()
    })

    await test.step('Click the stale Repair item and check both workflows and their undo histories', async () => {
      await repair.click()
      await workflow.waitForHistorySettled()
      expect(await snapshot(), 'the active workflow B is unchanged').toEqual(
        beforeB,
      )

      await tabA.click()
      await workflow.waitForWorkflowIdle()
      await expect(topbar.getActiveTab()).toContainText('Repair-A')
      expect(await snapshot(), 'the original workflow A is unchanged').toEqual(
        beforeA,
      )
    })
  },
)
