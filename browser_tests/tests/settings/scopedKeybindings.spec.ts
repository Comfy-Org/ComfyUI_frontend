import {
  comfyExpect as expect,
  comfyPageFixture as test
} from '@e2e/fixtures/ComfyPage'

test.describe(
  'Scoped keyboard shortcuts',
  { tag: ['@canvas', '@keyboard'] },
  () => {
    test('Extension panels share shortcuts and respect user assignments after reload', async ({
      comfyPage
    }) => {
      const {
        command,
        keyboard,
        menu,
        page,
        settingDialog,
        settings,
        workflow
      } = comfyPage
      const viewers = ['left-viewer', 'right-viewer']
      const registerViewers = () =>
        page.evaluate((ids) => {
          for (const id of ids) {
            const viewer = document.createElement('section')
            viewer.id = id
            viewer.tabIndex = 0
            viewer.setAttribute('aria-label', id)
            viewer.textContent = '0'
            document.body.append(viewer)

            let count = 0
            const commandId = `Test.${id}`
            window.app!.registerExtension({
              name: commandId,
              commands: [
                {
                  id: commandId,
                  function: () => {
                    viewer.textContent = String(++count)
                  }
                }
              ],
              keybindings: ['r', 'F9'].map((key) => ({
                commandId,
                combo: { key },
                targetElementId: id
              }))
            })
          }
        }, viewers)
      const panels = page.getByRole('region', { name: /-viewer$/ })
      const left = page.getByRole('region', { name: 'left-viewer' })
      const right = page.getByRole('region', { name: 'right-viewer' })
      const refresh = 'Comfy.RefreshNodeDefinitions'
      const toggleLibrary = 'Workspace.ToggleSidebarTab.node-library'

      await test.step('Only the focused viewer handles R and F9', async () => {
        await registerViewers()
        await command.mockCommand(refresh)
        await keyboard.press('KeyR', left)
        await expect(panels).toHaveText(['1', '0'])
        await keyboard.press('KeyR', right)
        await expect(panels).toHaveText(['1', '1'])
        await keyboard.press('F9', left)
        await expect(panels).toHaveText(['2', '1'])
        await keyboard.press('F9', right)
        await expect(panels).toHaveText(['2', '2'])
        expect(await command.getExecutionCount(refresh)).toBe(0)
      })

      await test.step('R still refreshes node definitions on the canvas', async () => {
        await keyboard.press('KeyR')
        expect(await command.getExecutionCount(refresh)).toBe(1)
        await expect(panels).toHaveText(['2', '2'])
      })

      await test.step('Assign F8 to both viewers and R to the Node Library in Settings', async () => {
        const panel = settingDialog.keybindingPanel
        await settingDialog.open()
        await settingDialog.category('Keybinding').click()
        for (const id of viewers) {
          const commandId = `Test.${id}`
          await panel.search(commandId)
          await panel.addKeybindingToRow(panel.commandRow(commandId), 'F8')
        }

        await panel.search(toggleLibrary)
        await panel
          .commandRow(toggleLibrary)
          .getByRole('button', { name: /Add new keybinding/i })
          .click()
        await panel.pressCombo('KeyR')
        await panel.editDialog
          .getByRole('button', { name: 'Overwrite' })
          .click()
        await expect
          .poll(() =>
            settings.getPersistedSetting('Comfy.Keybinding.NewBindings')
          )
          .toHaveLength(3)
        await workflow.reloadAndWaitForApp()
        await registerViewers()
      })

      await test.step('F8 stays local and the user’s global R overrides both viewer defaults', async () => {
        await keyboard.press('F8', left)
        await expect(panels).toHaveText(['1', '0'])
        await keyboard.press('F8', right)
        await expect(panels).toHaveText(['1', '1'])
        await keyboard.press('KeyR', left)
        await expect(menu.nodeLibraryTabV2.searchInput).toBeVisible()
        await keyboard.press('KeyR', right)
        await expect(menu.nodeLibraryTabV2.searchInput).toBeHidden()
        await expect(panels).toHaveText(['1', '1'])
      })
    })
  }
)
