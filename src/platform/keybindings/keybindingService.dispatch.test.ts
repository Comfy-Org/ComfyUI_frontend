import { beforeEach, describe, expect, it, vi } from 'vitest'

import { KeybindingImpl } from '@comfyorg/keybindings/keybinding'
import { useKeybindingStore } from '@comfyorg/keybindings/keybindingStore'
import { registerCoreKeybindingCommands } from '@/platform/keybindings/__fixtures__/registerCoreKeybindingCommands'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { useKeybindingService } from '@/platform/keybindings/keybindingService'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useDialogStore } from '@/stores/dialogStore'

function press(target: Element, key: string, options: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    composed: true,
    ...options
  })
  target.dispatchEvent(event)
  return event
}

describe('one command per keydown across canvas and window', () => {
  let root: HTMLElement
  let canvas: HTMLCanvasElement
  let signal: AbortSignal

  beforeEach(() => {
    vi.mocked(useSettingStore().get).mockImplementation(() => [])
    useDialogStore().dialogStack = []
    useCommandStore().execute = vi.fn()
    registerCoreKeybindingCommands()
    const service = useKeybindingService()
    service.registerCoreKeybindings()

    const container = document.createElement('div')
    container.id = 'graph-canvas-container'
    canvas = document.createElement('canvas')
    container.append(canvas)
    document.body.append(container)
    const listeners = new AbortController()
    root = container
    signal = listeners.signal
    window.addEventListener('keydown', service.captureKeydown, {
      capture: true,
      signal
    })
    canvas.addEventListener(
      'keydown',
      (event) => useKeybindingService().executeCanvasKeybinding(event),
      { capture: true, signal }
    )
    window.addEventListener('keydown', service.keybindHandler, { signal })

    return () => {
      listeners.abort()
      container.remove()
    }
  })

  it('keeps the original command when a node changes the binding mid-dispatch', () => {
    canvas.addEventListener(
      'keydown',
      () => {
        useKeybindingStore().addUserKeybinding(
          new KeybindingImpl({
            combo: { key: 'w' },
            commandId: 'Comfy.SaveWorkflow'
          }),
          { replaceConflicts: true }
        )
      },
      { once: true }
    )

    press(canvas, 'w')
    expect(useCommandStore().execute).toHaveBeenCalledExactlyOnceWith(
      'Workspace.ToggleSidebarTab.workflows'
    )

    press(canvas, 'w')
    expect(useCommandStore().execute).toHaveBeenLastCalledWith(
      'Comfy.SaveWorkflow'
    )
  })

  it('does not run a new shortcut on the keydown that registered it', () => {
    canvas.addEventListener(
      'keydown',
      () => {
        useKeybindingStore().addUserKeybinding(
          new KeybindingImpl({
            combo: { key: 'F9' },
            commandId: 'Comfy.SaveWorkflow'
          })
        )
      },
      { once: true }
    )

    expect(press(canvas, 'F9').defaultPrevented).toBe(false)
    expect(useCommandStore().execute).not.toHaveBeenCalled()

    press(canvas, 'F9')
    expect(useCommandStore().execute).toHaveBeenCalledExactlyOnceWith(
      'Comfy.SaveWorkflow'
    )
  })

  it('does not run the same command twice when a wrapper forwards the event again', async () => {
    const event = press(canvas, 'Delete')
    await useKeybindingService().keybindHandler(event)

    expect(useCommandStore().execute).toHaveBeenCalledExactlyOnceWith(
      'Comfy.Canvas.DeleteSelectedItems'
    )
  })

  it('does not redirect a key to the graph when the focused dialog closes', () => {
    const dialog = document.createElement('dialog')
    root.append(dialog)
    dialog.showModal()
    dialog.addEventListener('keydown', () => dialog.close())

    press(dialog, 'w')

    expect(dialog.open).toBe(false)
    expect(useCommandStore().execute).not.toHaveBeenCalled()
  })

  it('does not run a background shortcut if a node opens a modal', () => {
    const dialog = document.createElement('dialog')
    root.append(dialog)
    canvas.addEventListener('keydown', () => dialog.showModal())

    press(canvas, 'w')

    expect(dialog.open).toBe(true)
    expect(useCommandStore().execute).not.toHaveBeenCalled()
  })

  it('keeps native editing ownership if the editor disappears on the keydown', () => {
    const editor = document.createElement('div')
    editor.contentEditable = 'true'
    const child = document.createElement('span')
    editor.append(child)
    root.append(editor)
    editor.addEventListener('keydown', () => editor.replaceChildren())

    press(child, 'w')

    expect(child.isConnected).toBe(false)
    expect(useCommandStore().execute).not.toHaveBeenCalled()
  })

  it('lets an extension stop a global shortcut before it reaches the window', () => {
    canvas.addEventListener('keydown', (event) => event.stopPropagation())

    expect(press(canvas, 'w').defaultPrevented).toBe(false)
    expect(useCommandStore().execute).not.toHaveBeenCalled()
  })

  it('still deletes selected nodes when an extension handles its own selection and forwards Delete', () => {
    document.addEventListener('keydown', (event) => event.preventDefault(), {
      capture: true,
      signal
    })

    press(canvas, 'Delete')
    expect(useCommandStore().execute).toHaveBeenCalledExactlyOnceWith(
      'Comfy.Canvas.DeleteSelectedItems'
    )
  })

  it('runs a legacy graph-canvas binding after the node sees the key', () => {
    const seen: string[] = []
    useCommandStore().execute = vi.fn(async (id) => {
      seen.push(id)
    })
    canvas.addEventListener('keydown', () => seen.push('node'))

    press(canvas, '=', { altKey: true })
    expect(seen).toEqual(['node', 'Comfy.Canvas.ZoomIn'])
  })

  it('preserves keyboard attribution on queue commands', () => {
    press(canvas, 'Enter', { ctrlKey: true })
    expect(useCommandStore().execute).toHaveBeenCalledExactlyOnceWith(
      'Comfy.QueuePrompt',
      { metadata: { trigger_source: 'keybinding' } }
    )
  })

  it.for(['input', 'textarea', 'select', 'button', 'video', 'audio'])(
    'protects a nested %s from modified graph actions',
    (tag) => {
      const field = document.createElement(tag)
      root.append(field)

      const bypass = press(field, 'b', { ctrlKey: true })
      const zoom = press(field, '=', { altKey: true })

      expect(bypass.defaultPrevented).toBe(false)
      expect(zoom.defaultPrevented).toBe(false)
      expect(useCommandStore().execute).not.toHaveBeenCalled()
    }
  )

  it('respects editing inside a child of a rich text field', () => {
    const editor = document.createElement('div')
    editor.contentEditable = 'true'
    const child = document.createElement('span')
    editor.append(child)
    root.append(editor)

    expect(press(child, 'w').defaultPrevented).toBe(false)
    expect(press(child, 'b', { metaKey: true }).defaultPrevented).toBe(false)
    expect(useCommandStore().execute).not.toHaveBeenCalled()
  })

  it('leaves Delete to a button even when the target is its icon', () => {
    const button = document.createElement('button')
    const icon = document.createElement('span')
    button.append(icon)
    root.append(button)

    expect(press(icon, 'Delete').defaultPrevented).toBe(false)
    expect(useCommandStore().execute).not.toHaveBeenCalled()
  })

  it('keeps a custom panel shortcut local to its target', () => {
    const panel = document.createElement('div')
    panel.id = 'custom-panel'
    const child = document.createElement('div')
    panel.append(child)
    root.append(panel)
    useKeybindingStore().addUserKeybinding(
      new KeybindingImpl({
        commandId: 'Comfy.SaveWorkflow',
        combo: { key: 'F9' },
        targetElementId: panel.id
      })
    )

    expect(press(canvas, 'F9').defaultPrevented).toBe(false)
    expect(useCommandStore().execute).not.toHaveBeenCalled()
    expect(press(child, 'F9').defaultPrevented).toBe(true)
    expect(useCommandStore().execute).toHaveBeenCalledExactlyOnceWith(
      'Comfy.SaveWorkflow'
    )
  })

  it.for([{ isComposing: true }, { keyCode: 229 }])(
    'leaves an IME key alone at both execution points with %j',
    (options) => {
      expect(press(canvas, 'Delete', options).defaultPrevented).toBe(false)
      expect(press(canvas, 'w', options).defaultPrevented).toBe(false)
      expect(useCommandStore().execute).not.toHaveBeenCalled()
    }
  )
})
