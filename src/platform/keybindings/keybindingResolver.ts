import { KeyComboImpl } from '@comfyorg/keybindings/keyCombo'
import { keybindingScope } from '@comfyorg/keybindings/keybindingStore'
import type { KeybindingCandidate } from '@comfyorg/keybindings/keybindingStore'

type Resolution =
  | 'pass'
  | 'prevent'
  | 'close-legacy-modal'
  | { commandId: string; runOnCanvas: boolean }

type Lookup = (combo: KeyComboImpl) => readonly KeybindingCandidate[]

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

function focusPath(event: KeyboardEvent): EventTarget[] {
  const path = event.composedPath()
  if (path.length > 1) return path
  const target = path[0] ?? event.target
  if (!(target instanceof Node)) return path

  const ancestors: EventTarget[] = []
  for (let node: Node | null = target; node; node = node.parentNode) {
    ancestors.push(node)
  }
  return ancestors
}

function focusedBinding(
  candidates: readonly KeybindingCandidate[],
  path: EventTarget[]
) {
  let nearestDefault: KeybindingCandidate | undefined
  for (const element of path) {
    if (!(element instanceof Element) || !element.id) continue
    if (element.id === 'graph-canvas-container' && !isCanvasKeyTarget(path[0]))
      continue

    const match = candidates.find(
      (candidate) => keybindingScope(candidate.targetElementId) === element.id
    )
    if (match?.source === 'user') return match
    nearestDefault ??= match
  }

  const global = candidates.find((candidate) => !candidate.targetElementId)
  if (global?.source === 'user') return global
  return nearestDefault ?? global
}

function resolveKeydown(
  event: KeyboardEvent,
  lookup: Lookup,
  isRegistered: (commandId: string) => boolean
): Resolution {
  if (event.type !== 'keydown' || event.isComposing || event.keyCode === 229) {
    return 'pass'
  }
  const combo = KeyComboImpl.fromEvent(event)
  if (combo.isModifier) return 'pass'

  const path = focusPath(event)
  if (targetOwnsKey(path[0], combo)) return 'pass'

  const candidates = lookup(combo)
  const winner = candidates.length
    ? focusedBinding(candidates, path)
    : undefined
  if (!winner) {
    return event.key === 'Escape' && !combo.ctrl && !combo.alt
      ? 'close-legacy-modal'
      : 'pass'
  }

  if (!isRegistered(winner.binding.commandId)) return 'pass'
  if (
    keybindingScope(winner.coreTarget) === 'graph-canvas-container' &&
    !isCanvasKeyTarget(path[0])
  )
    return 'pass'
  const runOnCanvas = winner.targetElementId === 'graph-canvas-container'
  if (runOnCanvas && event.repeat) return 'prevent'
  return { commandId: winner.binding.commandId, runOnCanvas }
}

export function createKeybindingResolver(
  lookup: Lookup,
  isRegistered: (commandId: string) => boolean,
  modalOpen: () => boolean
) {
  function guardModal(event: KeyboardEvent, action: Resolution): Resolution {
    if (typeof action === 'string' || !modalOpen()) return action
    return event.ctrlKey || event.metaKey ? 'prevent' : 'pass'
  }

  function captureKeydown(event: KeyboardEvent) {
    const action = guardModal(
      event,
      resolveKeydown(event, lookup, isRegistered)
    )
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
