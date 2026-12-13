import { KeyComboImpl } from '@comfyorg/keybindings/keyCombo'
import type { KeybindingImpl } from '@comfyorg/keybindings/keybinding'

type Resolution =
  | 'pass'
  | 'prevent'
  | 'close-legacy-modal'
  | { commandId: string; runOnCanvas: boolean }

type Lookup = (combo: KeyComboImpl) => KeybindingImpl | undefined

const resolutions = new WeakMap<KeyboardEvent, Resolution>()

function isTextEditor(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target.matches('input, textarea, span.property_value'))
  )
}

export function isCanvasKeyTarget(target: EventTarget | null) {
  if (!(target instanceof Element)) return true
  return (
    !isTextEditor(target) && !target.closest('select, button, video, audio')
  )
}

function targetOwnsKey(target: EventTarget | null, combo: KeyComboImpl) {
  if (isTextEditor(target) && combo.isReservedByTextInput) return true
  return (
    combo.key === 'Escape' &&
    target instanceof Element &&
    target.closest('[role="menu"], [role="menubar"], [role="dialog"]') !== null
  )
}

function matchesTarget(target: EventTarget | null, id?: string) {
  if (!id) return true
  const rootId = id === 'graph-canvas' ? 'graph-canvas-container' : id
  if (rootId === 'graph-canvas-container' && !isCanvasKeyTarget(target)) {
    return false
  }
  return (
    target instanceof Node && document.getElementById(rootId)?.contains(target)
  )
}

function resolveKeydown(event: KeyboardEvent, lookup: Lookup): Resolution {
  if (event.type !== 'keydown' || event.isComposing || event.keyCode === 229) {
    return 'pass'
  }
  const combo = KeyComboImpl.fromEvent(event)
  if (combo.isModifier) return 'pass'

  const target = event.composedPath()[0] ?? event.target
  if (targetOwnsKey(target, combo)) return 'pass'

  const binding = lookup(combo)
  if (!binding) {
    return event.key === 'Escape' && !combo.ctrl && !combo.alt
      ? 'close-legacy-modal'
      : 'pass'
  }

  if (!matchesTarget(target, binding.targetElementId)) return 'pass'
  const runOnCanvas = binding.targetElementId === 'graph-canvas-container'
  if (runOnCanvas && event.repeat) return 'prevent'
  return { commandId: binding.commandId, runOnCanvas }
}

export function createKeybindingResolver(
  lookup: Lookup,
  modalOpen: () => boolean
) {
  function guardModal(event: KeyboardEvent, action: Resolution): Resolution {
    if (typeof action === 'string' || !modalOpen()) return action
    return event.ctrlKey || event.metaKey ? 'prevent' : 'pass'
  }

  function captureKeydown(event: KeyboardEvent) {
    const action = guardModal(event, resolveKeydown(event, lookup))
    resolutions.set(event, action)
    return action
  }

  function takeKeydown(
    event: KeyboardEvent,
    phase: 'canvas' | 'window'
  ): Resolution {
    const captured = resolutions.get(event)
    const action = captured ?? captureKeydown(event)
    if (
      phase === 'canvas' &&
      (typeof action === 'string' || !action.runOnCanvas)
    ) {
      return 'pass'
    }

    resolutions.set(event, 'pass')
    return captured ? guardModal(event, action) : action
  }

  return { captureKeydown, takeKeydown }
}
