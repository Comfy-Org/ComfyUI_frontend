import { describe, expect, it } from 'vitest'

import { KeybindingImpl } from '@comfyorg/keybindings/keybinding'
import { useKeybindingStore } from '@comfyorg/keybindings/keybindingStore'

function binding(commandId: string, targetElementId?: string, key = 'r') {
  return new KeybindingImpl({ commandId, combo: { key }, targetElementId })
}

describe('keybindings in multiple scopes', () => {
  it.for(['core', 'extension'] as const)(
    'keeps the first extension in the canvas scope with %s registered first',
    (first) => {
      const store = useKeybindingStore()
      const core = binding('core', 'graph-canvas-container')
      const extension = binding('extension', 'graph-canvas')
      const global = binding('refresh')
      store.addDefaultKeybinding(global, 'core')
      if (first === 'core') store.addDefaultKeybinding(core, 'core')
      store.addDefaultKeybinding(extension, 'extension')
      if (first === 'extension') store.addDefaultKeybinding(core, 'core')
      const later = store.addDefaultKeybinding(
        binding('later', 'graph-canvas-container')
      )

      expect(later).toMatchObject({
        ok: false,
        conflict: { existing: extension }
      })
      expect(store.getDefaultTarget('later')).toBe('graph-canvas-container')
      expect(store.getDefaultTarget('core')).toBe('graph-canvas-container')
      expect(store.getKeybindingByCommandId('core')).toBeUndefined()
      expect(store.getKeybindingByCommandId('extension')).toEqual(extension)
      expect(
        store.getKeybindingInScope(core.combo, 'graph-canvas-container')
      ).toEqual(extension)
      expect(store.getKeybindingInScope(global.combo)).toEqual(global)
      expect(store.isCurrentPresetModified).toBe(false)
    }
  )

  it('lets a user replace one scope, then remove or reset it without changing its sibling', () => {
    const store = useKeybindingStore()
    const left = binding('left.reset', 'left')
    const right = binding('right.reset', 'right')
    const custom = binding('right.rotate', 'right')
    store.addDefaultKeybinding(left)
    store.addDefaultKeybinding(right)
    const result = store.addUserKeybinding(custom)
    expect(result).toMatchObject({ ok: false, conflict: { existing: right } })

    store.addUserKeybinding(custom, { replaceConflicts: true })
    expect(store.getUserUnsetKeybindingValues()).toEqual([right])
    expect(store.getKeybindingByCommandId(left.commandId)).toEqual(left)
    expect(store.getKeybindingByCommandId(right.commandId)).toBeUndefined()
    expect(store.resetKeybindingForCommand(right.commandId)).toMatchObject({
      ok: false
    })

    store.unsetKeybinding(custom)
    expect(store.keybindings).toEqual([left])
    expect(store.resetKeybindingForCommand(right.commandId)).toEqual({
      ok: true,
      changed: true
    })
    expect(store.keybindings).toEqual([left, right])
    expect(store.isCurrentPresetModified).toBe(false)
  })

  it('restores a preset before panel registration and preserves separate removals on reload', () => {
    const store = useKeybindingStore()
    const left = binding('left.reset', 'left')
    const right = binding('right.reset', 'right')
    const leftEdit = binding(left.commandId, 'left', 'F9')
    const rightEdit = binding(right.commandId, 'right', 'F9')
    const saved = {
      newBindings: [leftEdit, rightEdit],
      unsetBindings: [left, right]
    }
    expect(store.applySavedChoices(saved).ok).toBe(true)
    store.addDefaultKeybinding(right)
    store.addDefaultKeybinding(left)
    expect(store.keybindings).toEqual([leftEdit, rightEdit])
    const savedAgain = {
      newBindings: store.getUserKeybindingValues(),
      unsetBindings: store.getUserUnsetKeybindingValues()
    }
    expect(savedAgain).toEqual(saved)
    store.resetAllKeybindings()
    expect(store.restoreSavedChoices(savedAgain)).toEqual([])
    expect(store.getKeybindingInScope(leftEdit.combo, 'left')).toEqual(leftEdit)
    expect(store.getKeybindingInScope(leftEdit.combo, 'right')).toEqual(
      rightEdit
    )
    expect(store.getKeybindingCandidates(right.combo)).toHaveLength(0)
  })

  it('rejects a preset with two assignments to one canvas key, including the legacy target', () => {
    const store = useKeybindingStore()
    const left = binding('left.reset', 'left')
    const first = binding('one', 'graph-canvas')
    const other = binding('two', 'graph-canvas-container', 'R')
    store.addUserKeybinding(left)
    expect(
      store.applySavedChoices({
        newBindings: [first, other],
        unsetBindings: []
      })
    ).toMatchObject({
      ok: false,
      conflict: { existing: first, incoming: other }
    })
    expect(store.keybindings).toEqual([left])
  })

  it('keeps a disabled default suppressed across a late extension and a reload', () => {
    const store = useKeybindingStore()
    const core = binding('core')
    const extension = binding('extension')
    store.addDefaultKeybinding(core, 'core')
    store.unsetKeybinding(core)
    store.addDefaultKeybinding(extension)
    expect(store.keybindings).toEqual([extension])
    store.unsetKeybinding(extension)
    expect(store.keybindings).toEqual([])
    expect(store.getUserUnsetKeybindingValues()).toEqual([core, extension])
    store.restoreSavedChoices({
      newBindings: [],
      unsetBindings: [core, extension]
    })
    expect(store.keybindings).toEqual([])
    store.resetKeybindingForCommand('extension')
    expect(store.getUserUnsetKeybindingValues()).toEqual([core])
    expect(store.keybindings).toEqual([extension])
  })
})
