import { useSettingStore } from '@/platform/settings/settingStore'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { registerCoreKeybindingCommands } from '@/platform/keybindings/__fixtures__/registerCoreKeybindingCommands'
import { KeybindingImpl } from '@comfyorg/keybindings/keybinding'
import { useKeybindingService } from '@/platform/keybindings/keybindingService'
import { useKeybindingStore } from '@comfyorg/keybindings/keybindingStore'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { useDialogStore } from '@/stores/dialogStore'
import { useSidebarTabStore } from '@/stores/workspace/sidebarTabStore'
import { useFullPageSidebarVisible } from '@/stores/workspace/useFullPageSidebarVisible'

vi.mock(import('firebase/auth'))

function createTestKeyboardEvent(
  key: string,
  options: {
    target?: Element
    ctrlKey?: boolean
    altKey?: boolean
    metaKey?: boolean
    shiftKey?: boolean
    repeat?: boolean
  } = {}
): KeyboardEvent {
  const {
    target = document.body,
    ctrlKey = false,
    altKey = false,
    metaKey = false,
    shiftKey = false,
    repeat = false
  } = options

  const event = new KeyboardEvent('keydown', {
    key,
    ctrlKey,
    altKey,
    metaKey,
    shiftKey,
    repeat,
    bubbles: true,
    cancelable: true
  })

  event.preventDefault = vi.fn()
  event.composedPath = vi.fn(() => [target])

  return event
}

beforeEach(() => {
  vi.mocked(useSettingStore().get).mockImplementation(() => [])
  useDialogStore().dialogStack = []
})

describe('keybindingService - Canvas Keybindings', () => {
  let keybindingService: ReturnType<typeof useKeybindingService>
  let canvasContainer: HTMLDivElement
  let canvasChild: HTMLCanvasElement

  beforeEach(() => {
    const commandStore = useCommandStore()
    commandStore.execute = vi.fn()

    Object.assign(useDialogStore(), { dialogStack: [] })

    canvasContainer = document.createElement('div')
    canvasContainer.id = 'graph-canvas-container'
    canvasChild = document.createElement('canvas')
    canvasContainer.appendChild(canvasChild)
    document.body.appendChild(canvasContainer)

    registerCoreKeybindingCommands()
    keybindingService = useKeybindingService()
    keybindingService.registerCoreKeybindings()
  })

  afterEach(() => {
    canvasContainer.remove()
  })

  it('should execute DeleteSelectedItems for Delete key on canvas', async () => {
    const event = createTestKeyboardEvent('Delete', {
      target: canvasChild
    })

    await keybindingService.keybindHandler(event)

    expect(useCommandStore().execute).toHaveBeenCalledWith(
      'Comfy.Canvas.DeleteSelectedItems'
    )
  })

  it('should execute DeleteSelectedItems for Backspace key on canvas', async () => {
    const event = createTestKeyboardEvent('Backspace', {
      target: canvasChild
    })

    await keybindingService.keybindHandler(event)

    expect(useCommandStore().execute).toHaveBeenCalledWith(
      'Comfy.Canvas.DeleteSelectedItems'
    )
  })

  it('should not execute DeleteSelectedItems when typing in input field', async () => {
    const inputElement = document.createElement('input')
    const event = createTestKeyboardEvent('Delete', { target: inputElement })

    await keybindingService.keybindHandler(event)

    expect(useCommandStore().execute).not.toHaveBeenCalled()
  })

  it('should not execute DeleteSelectedItems when typing in textarea', async () => {
    const textareaElement = document.createElement('textarea')
    const event = createTestKeyboardEvent('Delete', {
      target: textareaElement
    })

    await keybindingService.keybindHandler(event)

    expect(useCommandStore().execute).not.toHaveBeenCalled()
  })

  it('should not execute DeleteSelectedItems when a full-page sidebar tab is open even with focus on a rail button', async () => {
    const sidebarTabStore = useSidebarTabStore()
    sidebarTabStore.sidebarTabs = [
      {
        id: 'projects',
        title: 'Projects',
        type: 'custom',
        fullPage: true,
        render: () => {}
      }
    ]
    sidebarTabStore.activeSidebarTabId = 'projects'

    const railButton = document.createElement('button')
    canvasContainer.appendChild(railButton)

    await keybindingService.keybindHandler(
      createTestKeyboardEvent('Delete', { target: railButton })
    )
    expect(useCommandStore().execute).not.toHaveBeenCalled()

    sidebarTabStore.activeSidebarTabId = null

    await keybindingService.keybindHandler(
      createTestKeyboardEvent('Delete', { target: canvasChild })
    )
    expect(useCommandStore().execute).toHaveBeenCalledWith(
      'Comfy.Canvas.DeleteSelectedItems'
    )
  })

  it('keeps fullPageSidebarVisible false and canvas Delete working when no full-page tab is registered', async () => {
    const sidebarTabStore = useSidebarTabStore()
    sidebarTabStore.sidebarTabs = [
      {
        id: 'assets',
        title: 'Assets',
        type: 'custom',
        render: () => {}
      }
    ]
    sidebarTabStore.activeSidebarTabId = 'assets'

    expect(useFullPageSidebarVisible().value).toBe(false)

    await keybindingService.keybindHandler(
      createTestKeyboardEvent('Delete', { target: canvasChild })
    )
    expect(useCommandStore().execute).toHaveBeenCalledWith(
      'Comfy.Canvas.DeleteSelectedItems'
    )
  })

  it('blocks unscoped graph-mutating shortcuts (Ctrl+G, Ctrl+Shift+E) while full-page sidebar is open and restores them on close', async () => {
    const sidebarTabStore = useSidebarTabStore()
    sidebarTabStore.sidebarTabs = [
      {
        id: 'projects',
        title: 'Projects',
        type: 'custom',
        fullPage: true,
        render: () => {}
      }
    ]
    sidebarTabStore.activeSidebarTabId = 'projects'

    const groupEvent = createTestKeyboardEvent('g', {
      ctrlKey: true,
      target: document.body
    })
    await keybindingService.keybindHandler(groupEvent)
    expect(groupEvent.preventDefault).not.toHaveBeenCalled()

    const subgraphEvent = createTestKeyboardEvent('e', {
      ctrlKey: true,
      shiftKey: true,
      target: document.body
    })
    await keybindingService.keybindHandler(subgraphEvent)
    expect(subgraphEvent.preventDefault).not.toHaveBeenCalled()
    expect(useCommandStore().execute).not.toHaveBeenCalled()

    sidebarTabStore.activeSidebarTabId = null

    await keybindingService.keybindHandler(
      createTestKeyboardEvent('g', { ctrlKey: true, target: document.body })
    )
    expect(useCommandStore().execute).toHaveBeenCalledWith(
      'Comfy.Graph.GroupSelectedNodes'
    )

    await keybindingService.keybindHandler(
      createTestKeyboardEvent('e', {
        ctrlKey: true,
        shiftKey: true,
        target: document.body
      })
    )
    expect(useCommandStore().execute).toHaveBeenCalledWith(
      'Comfy.Graph.ConvertToSubgraph'
    )
  })

  it('still executes non-editing shortcuts while full-page sidebar is open', async () => {
    const sidebarTabStore = useSidebarTabStore()
    sidebarTabStore.sidebarTabs = [
      {
        id: 'projects',
        title: 'Projects',
        type: 'custom',
        fullPage: true,
        render: () => {}
      }
    ]
    sidebarTabStore.activeSidebarTabId = 'projects'

    await keybindingService.keybindHandler(
      createTestKeyboardEvent(',', { ctrlKey: true, target: document.body })
    )
    expect(useCommandStore().execute).toHaveBeenCalledWith(
      'Comfy.ShowSettingsDialog'
    )
  })

  it('should execute SelectAll for Ctrl+A on canvas', async () => {
    const event = createTestKeyboardEvent('a', {
      ctrlKey: true,
      target: canvasChild
    })

    await keybindingService.keybindHandler(event)

    expect(useCommandStore().execute).toHaveBeenCalledWith(
      'Comfy.Canvas.SelectAll'
    )
  })

  it('should not intercept Ctrl+C to allow native copy event', async () => {
    const event = createTestKeyboardEvent('c', {
      ctrlKey: true,
      target: canvasChild
    })

    await keybindingService.keybindHandler(event)

    expect(useCommandStore().execute).not.toHaveBeenCalled()
  })

  it('should not intercept Ctrl+V to allow native paste event', async () => {
    const event = createTestKeyboardEvent('v', {
      ctrlKey: true,
      target: canvasChild
    })

    await keybindingService.keybindHandler(event)

    expect(useCommandStore().execute).not.toHaveBeenCalled()
  })

  it('should execute PasteFromClipboardWithConnect for Ctrl+Shift+V on canvas', async () => {
    const event = createTestKeyboardEvent('v', {
      ctrlKey: true,
      shiftKey: true,
      target: canvasChild
    })

    await keybindingService.keybindHandler(event)

    expect(useCommandStore().execute).toHaveBeenCalledWith(
      'Comfy.Canvas.PasteFromClipboardWithConnect'
    )
  })

  it('should execute graph-canvas bindings by normalizing to graph-canvas-container', async () => {
    const event = createTestKeyboardEvent('=', {
      altKey: true,
      target: canvasChild
    })

    await keybindingService.keybindHandler(event)

    expect(useCommandStore().execute).toHaveBeenCalledWith(
      'Comfy.Canvas.ZoomIn'
    )
  })

  it('should not execute graph-canvas bindings when target is outside canvas', async () => {
    const outsideDiv = document.createElement('div')
    document.body.appendChild(outsideDiv)

    const event = createTestKeyboardEvent('=', {
      altKey: true,
      target: outsideDiv
    })

    await keybindingService.keybindHandler(event)

    expect(useCommandStore().execute).not.toHaveBeenCalled()
    outsideDiv.remove()
  })

  it('should not execute canvas commands when target is outside canvas container', async () => {
    const outsideDiv = document.createElement('div')
    document.body.appendChild(outsideDiv)

    const event = createTestKeyboardEvent('Delete', {
      target: outsideDiv
    })

    await keybindingService.keybindHandler(event)

    expect(useCommandStore().execute).not.toHaveBeenCalled()
    outsideDiv.remove()
  })

  describe('L toggles the links on the selected nodes', () => {
    it('runs from the canvas', async () => {
      const event = createTestKeyboardEvent('l', { target: canvasChild })

      await keybindingService.keybindHandler(event)

      expect(useCommandStore().execute).toHaveBeenCalledWith(
        'Comfy.Canvas.ToggleSelectedNodes.Links'
      )
    })

    it('runs once while the key is held down', async () => {
      const event = createTestKeyboardEvent('l', {
        target: canvasChild,
        repeat: true
      })

      await keybindingService.keybindHandler(event)

      expect(useCommandStore().execute).not.toHaveBeenCalled()
      expect(event.preventDefault).toHaveBeenCalled()
    })

    it.for(['input', 'textarea'] as const)(
      'does not run while typing in a node widget %s',
      async (tagName) => {
        const widget = document.createElement(tagName)
        canvasContainer.appendChild(widget)
        const event = createTestKeyboardEvent('l', { target: widget })

        await keybindingService.keybindHandler(event)

        expect(useCommandStore().execute).not.toHaveBeenCalled()
      }
    )
  })

  describe('keybinding whose command is no longer registered', () => {
    beforeEach(() => {
      useKeybindingStore().addUserKeybinding(
        new KeybindingImpl({
          commandId: 'Test.RemovedExtensionCommand',
          combo: { key: 'F9' },
          targetElementId: 'graph-canvas-container'
        })
      )
    })

    it('is ignored by keybindHandler and leaves the key unconsumed', async () => {
      const event = createTestKeyboardEvent('F9', { target: canvasChild })

      await keybindingService.keybindHandler(event)

      expect(useCommandStore().execute).not.toHaveBeenCalled()
      expect(event.preventDefault).not.toHaveBeenCalled()
    })

    it('is ignored by executeCanvasKeybinding so litegraph can handle the key', () => {
      const event = createTestKeyboardEvent('F9', { target: canvasChild })

      expect(keybindingService.executeCanvasKeybinding(event)).toBe(false)
      expect(useCommandStore().execute).not.toHaveBeenCalled()
      expect(event.preventDefault).not.toHaveBeenCalled()
    })
  })

  describe('executeCanvasKeybinding', () => {
    beforeEach(() => {
      useCommandStore().registerCommand({
        id: 'Test.CanvasCommand',
        function: () => {}
      })
      useKeybindingStore().addUserKeybinding(
        new KeybindingImpl({
          commandId: 'Test.CanvasCommand',
          combo: { key: 'F9' },
          targetElementId: 'graph-canvas-container'
        })
      )
    })

    it('executes a canvas-targeted command and consumes the key', () => {
      const event = createTestKeyboardEvent('F9', { target: canvasChild })

      expect(keybindingService.executeCanvasKeybinding(event)).toBe(true)
      expect(useCommandStore().execute).toHaveBeenCalledWith(
        'Test.CanvasCommand'
      )
      expect(event.preventDefault).toHaveBeenCalled()
    })

    it('ignores key repeats', () => {
      const event = createTestKeyboardEvent('F9', {
        target: canvasChild,
        repeat: true
      })

      expect(keybindingService.executeCanvasKeybinding(event)).toBe(false)
      expect(useCommandStore().execute).not.toHaveBeenCalled()
    })

    it('leaves non-canvas keybindings to the window handler', () => {
      useKeybindingStore().addUserKeybinding(
        new KeybindingImpl({
          commandId: 'Test.CanvasCommand',
          combo: { key: 'F10' }
        })
      )
      const event = createTestKeyboardEvent('F10', { target: canvasChild })

      expect(keybindingService.executeCanvasKeybinding(event)).toBe(false)
      expect(useCommandStore().execute).not.toHaveBeenCalled()
    })
  })
})
