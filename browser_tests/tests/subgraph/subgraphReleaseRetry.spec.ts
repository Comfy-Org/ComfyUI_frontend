import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { expect } from '@playwright/test'

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26016#discussion_r5050273181
test(
  'one undo restores a subgraph released during ghost cancellation',
  {
    tag: ['@subgraph', '@vue-nodes'],
  },
  async ({ comfyPage }) => {
    await comfyPage.workflow.loadWorkflow('subgraphs/basic-subgraph')
    const { page } = comfyPage
    await comfyPage.searchBoxV2.addNode('Note')
    await expect(comfyPage.vueNodes.nodes).toHaveCount(2)
    await comfyPage.workflow.waitForWorkflowIdle()
    await page.mouse.move(540, 320)
    const result = await page.evaluate(() => {
      const { graph: root, canvas } = window.app!
      const instance = root.nodes.find((node) => node.isSubgraphNode())
      if (!instance?.isSubgraphNode()) throw new Error('Missing subgraph')
      const graph = instance.subgraph
      canvas.openSubgraph(graph, instance)
      const ghost = window.LiteGraph!.createNode('VAEDecode')!
      graph.add(ghost, {
        ghost: true,
        dragEvent: new MouseEvent('click', { clientX: 540, clientY: 320 }),
      })
      if (canvas.state.ghostNodeId !== ghost.id)
        throw new Error('Missing ghost')
      const original = canvas.onSelectionChange
      let interrupted = false
      canvas.onSelectionChange = () => {
        if (interrupted) return
        interrupted = canvas.graph === graph && canvas.state.ghostNodeId == null
        throw new Error('Selection failed during ghost cancellation')
      }
      try {
        root.remove(instance)
        return {
          interrupted,
          moved: canvas.graph === root,
          attachments: root.list_of_graphcanvas?.filter(
            (view) => view === canvas,
          ).length,
          detached: !graph.list_of_graphcanvas?.includes(canvas),
          id: graph.id,
        }
      } finally {
        canvas.onSelectionChange = original
      }
    })
    expect(result.interrupted).toBe(true)
    expect(result.moved).toBe(true)
    expect(result.attachments).toBe(1)
    expect(result.detached).toBe(true)
    const instances = () =>
      page.evaluate(
        (id) =>
          window.app!.graph.nodes.filter((node) => node.type === id).length,
        result.id,
      )
    await comfyPage.workflow.waitForWorkflowIdle()
    expect(await instances()).toBe(0)
    await expect(comfyPage.vueNodes.nodes).toHaveCount(1)
    await comfyPage.keyboard.undo()
    await expect.poll(instances).toBe(1)
    await expect(
      comfyPage.vueNodes.nodes.getByText('New Subgraph', { exact: true }),
    ).toBeVisible()
    await comfyPage.workflow.waitForWorkflowIdle()
    // A duplicate history entry would keep the note on the second undo.
    await expect(comfyPage.vueNodes.nodes).toHaveCount(2)
    await comfyPage.keyboard.undo()
    await expect(comfyPage.vueNodes.nodes).toHaveCount(1)
    expect(await instances()).toBe(1)
  },
)
