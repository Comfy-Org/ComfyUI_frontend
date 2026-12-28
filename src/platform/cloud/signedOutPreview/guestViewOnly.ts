import type { LGraphCanvas } from '@comfyorg/litegraph/litegraph'

import { blockForSignUp } from '@/platform/cloud/signedOutPreview/signUpGate'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { useApp } from '@/scripts/appInstance'
import { historyShortcut } from '@/scripts/changeTracker'

const VIEW_COMMANDS = new Set([
  'Comfy.Canvas.ZoomIn',
  'Comfy.Canvas.ZoomOut',
  'Comfy.Canvas.FitView',
  'Comfy.Canvas.ToggleMinimap',
  'Comfy.Canvas.ToggleLinkVisibility',
])

const VIEW_CONTROLS = [
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[data-testid="signed-out-preview-banner"]',
  '[data-testid="minimap-container"]',
  '[data-testid="fit-view-button"]',
  '[data-testid^="zoom-"]',
  '[data-testid="toggle-minimap-button"]',
  '[data-testid="toggle-link-visibility-button"]',
  '[data-reka-toast-viewport]',
].join(',')

const GRAPH_ITEMS = '[data-node-id], .dom-widget'

const CONTROLS = [
  'button',
  'a[href]',
  'input',
  'textarea',
  'select',
  'label',
  'summary',
  '[contenteditable=""]',
  '[contenteditable="true"]',
  ...[
    'button',
    'tab',
    'menuitem',
    'combobox',
    'switch',
    'checkbox',
    'option',
    'slider',
    'spinbutton',
    'link',
    'textbox',
  ].map((role) => `[role="${role}"]`),
].join(',')

const EDITABLE =
  'input, textarea, select, [contenteditable=""], [contenteditable="true"]'
const FOCUS_KEYS = new Set(['Tab', 'Shift', 'Escape'])
const TAP_SLOP_PX = 10
const TAP_MS = 600
const DOUBLE_TAP_MS = 400
const SWALLOW_MS = 1000

type Verdict = 'allow' | 'block' | 'block-if-tap'

interface PointerStart {
  id: number
  x: number
  y: number
  time: number
}

function elementOf(target: EventTarget | null): Element | null {
  return target instanceof Element ? target : null
}

function isViewControl(element: Element | null): boolean {
  return !element || element.closest(VIEW_CONTROLS) !== null
}

function isControlOrGraphItem(element: Element | null): boolean {
  return element?.closest(`${CONTROLS},${GRAPH_ITEMS}`) != null
}

function looksClickable(element: Element): boolean {
  return (
    element.closest(CONTROLS) !== null ||
    getComputedStyle(element).cursor === 'pointer'
  )
}

function near(a: PointerStart, b: PointerStart, slop: number): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) <= slop
}

function isOverNode(event: PointerEvent, canvas: LGraphCanvas): boolean {
  const [x, y] = canvas.convertEventToCanvasOffset(event)
  return canvas.graph?.getNodeOnPos(x, y) != null
}

function graphItemVerdict(event: PointerEvent, element: Element): Verdict {
  return event.pointerType === 'mouse' || looksClickable(element)
    ? 'block'
    : 'block-if-tap'
}

function primaryPressVerdict(
  event: PointerEvent,
  element: Element,
  canvas: LGraphCanvas,
): Verdict {
  const onCanvas = element === canvas.canvas
  if (element.closest(GRAPH_ITEMS) || (onCanvas && isOverNode(event, canvas)))
    return graphItemVerdict(event, element)
  if (onCanvas) return 'allow'
  return looksClickable(element) ? 'block' : 'allow'
}

function verdictFor(event: PointerEvent, canvas: LGraphCanvas): Verdict {
  const element = elementOf(event.target)
  if (!element || isViewControl(element) || event.button === 1) return 'allow'
  if (event.button !== 0) return 'block'
  return primaryPressVerdict(event, element, canvas)
}

function listen<K extends keyof WindowEventMap>(
  type: K,
  listener: (event: WindowEventMap[K]) => void,
): () => void {
  window.addEventListener(type, listener, true)
  return () => window.removeEventListener(type, listener, true)
}

function swallow(event: Event) {
  event.preventDefault()
  event.stopImmediatePropagation()
}

let uninstall: (() => void) | undefined

export function installGuestViewOnly(): () => void {
  const { canvas } = useApp()
  canvas.read_only = true
  if (uninstall) return uninstall
  const commandStore = useCommandStore()
  commandStore.setCommandGate((commandId) => {
    if (VIEW_COMMANDS.has(commandId)) return true
    blockForSignUp()
    return false
  })

  let swallowUntil = 0
  let tapStart: PointerStart | null = null
  let canvasPress: PointerStart | null = null
  let lastCanvasTap: PointerStart | null = null

  const block = (event: Event) => {
    swallow(event)
    swallowUntil = event.timeStamp + SWALLOW_MS
    tapStart = null
    blockForSignUp()
  }

  const onPointerDown = (event: PointerEvent) => {
    const start = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      time: event.timeStamp,
    }
    const verdict = verdictFor(event, canvas)
    if (verdict === 'block') return block(event)
    tapStart = verdict === 'block-if-tap' ? start : null
    if (event.target !== canvas.canvas || event.button !== 0) return
    const doubleTap =
      lastCanvasTap !== null &&
      start.time - lastCanvasTap.time < DOUBLE_TAP_MS &&
      near(start, lastCanvasTap, TAP_SLOP_PX)
    lastCanvasTap = null
    canvasPress = doubleTap ? null : start
    if (doubleTap) block(event)
  }

  const rememberCanvasTap = (end: PointerStart) => {
    const press = canvasPress
    canvasPress = null
    lastCanvasTap =
      press?.id === end.id && near(press, end, TAP_SLOP_PX) ? end : null
  }

  const onPointerUp = (event: PointerEvent) => {
    const start = tapStart
    tapStart = null
    const end = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      time: event.timeStamp,
    }
    rememberCanvasTap(end)
    if (
      start?.id === event.pointerId &&
      end.time - start.time < TAP_MS &&
      near(start, end, TAP_SLOP_PX)
    )
      return block(event)
    swallowFollowUp(event)
  }

  const swallowFollowUp = (event: Event) => {
    if (
      event.timeStamp < swallowUntil &&
      !isViewControl(elementOf(event.target))
    )
      swallow(event)
  }

  const onContextMenu = (event: Event) => {
    if (!isViewControl(elementOf(event.target))) block(event)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    const element = elementOf(event.target)
    if (isViewControl(element) || FOCUS_KEYS.has(event.key)) return
    if (
      element?.closest(EDITABLE) ||
      historyShortcut(event) ||
      isControlOrGraphItem(element)
    )
      block(event)
  }

  const onKeyUp = (event: KeyboardEvent) => {
    const element = elementOf(event.target)
    if (!isViewControl(element) && isControlOrGraphItem(element)) swallow(event)
  }

  const onClick = (event: MouseEvent) => {
    const element = elementOf(event.target)
    if (
      event.detail === 0 &&
      !isViewControl(element) &&
      isControlOrGraphItem(element)
    )
      return swallow(event)
    swallowFollowUp(event)
  }

  const onPaste = (event: Event) => {
    if (!isViewControl(elementOf(event.target))) block(event)
  }

  const onDragOver = (event: DragEvent) => {
    if (event.dataTransfer?.types.includes('Files')) swallow(event)
  }

  const stops = [
    listen('pointerdown', onPointerDown),
    listen('pointerup', onPointerUp),
    listen('mousedown', swallowFollowUp),
    listen('mouseup', swallowFollowUp),
    listen('click', onClick),
    listen('dblclick', swallowFollowUp),
    listen('contextmenu', onContextMenu),
    listen('keydown', onKeyDown),
    listen('keyup', onKeyUp),
    listen('paste', onPaste),
    listen('dragover', onDragOver),
    listen('drop', block),
  ]
  uninstall = () => {
    for (const stop of stops) stop()
    commandStore.setCommandGate(() => true)
    canvas.read_only = false
    uninstall = undefined
  }
  return uninstall
}
