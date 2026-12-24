import { KeybindingImpl } from '@comfyorg/keybindings/keybinding'
import { useKeybindingStore } from '@comfyorg/keybindings/keybindingStore'
import { KeyComboImpl } from '@comfyorg/keybindings/keyCombo'
import { zKeybinding } from '@comfyorg/keybindings/types'
import { reportError } from '@comfyorg/telemetry/reportError'

import { isCloud } from '@/platform/distribution/types'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useDialogStore } from '@/stores/dialogStore'
import { isModalOpen, openModalSource } from '@/utils/modalUtil'
import type { ModalSource } from '@/utils/modalUtil'

import { CORE_KEYBINDINGS } from './defaults'
import { consultEscapeOverride } from './escapeOverride'

/**
 * Safari autofill and password managers dispatch synthetic `keydown` events
 * with no `key`. They are not shortcuts, and a key combo cannot be built from
 * them.
 */
function hasKey(event: KeyboardEvent): boolean {
  return typeof event.key === 'string' && event.key !== ''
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
    invalidCount: saved.length - valid.length,
  }
}

function reportDegradedRestore(
  message: string,
  context: Record<string, unknown>,
) {
  reportError(new Error(message), {
    errorType: 'failure_restoring_user_keybindings',
    surface: 'platform',
    tags: { outcome: 'degraded' },
    context,
  })
}

const SAVE_COMMAND_IDS = new Set([
  'Comfy.SaveWorkflow',
  'Comfy.SaveWorkflowAs',
  'Comfy.ExportWorkflow',
])

const GENERATED_DIALOG_KEY = /^dialog-[a-z0-9]+$/

function toDialogKeyTag(key: string) {
  if (GENERATED_DIALOG_KEY.test(key)) return 'generated'
  if (key.startsWith('extension-')) return 'extension'
  return 'other'
}

function reportBlockedSave(
  commandId: string,
  source: ModalSource,
  dialogKey: string | undefined,
) {
  reportError(new Error('Save shortcut blocked by an open modal'), {
    errorType: 'keybinding_blocked_by_modal',
    surface: 'workspace',
    level: 'warning',
    sentryMode: 'never',
    logToConsole: false,
    tags: {
      command_id: commandId,
      modal_source: source,
      ...(dialogKey && { dialog_key: toDialogKeyTag(dialogKey) }),
    },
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
  const reportedBlockedSaves = new Set<string>()

  function reportBlockedSaveOnce(
    event: KeyboardEvent,
    commandId: string,
    source: ModalSource,
  ) {
    if (event.repeat || !SAVE_COMMAND_IDS.has(commandId)) return
    const key = `${commandId}:${source}`
    if (reportedBlockedSaves.has(key)) return
    reportedBlockedSaves.add(key)
    reportBlockedSave(
      commandId,
      source,
      source === 'managed_dialog' ? dialogStore.dialogStack[0]?.key : undefined,
    )
  }

  function getExecutableKeybinding(keyCombo: KeyComboImpl) {
    const keybinding = keybindingStore.getKeybinding(keyCombo)
    return keybinding && commandStore.isRegistered(keybinding.commandId)
      ? keybinding
      : undefined
  }

  function executeCanvasKeybinding(event: KeyboardEvent): boolean {
    if (event.type !== 'keydown' || event.repeat || !hasKey(event)) return false
    if (isModalOpen(dialogStore.dialogStack.length)) return false

    const keybinding = getExecutableKeybinding(KeyComboImpl.fromEvent(event))
    if (keybinding?.targetElementId !== 'graph-canvas-container') return false

    void commandStore.execute(keybinding.commandId)
    event.preventDefault()
    event.stopImmediatePropagation()
    return true
  }

  async function keybindHandler(event: KeyboardEvent) {
    if (!hasKey(event)) return

    const keyCombo = KeyComboImpl.fromEvent(event)
    if (keyCombo.isModifier) {
      return
    }

    const target = event.composedPath()[0] as HTMLElement
    if (
      event.key === 'Escape' &&
      target instanceof Element &&
      target.closest('[role="menu"], [role="menubar"], [role="dialog"]')
    ) {
      return
    }

    if (
      keyCombo.isReservedByTextInput &&
      (target.tagName === 'TEXTAREA' ||
        target.tagName === 'INPUT' ||
        target.contentEditable === 'true' ||
        (target.tagName === 'SPAN' &&
          target.classList.contains('property_value')))
    ) {
      return
    }

    const keybinding = getExecutableKeybinding(keyCombo)
    if (keybinding) {
      const targetElementId =
        keybinding.targetElementId === 'graph-canvas'
          ? 'graph-canvas-container'
          : keybinding.targetElementId
      if (targetElementId) {
        const container = document.getElementById(targetElementId)
        if (!container?.contains(target)) {
          return
        }
      }
      const modalSource = openModalSource(dialogStore.dialogStack.length)
      if (modalSource) {
        if (keyCombo.ctrl) {
          event.preventDefault()
        }
        reportBlockedSaveOnce(event, keybinding.commandId, modalSource)
        return
      }

      if (event.key === 'Escape' && consultEscapeOverride(event)) {
        if (!event.defaultPrevented) event.preventDefault()
        return
      }

      event.preventDefault()
      if (
        event.repeat &&
        keybinding.targetElementId === 'graph-canvas-container'
      ) {
        return
      }
      const runCommandIds = new Set([
        'Comfy.QueuePrompt',
        'Comfy.QueuePromptFront',
        'Comfy.QueueSelectedOutputNodes',
      ])
      if (runCommandIds.has(keybinding.commandId)) {
        await commandStore.execute(keybinding.commandId, {
          metadata: {
            trigger_source: 'keybinding',
          },
        })
      } else {
        await commandStore.execute(keybinding.commandId)
      }
      return
    }

    if (event.ctrlKey || event.altKey || event.metaKey) {
      return
    }

    if (event.key === 'Escape') {
      const modals = document.querySelectorAll<HTMLElement>('.comfy-modal')
      for (const modal of modals) {
        const modalDisplay = window
          .getComputedStyle(modal)
          .getPropertyValue('display')

        if (modalDisplay !== 'none') {
          modal.style.display = 'none'
          break
        }
      }

      for (const d of document.querySelectorAll('dialog')) d.close()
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
      settingStore.get('Comfy.Keybinding.UnsetBindings'),
    )
    const added = readSavedBindings(
      settingStore.get('Comfy.Keybinding.NewBindings'),
    )
    const conflicts = keybindingStore.restoreSavedChoices({
      unsetBindings: unset.bindings,
      newBindings: added.bindings,
    })

    const invalidCount = unset.invalidCount + added.invalidCount
    if (invalidCount > 0) {
      reportDegradedRestore('Saved keybindings contain malformed entries', {
        invalidCount,
      })
    }
    const conflict = conflicts.at(0)
    if (conflict) {
      reportDegradedRestore('Saved keybindings claim the same key combo', {
        combo: conflict.incoming.combo.serialize(),
        existingCommandId: conflict.existing.commandId,
        incomingCommandId: conflict.incoming.commandId,
        conflictCount: conflicts.length,
      })
    }
  }

  async function persistUserKeybindings() {
    await settingStore.setMany({
      'Comfy.Keybinding.NewBindings': keybindingStore.getUserKeybindingValues(),
      'Comfy.Keybinding.UnsetBindings':
        keybindingStore.getUserUnsetKeybindingValues(),
    })
  }

  return {
    executeCanvasKeybinding,
    keybindHandler,
    registerCoreKeybindings,
    registerUserKeybindings,
    persistUserKeybindings,
  }
}
