import { expect } from '@playwright/test'

import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'

test.describe('Template Fit View', { tag: ['@canvas', '@workflow'] }, () => {
  test('should automatically fit view when loading a template with off-screen saved position', async ({
    comfyPage,
  }) => {
    const viewportState = await comfyPage.page.evaluate(async () => {
      const app = window.app!
      const workflow = app.graph.serialize()

      workflow.extra = {
        ...workflow.extra,
        ds: { scale: 1, offset: [-5000, -5000] },
      }

      await app.loadGraphData(workflow as ComfyWorkflowJSON, true, true, null, {
        openSource: 'template',
      })

      return {
        offsetX: app.canvas.ds.offset[0],
        offsetY: app.canvas.ds.offset[1],
        nodeCount: app.graph._nodes.length,
      }
    })

    expect(viewportState.nodeCount).toBeGreaterThan(0)

    expect(
      viewportState.offsetX,
      'Viewport X offset should not be the saved off-screen value',
    ).not.toBe(-5000)
    expect(
      viewportState.offsetY,
      'Viewport Y offset should not be the saved off-screen value',
    ).not.toBe(-5000)
  })
})
