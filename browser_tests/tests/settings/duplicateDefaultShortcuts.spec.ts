import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'

test.describe(
  'Duplicate default shortcuts',
  { tag: ['@settings', '@keyboard'] },
  () => {
    test('An overwritten shortcut runs the chosen command when both extensions register after reload', async ({
      comfyPage,
    }) => {
      const { canvas, command, settings, settingDialog, toast, workflow } =
        comfyPage
      const combo = { key: 'i', ctrl: true, shift: true }
      const shared = 'Control+Shift+KeyI'
      const first = await command.registerKeybinding(combo, 'Test.First.Run')
      const second = await command.registerKeybinding(combo, 'Test.Second.Run')

      await test.step('The first extension gets the shared default without an error', async () => {
        await command.mockCommand(first)
        await canvas.click({ position: { x: 400, y: 400 } })
        await canvas.press(shared)
        await expect.poll(() => command.getExecutionCount(first)).toBe(1)
        await expect(toast.toastErrors).toHaveCount(0)
      })

      await test.step('Overwrite the shortcut with the second command in Settings', async () => {
        const panel = settingDialog.keybindingPanel
        await settingDialog.open()
        await settingDialog.category('Keybinding').click()
        await panel.search(second)
        await panel.commandLabel(second).dblclick()
        await panel.pressCombo(shared)
        await panel.editDialog
          .getByRole('button', { name: 'Overwrite' })
          .click()
        await expect
          .poll(() =>
            settings.getPersistedSetting('Comfy.Keybinding.NewBindings'),
          )
          .toMatchObject([
            { commandId: second, combo: { key: 'I', ctrl: true, shift: true } },
          ])
        await expect
          .poll(() =>
            settings.getPersistedSetting('Comfy.Keybinding.UnsetBindings'),
          )
          .toMatchObject([{ commandId: first, combo }])
      })

      await test.step('Late defaults respect the saved override without an error', async () => {
        await workflow.reloadAndWaitForApp()
        await command.registerKeybinding(combo, first)
        await command.registerKeybinding(combo, second)
        await command.mockCommand(first)
        await command.mockCommand(second)
        await canvas.click({ position: { x: 400, y: 400 } })
        await canvas.press(shared)
        await expect.poll(() => command.getExecutionCount(second)).toBe(1)
        await expect.poll(() => command.getExecutionCount(first)).toBe(0)
        await expect(toast.toastErrors).toHaveCount(0)
      })
    })
  },
)
