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

  it('uses the closest matching default and returns to the surrounding one on focus change', () => {
    const outer = document.createElement('div')
    const inner = document.createElement('div')
    const button = document.createElement('button')
    outer.id = 'viewer'
    inner.id = 'camera'
    inner.append(button)
    outer.append(inner)
    root.append(outer)
    const store = useKeybindingStore()
    store.addDefaultKeybinding(
      new KeybindingImpl({
        commandId: 'Comfy.SaveWorkflow',
        combo: { key: 'r' },
        targetElementId: outer.id
      }),
      'extension'
    )
    store.addDefaultKeybinding(
      new KeybindingImpl({
        commandId: 'Comfy.Canvas.FitView',
        combo: { key: 'r' },
        targetElementId: inner.id
      }),
      'core'
    )

    press(button, 'r')
    press(outer, 'r')
    press(canvas, 'r')
    expect(vi.mocked(useCommandStore().execute).mock.calls).toEqual([
      ['Comfy.Canvas.FitView'],
      ['Comfy.SaveWorkflow'],
      ['Comfy.RefreshNodeDefinitions']
    ])
  })

  it('prefers an explicit global choice to a local default, then the closer of two explicit choices', () => {
    const panel = document.createElement('section')
    panel.id = 'gallery'
    root.append(panel)
    const store = useKeybindingStore()
    const combo = { key: 'Escape' }
    const local = new KeybindingImpl({
      commandId: 'Comfy.Canvas.FitView',
      combo,
      targetElementId: panel.id
    })
    const global = new KeybindingImpl({
      commandId: 'Comfy.SaveWorkflow',
      combo
    })
    store.addDefaultKeybinding(local)
    store.addUserKeybinding(global, { replaceConflicts: true })
    press(panel, 'Escape')
    store.addUserKeybinding(local)
    press(panel, 'Escape')
    press(canvas, 'Escape')
    store.resetKeybindingForCommand(local.commandId)
    press(panel, 'Escape')

    expect(vi.mocked(useCommandStore().execute).mock.calls).toEqual([
      [global.commandId],
      [local.commandId],
      [global.commandId],
      [global.commandId]
    ])
  })

  it('keeps old unscoped canvas shortcuts out of search without changing the saved binding', () => {
    const input = document.createElement('input')
    root.append(input)
    const saved = new KeybindingImpl({
      combo: { key: '8', ctrl: true, alt: true },
      commandId: 'Comfy.Canvas.DeleteSelectedItems'
    })
    const store = useKeybindingStore()
    store.restoreSavedChoices({ newBindings: [saved], unsetBindings: [] })
    const options = { ctrlKey: true, altKey: true }
    expect(press(input, '8', options).defaultPrevented).toBe(false)
    expect(press(canvas, '8', options).defaultPrevented).toBe(true)

    expect(useCommandStore().execute).toHaveBeenCalledExactlyOnceWith(
      saved.commandId
    )
    expect(store.getUserKeybindingValues()[0].targetElementId).toBeUndefined()
  })

  it('does not let a custom panel shortcut delete graph nodes while typing there', () => {
    const panel = document.createElement('div')
    panel.id = 'custom-panel'
    const field = document.createElement('input')
    panel.append(field)
    root.append(panel)
    const binding = new KeybindingImpl({
      commandId: 'Comfy.Canvas.DeleteSelectedItems',
      combo: { key: 'F9', ctrl: true },
      targetElementId: panel.id
    })
    useKeybindingStore().addDefaultKeybinding(binding)
    expect(press(field, 'F9', { ctrlKey: true }).defaultPrevented).toBe(false)
    expect(useCommandStore().execute).not.toHaveBeenCalled()
    press(panel, 'F9', { ctrlKey: true })
    expect(useCommandStore().execute).toHaveBeenCalledExactlyOnceWith(
      binding.commandId
    )
  })

  it('leaves Enter and editing keys to a prompt and still queues with Ctrl+Enter', () => {
    const input = document.createElement('textarea')
    root.append(input)
    const store = useKeybindingStore()
    for (const combo of [
      { key: 'Enter' },
      { key: 'z', ctrl: true, shift: true },
      { key: 'v', ctrl: true, shift: true }
    ]) {
      store.addUserKeybinding(
        new KeybindingImpl({ commandId: 'Comfy.SaveWorkflow', combo })
      )
      expect(
        press(input, combo.key, { ctrlKey: combo.ctrl, shiftKey: combo.shift })
          .defaultPrevented
      ).toBe(false)
    }
    press(input, 'Enter', { ctrlKey: true })
    expect(useCommandStore().execute).toHaveBeenCalledExactlyOnceWith(
      'Comfy.QueuePrompt',
      {
        metadata: { trigger_source: 'keybinding' }
      }
    )
  })

  it('keeps ordinary typing in a search field even when a user assigns a global letter', () => {
    const input = document.createElement('input')
    root.append(input)
    useKeybindingStore().addUserKeybinding(
      new KeybindingImpl({
        commandId: 'Comfy.SaveWorkflow',
        combo: { key: 'r' }
      }),
      { replaceConflicts: true }
    )
    expect(press(input, 'r').defaultPrevented).toBe(false)
    expect(useCommandStore().execute).not.toHaveBeenCalled()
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
