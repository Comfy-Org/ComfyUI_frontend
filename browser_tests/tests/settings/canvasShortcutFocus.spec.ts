import {
  comfyExpect as expect,
  comfyPageFixture as test
} from '@e2e/fixtures/ComfyPage'

test.describe(
  'Canvas shortcuts in Node Library search',
  { tag: ['@canvas', '@keyboard'] },
  () => {
    test('Ctrl+B bypasses the selected node only after returning to the canvas', async ({
      comfyPage
    }) => {
      const { keyboard, menu, nodeOps } = comfyPage
      const node = await nodeOps.getNodeRefByTitle('KSampler')
      const library = menu.nodeLibraryTabV2

      await test.step('Press Ctrl+B while searching with a node selected', async () => {
        await node.click('title')
        await library.open()
        await library.searchInput.fill('latent')
        await keyboard.bypass(library.searchInput)
        await expect(library.searchInput).toBeFocused()
        await expect(node).not.toBeBypassed()
      })

      await test.step('Press the same shortcut on the canvas', async () => {
        await keyboard.bypass()
        await expect(node).toBeBypassed()
      })
    })

    test(
      'An added Delete shortcut stays local to the canvas after reload',
      { tag: '@vue-nodes' },
      async ({ comfyPage }) => {
        const { keyboard, menu, nodeOps, settingDialog, settings, workflow } =
          comfyPage
        const shortcut = 'Control+Alt+Digit8'

        await test.step('Add a shortcut for Delete Selected Items and reload', async () => {
          const commandId = 'Comfy.Canvas.DeleteSelectedItems'
          const panel = settingDialog.keybindingPanel
          await settingDialog.open()
          await settingDialog.category('Keybinding').click()
          await panel.search(commandId)
          await panel.addKeybindingToRow(panel.commandRow(commandId), shortcut)
          await expect
            .poll(() =>
              settings.getPersistedSetting('Comfy.Keybinding.NewBindings')
            )
            .toMatchObject([
              {
                commandId,
                combo: { key: '8', ctrl: true, alt: true },
                targetElementId: 'graph-canvas-container'
              }
            ])
          await workflow.reloadAndWaitForApp()
        })

        const node = await nodeOps.getNodeRefByTitle('KSampler')
        const library = menu.nodeLibraryTabV2

        await test.step('Press the added shortcut while searching with a node selected', async () => {
          await node.click('title')
          await library.open()
          await library.searchInput.fill('latent')
          await keyboard.press(shortcut, library.searchInput)
          await expect(library.searchInput).toBeFocused()
          await node.expectExists()
        })

        await test.step('Press the same shortcut on the canvas', async () => {
          await keyboard.press(shortcut)
          await node.expectExists(false)
        })
      }
    )
  }
)

test.describe(
  'Legacy canvas shortcuts',
  { tag: ['@canvas', '@keyboard'] },
  () => {
    test.use({
      initialSettings: {
        'Comfy.Keybinding.NewBindings': [
          {
            commandId: 'Comfy.Canvas.DeleteSelectedItems',
            combo: { key: '8', ctrl: true, alt: true }
          }
        ]
      }
    })

    test('A Delete shortcut saved without a target stays out of Node Library search', async ({
      comfyPage
    }) => {
      const { keyboard, menu, nodeOps } = comfyPage
      const node = await nodeOps.getNodeRefByTitle('KSampler')
      const library = menu.nodeLibraryTabV2
      const shortcut = 'Control+Alt+Digit8'

      await test.step('Press the old shortcut while searching with a node selected', async () => {
        await node.click('title')
        await library.open()
        await library.searchInput.fill('latent')
        await keyboard.press(shortcut, library.searchInput)
        await expect(library.searchInput).toBeFocused()
        await node.expectExists()
      })

      await test.step('Press the same shortcut on the canvas', async () => {
        await keyboard.press(shortcut)
        await node.expectExists(false)
      })
    })
  }
)
