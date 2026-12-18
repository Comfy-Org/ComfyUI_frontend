import {
  comfyExpect as expect,
  comfyPageFixture as test
} from '@e2e/fixtures/ComfyPage'
import { WidgetSelectDefaultFixture } from '@e2e/fixtures/components/WidgetSelectDefault'

test.describe(
  'Folder of an added LoRA row',
  { tag: ['@vue-nodes', '@widget'] },
  () => {
    test.describe('with Lock Folder', () => {
      test.use({
        initialSettings: {
          'Comfy.ModelLibrary.UseAssetBrowser': false,
          'Comfy.VueNodes.NewRowFolder': 'Lock Folder'
        }
      })

      test('locks an added row to the folder of the row above until Undo', async ({
        comfyPage
      }) => {
        await comfyPage.nodeOps.clearGraph()
        const id =
          await comfyPage.searchBoxV2.addNodeAndGetId('Load LoRA (Model)')
        const node = comfyPage.vueNodes.getNodeLocator(id)
        function row(number: number) {
          return new WidgetSelectDefaultFixture(
            node.getByRole('group', { name: `LoRA #${number}`, exact: true }),
            `LoRA #${number} lora_name`
          )
        }
        async function savedLocks() {
          return (await comfyPage.workflow.getExportedWorkflow()).nodes.find(
            (saved) => String(saved.id) === id
          )?.properties.widget_folder_locks
        }

        await test.step('lock the first row to its folder', async () => {
          await row(1).selectOption('native-lora-e2e/A.safetensors')
          await row(1).open()
          await expect(row(1).folderLock).toHaveAccessibleName(
            'Lock folder: native-lora-e2e'
          )
          await row(1).folderLock.click()
          await expect(row(1).folderLock).toHaveAttribute(
            'aria-pressed',
            'true'
          )
          await row(1).close()
        })

        await test.step('the added row starts locked to the same folder', async () => {
          await node.getByRole('button', { name: 'Add LoRA' }).click()
          await row(2).open()
          await expect(row(2).folderLock).toHaveAccessibleName(
            'Unlock folder: native-lora-e2e'
          )
          await expect(row(2).folderLock).toHaveAttribute(
            'aria-pressed',
            'true'
          )
          await row(2).close()
          await expect.poll(savedLocks).toEqual({
            'loras.0.lora_name': ['native-lora-e2e'],
            'loras.1.lora_name': ['native-lora-e2e']
          })
        })

        await test.step('Undo removes the added row with its lock', async () => {
          await comfyPage.command.executeCommand('Comfy.Undo')
          await expect(
            node.getByRole('group', { name: 'LoRA #2', exact: true })
          ).toHaveCount(0)
          await expect.poll(savedLocks).toEqual({
            'loras.0.lora_name': ['native-lora-e2e']
          })
        })
      })
    })

    test.describe('with Open Folder', () => {
      test.use({
        initialSettings: {
          'Comfy.ModelLibrary.UseAssetBrowser': false,
          'Comfy.VueNodes.NewRowFolder': 'Open Folder'
        }
      })

      test('leaves an added row unlocked below a locked row', async ({
        comfyPage
      }) => {
        await comfyPage.nodeOps.clearGraph()
        const id =
          await comfyPage.searchBoxV2.addNodeAndGetId('Load LoRA (Model)')
        const node = comfyPage.vueNodes.getNodeLocator(id)
        const first = new WidgetSelectDefaultFixture(
          node.getByRole('group', { name: 'LoRA #1', exact: true }),
          'LoRA #1 lora_name'
        )
        const second = new WidgetSelectDefaultFixture(
          node.getByRole('group', { name: 'LoRA #2', exact: true }),
          'LoRA #2 lora_name'
        )

        await first.selectOption('native-lora-e2e/A.safetensors')
        await first.open()
        await first.folderLock.click()
        await expect(first.folderLock).toHaveAttribute('aria-pressed', 'true')
        await first.close()
        await node.getByRole('button', { name: 'Add LoRA' }).click()
        await second.open()

        await expect(second.folderLock).toHaveAttribute('aria-pressed', 'false')
        await second.close()
        await expect
          .poll(
            async () =>
              (await comfyPage.workflow.getExportedWorkflow()).nodes.find(
                (saved) => String(saved.id) === id
              )?.properties.widget_folder_locks
          )
          .toEqual({ 'loras.0.lora_name': ['native-lora-e2e'] })
      })
    })
  }
)
