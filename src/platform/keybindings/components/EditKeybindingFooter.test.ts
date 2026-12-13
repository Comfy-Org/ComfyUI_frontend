import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'

import { KeyComboImpl } from '@comfyorg/keybindings/keyCombo'
import { KeybindingImpl } from '@comfyorg/keybindings/keybinding'
import { useKeybindingService } from '@/platform/keybindings/keybindingService'
import { useKeybindingStore } from '@comfyorg/keybindings/keybindingStore'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useDialogStore } from '@/stores/dialogStore'
import { testI18n } from '@/utils/__tests__/testI18n'

import EditKeybindingFooter from './EditKeybindingFooter.vue'
import { EDIT_KEYBINDING_DIALOG_KEY } from './editKeybindingDialogState'
import type { EditKeybindingDialogState } from './editKeybindingDialogState'

const ctrlK = { key: 'k', ctrl: true }

function renderFooter(
  existingKeybindingOnCombo: KeybindingImpl | null,
  options: Partial<EditKeybindingDialogState> = {}
) {
  const dialogState = reactive<EditKeybindingDialogState>({
    commandId: 'test.incoming',
    newCombo: new KeyComboImpl(ctrlK),
    currentCombo: null,
    mode: 'add',
    existingBinding: null,
    ...options
  })
  return render(EditKeybindingFooter, {
    props: { dialogState, existingKeybindingOnCombo },
    global: { plugins: [testI18n] }
  })
}

describe('EditKeybindingFooter', () => {
  beforeEach(() => {
    vi.mocked(useSettingStore().setMany).mockResolvedValue(undefined)
  })

  it('replaces the holder and persists when Overwrite is confirmed', async () => {
    const settingStore = useSettingStore()
    const store = useKeybindingStore()
    const holder = new KeybindingImpl({
      commandId: 'test.holder',
      combo: ctrlK
    })
    store.addDefaultKeybinding(holder)
    renderFooter(holder)

    await userEvent.click(screen.getByRole('button', { name: 'Overwrite' }))

    expect(store.getKeybinding(holder.combo)?.commandId).toBe('test.incoming')
    expect(store.getKeybindingsByCommandId('test.holder')).toEqual([])
    expect(settingStore.setMany).toHaveBeenCalledOnce()
    expect(useDialogStore().closeDialog).toHaveBeenCalledWith({
      key: EDIT_KEYBINDING_DIALOG_KEY
    })
  })

  it('keeps the extension target when editing a shortcut', async () => {
    const existingBinding = new KeybindingImpl({
      commandId: 'Extension.Navigate',
      combo: { key: 'F9' },
      targetElementId: 'custom-panel'
    })
    useKeybindingStore().addDefaultKeybinding(existingBinding)
    renderFooter(null, {
      mode: 'edit',
      commandId: existingBinding.commandId,
      currentCombo: existingBinding.combo,
      existingBinding
    })

    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(useSettingStore().setMany).toHaveBeenCalledWith({
      'Comfy.Keybinding.NewBindings': [
        new KeybindingImpl({
          commandId: 'Extension.Navigate',
          combo: ctrlK,
          targetElementId: 'custom-panel'
        })
      ],
      'Comfy.Keybinding.UnsetBindings': [existingBinding]
    })
  })

  it.for(['add', 'edit'] as const)(
    'preserves the canvas target when saving a Delete shortcut in %s mode',
    async (mode) => {
      useKeybindingService().registerCoreKeybindings()
      const commandId = 'Comfy.Canvas.DeleteSelectedItems'
      const existingBinding =
        mode === 'edit'
          ? new KeybindingImpl({ commandId, combo: { key: 'F9' } })
          : null
      if (existingBinding)
        useKeybindingStore().addUserKeybinding(existingBinding)
      renderFooter(null, {
        commandId,
        mode,
        currentCombo: existingBinding?.combo ?? null,
        existingBinding
      })

      await userEvent.click(screen.getByRole('button', { name: 'Save' }))

      expect(useSettingStore().setMany).toHaveBeenCalledWith({
        'Comfy.Keybinding.NewBindings': [
          new KeybindingImpl({
            commandId,
            combo: ctrlK,
            targetElementId: 'graph-canvas-container'
          })
        ],
        'Comfy.Keybinding.UnsetBindings': []
      })
    }
  )

  it('stays open and persists nothing when the combo became occupied after the dialog offered Save', async () => {
    const settingStore = useSettingStore()
    const store = useKeybindingStore()
    const holder = new KeybindingImpl({
      commandId: 'test.holder',
      combo: ctrlK
    })
    store.addDefaultKeybinding(holder)
    renderFooter(null)

    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(store.getKeybinding(holder.combo)).toEqual(holder)
    expect(settingStore.setMany).not.toHaveBeenCalled()
    expect(useDialogStore().closeDialog).not.toHaveBeenCalled()
  })
})
