import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'
import { WidgetSelectDefaultFixture } from '@e2e/fixtures/components/WidgetSelectDefault'

test.describe('Added LoRA row', { tag: ['@vue-nodes', '@widget'] }, () => {
  test.use({
    initialSettings: { 'Comfy.ModelLibrary.UseAssetBrowser': false },
  })

  test('starts an added row at the next LoRA in the locked folder through Undo and Redo', async ({
    comfyPage,
  }) => {
    await comfyPage.workflow.loadWorkflow('inputs/native_lora_model')
    const node = comfyPage.vueNodes.getNodeLocator('1')
    const first = new WidgetSelectDefaultFixture(
      node.getByRole('group', { name: 'LoRA #1', exact: true }),
      'LoRA #1 lora_name',
    )
    const secondRow = node.getByRole('group', {
      name: 'LoRA #2',
      exact: true,
    })
    const second = new WidgetSelectDefaultFixture(
      secondRow,
      'LoRA #2 lora_name',
    )
    async function savedLocks() {
      return (await comfyPage.workflow.getExportedWorkflow()).nodes.find(
        (saved) => String(saved.id) === '1',
      )?.properties.widget_folder_locks
    }

    await test.step('lock the first row to its folder', async () => {
      await first.open()
      await first.folderLock.click()
      await expect(first.folderLock).toHaveAccessibleName(
        'Unlock folder: native-lora-e2e',
      )
      await first.close()
    })

    await test.step('the added row starts at the next LoRA, locked to the same folder', async () => {
      await node.getByRole('button', { name: 'Add LoRA' }).click()
      await expect.soft(second.trigger).toHaveText('B')
      await second.open()
      await expect
        .soft(second.folderLock)
        .toHaveAccessibleName('Unlock folder: native-lora-e2e')
      await second.close()
      await expect.soft.poll(savedLocks).toEqual({
        'loras.0.lora_name': ['native-lora-e2e'],
        'loras.1.lora_name': ['native-lora-e2e'],
      })
    })

    await test.step('Undo removes the added row with its lock', async () => {
      await comfyPage.command.executeCommand('Comfy.Undo')
      await expect(secondRow).toHaveCount(0)
      await expect.soft.poll(savedLocks).toEqual({
        'loras.0.lora_name': ['native-lora-e2e'],
      })
    })

    await test.step('Redo restores the added row with its value and lock', async () => {
      await comfyPage.command.executeCommand('Comfy.Redo')
      await expect(second.trigger).toHaveText('B')
      await second.open()
      await expect
        .soft(second.folderLock)
        .toHaveAccessibleName('Unlock folder: native-lora-e2e')
      await second.close()
      await expect.soft.poll(savedLocks).toEqual({
        'loras.0.lora_name': ['native-lora-e2e'],
        'loras.1.lora_name': ['native-lora-e2e'],
      })
    })
  })
})
