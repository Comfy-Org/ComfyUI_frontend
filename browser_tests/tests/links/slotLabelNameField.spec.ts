import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { comfyExpect as expect } from '@e2e/fixtures/ComfyPage'
import { test } from '@e2e/fixtures/linkVisibilityFixture'

const loader = toNodeId(1)
const clipSlot = 1
const sharedClip = { CLIP: [{ name: 'shared clip', label: 'shared clip' }] }

test.use({
  initialSettings: {
    'Comfy.UseNewMenu': 'Disabled',
    'Comfy.Canvas.SelectionToolbox': true,
  },
})

for (const { renderer, tag } of [
  { renderer: 'the classic canvas', tag: ['@canvas'] },
  { renderer: 'Nodes 2.0', tag: ['@canvas', '@vue-nodes'] },
]) {
  test(
    `Rename Slot edits an output label in place without touching its link name in ${renderer}`,
    { tag },
    async ({ comfyPage, linkVisibility, namedOutputs }) => {
      await comfyPage.workflow.loadWorkflow('links/named_outputs')
      await expect.poll(() => comfyPage.workflow.getUndoQueueSize()).toBe(0)
      const { nameField } = linkVisibility
      const expectUndoSteps = (steps: number) =>
        expect.poll(() => comfyPage.workflow.getUndoQueueSize()).toBe(steps)
      const expectClipLabel = (label: string | undefined) =>
        expect
          .poll(() => namedOutputs.getSlotLabel(loader, 'output', clipSlot))
          .toBe(label)
      const openRenameSlot = async () => {
        await namedOutputs.openSlotMenu(loader, 'output', 'CLIP')
        await namedOutputs.chooseMenuPath('Rename Slot')
        await expect(nameField).toHaveAccessibleName('Rename Slot')
      }

      await test.step('Name Output names the link and leaves the label alone', async () => {
        await namedOutputs.openSlotMenu(loader, 'output', 'CLIP')
        await namedOutputs.chooseMenuPath('Name Output')
        await expect(nameField).toHaveAccessibleName('Name Output')
        await nameField.fill('shared clip')
        await nameField.press('Enter')
        await expect(nameField).toBeHidden()
        await expect
          .poll(() => namedOutputs.getOutputNames(loader))
          .toEqual(sharedClip)
        await expectClipLabel(undefined)
        await expectUndoSteps(1)
      })

      await test.step('Escape cancels Rename Slot without an undo step', async () => {
        await openRenameSlot()
        await expect(nameField).toHaveValue('CLIP')
        await nameField.fill('Discarded')
        await nameField.press('Escape')
        await expect(nameField).toBeHidden()
        await expectClipLabel(undefined)
        await expectUndoSteps(1)
      })

      await test.step('Enter renames the label as one undo step and keeps the link name', async () => {
        await openRenameSlot()
        await nameField.fill('Text Encoder')
        await nameField.press('Enter')
        await expect(nameField).toBeHidden()
        await expectClipLabel('Text Encoder')
        await expect
          .poll(() => namedOutputs.getOutputNames(loader))
          .toEqual(sharedClip)
        await expectUndoSteps(2)
      })
    },
  )
}
