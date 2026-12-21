import {
  comfyPageFixture as test,
  comfyExpect as expect,
} from '@e2e/fixtures/ComfyPage'

/**
 * Extensions such as ComfyUI-Custom-Scripts "Add Clip Skip" remember each
 * downstream link's `target_id`, insert a node, and rewire by that id.
 * Node ids are strings, so the rewire has to accept a string id.
 * https://github.com/Comfy-Org/ComfyUI_frontend/issues/15617
 */
test.describe('Extension rewire by node id', { tag: ['@canvas'] }, () => {
  test.use({ initialSettings: { 'Comfy.UseNewMenu': 'Disabled' } })

  test('a node-menu extension inserts Clip Skip and rewires both encoders', async ({
    comfyPage,
  }) => {
    await comfyPage.page.evaluate(() => {
      const LG = window.LiteGraph!
      window.app!.registerExtension({
        name: 'TestRewireById',
        getNodeMenuItems(node) {
          if (node.type !== 'CheckpointLoaderSimple') return []
          return [
            {
              content: 'Add Clip Skip',
              callback: () => {
                const graph = node.graph!
                const clip = node.findOutputSlot('CLIP')
                const targets = (node.outputs[clip].links ?? []).map((id) => {
                  const link = graph.links.get(id)!
                  return [link.target_id, link.target_slot] as const
                })
                node.disconnectOutput(clip)
                const skip = LG.createNode('CLIPSetLastLayer')!
                skip.pos = [node.pos[0] + 200, node.pos[1] - 150]
                graph.add(skip)
                node.connect(clip, skip, 0)
                for (const [targetId, slot] of targets)
                  skip.connect(0, targetId, slot)
              },
            },
          ]
        },
      })
    })
    const [loader] = await comfyPage.nodeOps.getNodeRefsByType(
      'CheckpointLoaderSimple',
    )
    const encoders = await comfyPage.nodeOps.getNodeRefsByType('CLIPTextEncode')
    expect(encoders).toHaveLength(2)

    await loader.clickContextMenuOption('Add Clip Skip')
    await comfyPage.contextMenu.waitForHidden()

    const [skip] = await comfyPage.nodeOps.getNodeRefsByType('CLIPSetLastLayer')
    expect(skip).toBeDefined()
    await (await skip.getOutput(0)).expectLinkCount(2)
    for (const encoder of encoders) {
      const clipInput = await encoder.getInputByName('clip')
      await expect
        .poll(async () => (await clipInput.getLink())?.origin_id)
        .toBe(skip.id)
    }
    await expect
      .poll(async () => (await (await skip.getInput(0)).getLink())?.origin_id)
      .toBe(loader.id)
  })
})
