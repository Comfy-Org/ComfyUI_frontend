import { toNodeId } from '@comfyorg/graph-model/nodeId'

import { comfyExpect as expect } from '@e2e/fixtures/ComfyPage'
import { test } from '@e2e/fixtures/linkVisibilityFixture'

const loadImage = toNodeId(1)
const encoders = [4, 5, 6].map(toNodeId)
const openInputsEntry = /^Connect to \d+ Open Inputs?$/

test.use({
  initialSettings: { 'Comfy.UseNewMenu': 'Disabled' }
})

for (const { renderer, tag } of [
  { renderer: 'the classic canvas', tag: ['@canvas'] },
  { renderer: 'Nodes 2.0', tag: ['@canvas', '@vue-nodes'] }
]) {
  test(
    `connects a new Load VAE to every VAE Encode missing a VAE as one undo step in ${renderer}`,
    { tag },
    async ({ comfyPage, linkVisibility }) => {
      await comfyPage.workflow.loadWorkflow('links/vae_encode_open_inputs')

      const menuItem = (name: string | RegExp) =>
        linkVisibility.innermostMenuItems().filter({ hasText: name })

      const vaeInputs = () =>
        Promise.all(
          encoders.map((encoder) => linkVisibility.getLinkInto(encoder, 'vae'))
        )

      await test.step('Load Image offers no Connect to Open Inputs while every IMAGE input is linked', async () => {
        await linkVisibility.openSlotMenu(loadImage, 'output', 'IMAGE')
        await expect(menuItem('Name Output')).toBeVisible()
        await expect(menuItem(openInputsEntry)).toHaveCount(0)
        await comfyPage.canvasOps.click({ x: 60, y: 650 })
        await comfyPage.contextMenu.waitForHidden()
      })

      const vaeLoader =
        await test.step('Add Load VAE from the search box', () =>
          comfyPage.searchBoxV2.addNodeAndGetId('Load VAE', {
            position: { x: 150, y: 300 }
          }))

      const fromVaeLoader = {
        originId: vaeLoader,
        originSlot: 0,
        presentation: undefined
      }

      const undoStepsBefore = await comfyPage.workflow.getUndoQueueSize()

      await test.step('Connect to 3 Open Inputs links the VAE to every VAE Encode', async () => {
        await linkVisibility.openSlotMenu(toNodeId(vaeLoader), 'output', 'VAE')
        await linkVisibility.chooseMenuPath('Connect to 3 Open Inputs')
        await expect
          .poll(vaeInputs)
          .toEqual([fromVaeLoader, fromVaeLoader, fromVaeLoader])
        await expect
          .poll(() => comfyPage.workflow.getUndoQueueSize())
          .toBe((undoStepsBefore ?? 0) + 1)
      })

      await test.step('One undo removes all three links and redo brings them back', async () => {
        await comfyPage.keyboard.undo()
        await expect.poll(vaeInputs).toEqual([undefined, undefined, undefined])
        await comfyPage.keyboard.redo()
        await expect
          .poll(vaeInputs)
          .toEqual([fromVaeLoader, fromVaeLoader, fromVaeLoader])
      })

      await test.step('With every VAE input linked the VAE output no longer offers Connect to Open Inputs', async () => {
        await linkVisibility.openSlotMenu(toNodeId(vaeLoader), 'output', 'VAE')
        await expect(menuItem('Name Output')).toBeVisible()
        await expect(menuItem(openInputsEntry)).toHaveCount(0)
      })
    }
  )

  test(
    `connects a named Load VAE output to every VAE Encode missing a VAE as hidden getters in ${renderer}`,
    { tag },
    async ({ comfyPage, linkVisibility }) => {
      await comfyPage.workflow.loadWorkflow('links/vae_encode_open_inputs')

      const vaeInputs = () =>
        Promise.all(
          encoders.map((encoder) => linkVisibility.getLinkInto(encoder, 'vae'))
        )

      const vaeLoader =
        await test.step('Add Load VAE from the search box', () =>
          comfyPage.searchBoxV2.addNodeAndGetId('Load VAE', {
            position: { x: 150, y: 300 }
          }))

      const vaeGetter = {
        originId: vaeLoader,
        originSlot: 0,
        presentation: { hidden: true, label: 'sdxl vae' }
      }

      await test.step('Name Output on the VAE output names it sdxl vae', async () => {
        await linkVisibility.nameOutput(toNodeId(vaeLoader), 'VAE', 'sdxl vae')
        await expect
          .poll(() => linkVisibility.getOutputNames(toNodeId(vaeLoader)))
          .toEqual({ VAE: [{ name: 'sdxl vae', label: 'sdxl vae' }] })
      })

      const undoStepsBefore = await comfyPage.workflow.getUndoQueueSize()

      await test.step('Connect to 3 Open Inputs adds a hidden sdxl vae getter to every VAE Encode', async () => {
        await linkVisibility.openSlotMenu(toNodeId(vaeLoader), 'output', 'VAE')
        await linkVisibility.chooseMenuPath('Connect to 3 Open Inputs')
        await expect.poll(vaeInputs).toEqual([vaeGetter, vaeGetter, vaeGetter])
        await expect
          .poll(() => comfyPage.workflow.getUndoQueueSize())
          .toBe((undoStepsBefore ?? 0) + 1)
      })

      await test.step('One undo removes the getters and keeps the name', async () => {
        await comfyPage.keyboard.undo()
        await expect.poll(vaeInputs).toEqual([undefined, undefined, undefined])
        await expect
          .poll(() => linkVisibility.getOutputNames(toNodeId(vaeLoader)))
          .toEqual({ VAE: [{ name: 'sdxl vae', label: 'sdxl vae' }] })
      })

      await test.step('Redo brings the getters back', async () => {
        await comfyPage.keyboard.redo()
        await expect.poll(vaeInputs).toEqual([vaeGetter, vaeGetter, vaeGetter])
      })
    }
  )
}
