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
      return view.graph.nodes.map((node) => node.type).sort()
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
    const released = canvas.graph
    let failedBeforeMove = false
    let calls = 0
    canvas.onSelectionChange = () => {
      calls++
      if (calls === 1) {
        failedBeforeMove = canvas.graph === released
        throw new Error('injected selection failure')
      }
    }
    try {
      window.app!.graph.remove(win.__releasedInstance as never)
      return {
        calls,
        failedBeforeMove,
        moved: canvas.graph === window.app!.graph,
      }
    } finally {
      canvas.onSelectionChange = original
    }
  })
}

function disposeSecondView(comfyPage: ComfyPage) {
  return comfyPage.page.evaluate(() => {
    const win = window as ViewsWindow
    const view = win.__secondView!
    view.stopRendering()
    view.unbindEvents()
    view.graph?.detachCanvas(view)
    view.canvas.remove()
    delete win.__secondView
    delete win.__releasedInstance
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

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26084#discussion_r5060315445
    for (const [operation, expectedCount] of [
      ['unpack', 5],
      ['delete', 2],
    ] as const) {
      test(`refuses ${operation} before changing nodes or links and retries once`, async ({
        comfyPage,
      }) => {
        await comfyPage.workflow.loadWorkflow(
          'subgraphs/subgraph-with-promoted-preview-and-textarea',
        )
        await comfyPage.workflow.waitForWorkflowIdle()
        const { definitionId } = await enterFromBothViews(comfyPage)
        const snapshot = () =>
          comfyPage.page.evaluate(() => {
            const { nodes, links } = window.app!.graph.serialize()
            return {
              nodes: nodes
                .map((node) => ({ id: String(node.id), type: node.type }))
                .sort((a, b) => a.id.localeCompare(b.id)),
              links,
            }
          })
        const before = await snapshot()
        expect(before.links).toHaveLength(3)
        const hostIds = before.nodes
          .filter((node) => node.type === definitionId)
          .map((node) => node.id)
        expect(hostIds).toHaveLength(1)
        const [hostId] = hostIds
        const siblingIds = before.nodes
          .filter((node) => node.id !== hostId)
          .map((node) => node.id)
        expect(siblingIds).toHaveLength(2)
        const hostNode = comfyPage.vueNodes.getNodeLocator(hostId)
        const attempt = (fail: boolean) =>
          comfyPage.page.evaluate(
            ({ operation, definitionId, fail }) => {
              const { graph, canvas } = window.app!
              const second = (window as ViewsWindow).__secondView!
              const host = graph.nodes.find(
                (node) => node.type === definitionId,
              )
              if (!host?.isSubgraphNode()) throw new Error('Missing host')
              canvas.setGraph(graph)
              const original = second.setGraph
              if (fail)
                second.setGraph = () => {
                  throw new Error('Cannot leave')
                }
              try {
                if (operation === 'unpack') return graph.unpackSubgraph(host)
                canvas.selectNode(host)
                return canvas.deleteSelected()
              } finally {
                second.setGraph = original
              }
            },
            { operation, definitionId, fail },
          )
        expect.soft(await attempt(true)).toBe(false)
        expect(await snapshot()).toEqual(before)
        expect(await attempt(false)).toBe(true)
        await comfyPage.page.mouse.click(540, 320)
        await disposeSecondView(comfyPage)
        await comfyPage.workflow.waitForWorkflowIdle()
        await expect(comfyPage.vueNodes.nodes).toHaveCount(expectedCount)
        await expect(hostNode).toHaveCount(0)
        await expect(
          comfyPage.vueNodes.getNodeLocator(siblingIds[0]),
        ).toBeVisible()
        await expect(
          comfyPage.vueNodes.getNodeLocator(siblingIds[1]),
        ).toBeVisible()
        await comfyPage.keyboard.undo()
        await expect.poll(snapshot).toEqual(before)
        await expect(hostNode).toBeVisible()
      })
    }

    test('preserves the definition and undo history when the second view cannot leave', async ({
      comfyPage,
    }) => {
      await comfyPage.workflow.loadWorkflow('subgraphs/basic-subgraph')
      await comfyPage.searchBoxV2.addNode('Note')
      await expect(comfyPage.vueNodes.nodes).toHaveCount(2)
      await comfyPage.workflow.waitForWorkflowIdle()
      const opened = await enterFromBothViews(comfyPage)
      expect(opened.interiors).toEqual([INTERIOR, INTERIOR])
      const result = await comfyPage.page.evaluate(() => {
        const { graph: root, canvas: first } = window.app!
        const second = (window as ViewsWindow).__secondView!
        const instance = root.nodes.find((node) => node.isSubgraphNode())
        if (!instance?.isSubgraphNode()) throw new Error('Missing instance')
        const graph = instance.subgraph
        const original = second.setGraph
        let interrupted = false
        second.setGraph = () => {
          interrupted = first.graph === root && second.graph === graph
          throw new Error('Second view cannot leave')
        }
        try {
          root.remove(instance)
          return {
            interrupted,
            registered: root.subgraphs.get(graph.id) === graph,
            firstViews: root.list_of_graphcanvas?.filter((v) => v === first)
              .length,
            secondViews: graph.list_of_graphcanvas?.filter((v) => v === second)
              .length,
            retained: root.nodes.includes(instance),
          }
        } finally {
          second.setGraph = original
        }
      })
      expect(result).toEqual({
        interrupted: true,
        registered: true,
        firstViews: 1,
        secondViews: 1,
        retained: true,
      })
      await expect(
        comfyPage.vueNodes.nodes.getByText('New Subgraph', { exact: true }),
      ).toBeVisible()
      await comfyPage.workflow.waitForWorkflowIdle()
      const moved = await comfyPage.page.evaluate(() => {
        const { graph: root, canvas } = window.app!
        const second = (window as ViewsWindow).__secondView!
        const instance = root.nodes.find((node) => node.isSubgraphNode())!
        root.remove(instance)
        return [canvas, second].map(
          (view) =>
            view.graph === root &&
            root.list_of_graphcanvas?.filter((v) => v === view).length === 1,
        )
      })
      expect(moved).toEqual([true, true])
      await comfyPage.page.mouse.click(540, 320)
      await disposeSecondView(comfyPage)
      await comfyPage.workflow.waitForWorkflowIdle()
      await expect(comfyPage.vueNodes.nodes).toHaveCount(1)
      await comfyPage.keyboard.undo()
      await expect
        .poll(() =>
          comfyPage.page.evaluate(() =>
            window.app!.graph.nodes.map((node) => node.type).sort(),
          ),
        )
        .toEqual([opened.definitionId!, 'Note'].sort())
      await comfyPage.workflow.waitForWorkflowIdle()
      await comfyPage.keyboard.undo()
      await expect(comfyPage.vueNodes.nodes).toHaveCount(1)
      expect(await rootHasInstanceOf(comfyPage, opened.definitionId!)).toBe(
        true,
      )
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
      const release = await releaseWithFirstViewFailingOnce(comfyPage)
      await disposeSecondView(comfyPage)
      expect(release.failedBeforeMove).toBe(true)
      expect(release.moved).toBe(true)
      expect(release.calls).toBeGreaterThanOrEqual(2)
      await comfyPage.nextFrame()

      const rootCount = () =>
        comfyPage.page.evaluate(() => window.app!.graph.nodes.length)
      const afterRelease = await rootCount()
      await startGhostPlacement(comfyPage, PLACE_POINT)
      await comfyPage.page.mouse.click(PLACE_POINT.x, PLACE_POINT.y)
      await comfyPage.nextFrame()

      expect(await rootHasInstanceOf(comfyPage, definitionId)).toBe(false)
      await expect.poll(rootCount).toBe(afterRelease + 1)
      await comfyPage.keyboard.undo()
      await expect.poll(rootCount).toBe(afterRelease)
      await comfyPage.workflow.waitForWorkflowIdle()
      expect(await rootHasInstanceOf(comfyPage, definitionId)).toBe(false)
      await comfyPage.keyboard.undo()
      await comfyPage.workflow.waitForWorkflowIdle()
      await expect
        .poll(() => rootHasInstanceOf(comfyPage, definitionId))
        .toBe(true)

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
      await comfyPage.workflow.waitForWorkflowIdle()
      await workflowsTab.close()

      const reopened = await enterFromBothViews(comfyPage)
      await disposeSecondView(comfyPage)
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
