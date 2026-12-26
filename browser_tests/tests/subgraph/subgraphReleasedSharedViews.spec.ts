import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { expect } from '@playwright/test'

// Regression for https://github.com/Comfy-Org/ComfyUI_frontend/pull/26016:
// two canvases view the same subgraph definition, and the first canvas's
// move to root fails once while that definition is released. Without the
// retry, undo restores an instance whose definition is never saved, so the
// reopened workflow cannot be entered from either view.
import type { LGraphCanvas } from '@/lib/litegraph/src/LGraphCanvas'

type ViewsWindow = Window & {
  __secondView?: LGraphCanvas
  __releasedInstance?: unknown
}

const GHOST_POINT = { x: 540, y: 320 }
const PLACE_POINT = { x: 600, y: 370 }

/**
 * Adds an input-disabled second canvas on the root graph, then enters the
 * first subgraph instance from both the main canvas and that second view.
 * Returns each view's interior node types, or null when entry failed.
 */
function enterFromBothViews(comfyPage: ComfyPage) {
  return comfyPage.page.evaluate(() => {
    const win = window as ViewsWindow
    const root = window.app!.graph
    const first = window.app!.canvas
    const element = document.createElement('canvas')
    element.width = 800
    element.height = 600
    element.style.cssText =
      'position:fixed;bottom:0;right:0;width:320px;pointer-events:none'
    document.body.append(element)
    win.__secondView = new window.LGraphCanvas!(element, root, {
      skip_events: true,
    })

    const instance = root.nodes.find((node) => node.isSubgraphNode())
    if (!instance?.isSubgraphNode())
      return { definitionId: null, interiors: [] }
    win.__releasedInstance = instance
    const interiors = [first, win.__secondView].map((view) => {
      view.openSubgraph(instance.subgraph, instance)
      if (view.graph !== instance.subgraph) return null
      return view.graph.nodes.map((node) => String(node.type)).sort()
    })
    const views = instance.subgraph.list_of_graphcanvas
    if (views?.[0] !== first || views[1] !== win.__secondView)
      throw new Error('expected two ordered views of one definition')
    return { definitionId: instance.subgraph.id, interiors }
  })
}

async function startGhostPlacement(
  comfyPage: ComfyPage,
  point: { x: number; y: number },
) {
  await comfyPage.page.mouse.move(point.x, point.y)
  await comfyPage.nextFrame()
  await comfyPage.page.evaluate(({ x, y }) => {
    const node = window.LiteGraph!.createNode('VAEDecode')!
    const dragEvent = new MouseEvent('click', { clientX: x, clientY: y })
    window.app!.canvas.graph!.add(node, { ghost: true, dragEvent })
  }, point)
  await comfyPage.nextFrame()
}

/** Releases the shared definition while only the first view's selection
 * callback throws, and only on its first call. */
function releaseWithFirstViewFailingOnce(comfyPage: ComfyPage) {
  return comfyPage.page.evaluate(() => {
    const win = window as ViewsWindow
    const canvas = window.app!.canvas
    const original = canvas.onSelectionChange
    let calls = 0
    canvas.onSelectionChange = () => {
      calls++
      if (calls === 1) throw new Error('injected selection failure')
    }
    try {
      window.app!.graph.remove(win.__releasedInstance as never)
    } finally {
      canvas.onSelectionChange = original
    }
  })
}

function rootHasInstanceOf(comfyPage: ComfyPage, definitionId: string) {
  return comfyPage.page.evaluate(
    (id) => window.app!.graph.nodes.some((node) => node.type === id),
    definitionId,
  )
}

function savedDefinitionIds(comfyPage: ComfyPage, name: string) {
  return comfyPage.page.evaluate(async (workflowName) => {
    const response = await window.app!.api.getUserData(
      `workflows/${workflowName}.json`,
    )
    const saved = (await response.json()) as {
      definitions?: { subgraphs?: { id: string }[] }
    }
    return (saved.definitions?.subgraphs ?? []).map(({ id }) => id)
  }, name)
}

const INTERIOR = ['KSampler', 'VAEEncode']

test.describe(
  'Released subgraph shared by two views',
  { tag: ['@subgraph', '@vue-nodes'] },
  () => {
    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.workflow.setupWorkflowsDirectory({})
    })

    test('keeps the definition saved when the first view fails to leave once', async ({
      comfyPage,
    }) => {
      const workflowName = `released-subgraph-shared-views-${Date.now()}`
      await using _ = comfyPage.workflow.cleanupPersistedWorkflow(workflowName)
      await comfyPage.workflow.loadWorkflow('subgraphs/basic-subgraph')
      const opened = await enterFromBothViews(comfyPage)
      expect(opened.interiors).toEqual([INTERIOR, INTERIOR])
      const definitionId = opened.definitionId!

      await startGhostPlacement(comfyPage, GHOST_POINT)
      await releaseWithFirstViewFailingOnce(comfyPage)
      await comfyPage.nextFrame()

      await startGhostPlacement(comfyPage, PLACE_POINT)
      await comfyPage.page.mouse.click(PLACE_POINT.x, PLACE_POINT.y)
      await comfyPage.nextFrame()

      // Undo until the released instance is back; the step count depends on
      // how the placement was recorded, and toPass stops on the first success.
      await expect(async () => {
        await comfyPage.keyboard.undo()
        await comfyPage.nextFrame()
        expect(await rootHasInstanceOf(comfyPage, definitionId)).toBe(true)
      }).toPass({ intervals: [0], timeout: 15_000 })

      await comfyPage.menu.topbar.saveWorkflow(workflowName)
      await comfyPage.workflow.waitForWorkflowIdle()
      expect(await savedDefinitionIds(comfyPage, workflowName)).toContain(
        definitionId,
      )

      await comfyPage.workflow.reloadAndWaitForApp()
      const { workflowsTab } = comfyPage.menu
      await workflowsTab.open()
      await workflowsTab.getPersistedItem(workflowName).dblclick()
      await expect
        .poll(() => comfyPage.workflow.getActiveWorkflowPath())
        .toContain(workflowName)
      await workflowsTab.close()

      const reopened = await enterFromBothViews(comfyPage)
      expect(reopened.interiors).toEqual([INTERIOR, INTERIOR])
      await expect(
        comfyPage.vueNodes.nodes.getByText('KSampler', { exact: true }),
      ).toBeVisible()
      await expect(
        comfyPage.vueNodes.nodes.getByText('VAE Encode', { exact: true }),
      ).toBeVisible()
    })
  },
)
