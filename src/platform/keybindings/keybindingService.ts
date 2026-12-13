import { reportError } from '@comfyorg/telemetry/reportError'

import { isCloud } from '@/platform/distribution/types'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { useDialogStore } from '@/stores/dialogStore'
import { isModalOpen } from '@/utils/modalUtil'

import { CORE_KEYBINDINGS } from './defaults'
import { consultEscapeOverride } from './escapeOverride'
import { createKeybindingResolver } from './keybindingResolver'
import type { KeyComboImpl } from '@comfyorg/keybindings/keyCombo'
import { KeybindingImpl } from '@comfyorg/keybindings/keybinding'
import { useKeybindingStore } from '@comfyorg/keybindings/keybindingStore'
import { zKeybinding } from '@comfyorg/keybindings/types'

const QUEUE_COMMANDS = new Set([
  'Comfy.QueuePrompt',
  'Comfy.QueuePromptFront',
  'Comfy.QueueSelectedOutputNodes'
])

function closeLegacyModals() {
  for (const modal of document.querySelectorAll<HTMLElement>('.comfy-modal')) {
    if (window.getComputedStyle(modal).getPropertyValue('display') !== 'none') {
      modal.style.display = 'none'
      break
    }
  }
  for (const dialog of document.querySelectorAll('dialog')) dialog.close()
}

function readSavedBindings(saved: unknown[]) {
  const valid = saved.flatMap((entry) => {
    const parsed = zKeybinding.safeParse(entry)
    return parsed.success ? [parsed.data] : []
  })
  return {
    bindings: valid
      .filter((binding) => !isExcludedFromDistribution(binding))
      .map((binding) => new KeybindingImpl(binding)),
    invalidCount: saved.length - valid.length
  }
}

function reportDegradedRestore(
  message: string,
  context: Record<string, unknown>
) {
  reportError(new Error(message), {
    errorType: 'failure_restoring_user_keybindings',
    surface: 'platform',
    tags: { outcome: 'degraded' },
    context
  })
}

function isExcludedFromDistribution(keybinding: { commandId: string }) {
  return (
    isCloud &&
    keybinding.commandId === 'Workspace.ToggleBottomPanelTab.logs-terminal'
  )
}

export function useKeybindingService() {
  const keybindingStore = useKeybindingStore()
  const commandStore = useCommandStore()
  const settingStore = useSettingStore()
  const dialogStore = useDialogStore()

  function getExecutableKeybinding(keyCombo: KeyComboImpl) {
    const keybinding = keybindingStore.getKeybinding(keyCombo)
    return keybinding && commandStore.isRegistered(keybinding.commandId)
      ? keybinding
      : undefined
  }

  const { captureKeydown, takeKeydown } = createKeybindingResolver(
    getExecutableKeybinding,
    () => isModalOpen(dialogStore.dialogStack.length)
  )

  function executeCanvasKeybinding(event: KeyboardEvent): boolean {
    const action = takeKeydown(event, 'canvas')
    if (typeof action === 'string') return false

    void commandStore.execute(action.commandId)
    event.preventDefault()
    event.stopImmediatePropagation()
    return true
  }

  async function keybindHandler(event: KeyboardEvent) {
    const action = takeKeydown(event, 'window')
    if (action === 'pass') return
    if (action === 'close-legacy-modal') {
      closeLegacyModals()
      return
    }
    if (action === 'prevent') {
      event.preventDefault()
      return
    }
    if (event.key === 'Escape' && consultEscapeOverride(event)) {
      if (!event.defaultPrevented) event.preventDefault()
      return
    }

    event.preventDefault()
    if (QUEUE_COMMANDS.has(action.commandId)) {
      await commandStore.execute(action.commandId, {
        metadata: { trigger_source: 'keybinding' }
      })
    } else {
      await commandStore.execute(action.commandId)
    }
  }

  function registerCoreKeybindings() {
    for (const keybinding of CORE_KEYBINDINGS) {
      if (isExcludedFromDistribution(keybinding)) continue
      keybindingStore.addDefaultKeybinding(new KeybindingImpl(keybinding))
    }
  }

  function registerUserKeybindings() {
    const unset = readSavedBindings(
      settingStore.get('Comfy.Keybinding.UnsetBindings')
    )
    const added = readSavedBindings(
      settingStore.get('Comfy.Keybinding.NewBindings')
    )
    const conflicts = keybindingStore.restoreSavedChoices({
      unsetBindings: unset.bindings,
      newBindings: added.bindings
    })

    const invalidCount = unset.invalidCount + added.invalidCount
    if (invalidCount > 0) {
      reportDegradedRestore('Saved keybindings contain malformed entries', {
        invalidCount
      })
    }
    const conflict = conflicts.at(0)
    if (conflict) {
      reportDegradedRestore('Saved keybindings claim the same key combo', {
        combo: conflict.incoming.combo.serialize(),
        existingCommandId: conflict.existing.commandId,
        incomingCommandId: conflict.incoming.commandId,
        conflictCount: conflicts.length
      })
    }
  }

  async function persistUserKeybindings() {
    await settingStore.setMany({
      'Comfy.Keybinding.NewBindings': keybindingStore.getUserKeybindingValues(),
      'Comfy.Keybinding.UnsetBindings':
        keybindingStore.getUserUnsetKeybindingValues()
    })
  }

  return {
    captureKeydown,
    executeCanvasKeybinding,
    keybindHandler,
    registerCoreKeybindings,
    registerUserKeybindings,
    persistUserKeybindings
  }
}
