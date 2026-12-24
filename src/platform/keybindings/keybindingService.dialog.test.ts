import { KeybindingImpl } from '@comfyorg/keybindings/keybinding'
import { useKeybindingStore } from '@comfyorg/keybindings/keybindingStore'
import { reportError } from '@comfyorg/telemetry/reportError'
import { render } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { markRaw } from 'vue'

import { i18n } from '@/i18n'
import MaintenancePage from '@/platform/cloud/maintenance/MaintenancePage.vue'
import { registerCoreKeybindingCommands } from '@/platform/keybindings/__fixtures__/registerCoreKeybindingCommands'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { useKeybindingService } from '@/platform/keybindings/keybindingService'
import { useSettingStore } from '@/platform/settings/settingStore'
import type { DialogInstance } from '@/stores/dialogStore'
import { useDialogStore } from '@/stores/dialogStore'

function createTestDialogInstance(
  key: string,
  overrides: Partial<DialogInstance> = {},
): DialogInstance {
  return {
    key,
    visible: true,
    component: markRaw({ template: '<div />' }),
    contentProps: {},
    dialogComponentProps: {},
    priority: 0,
    ...overrides,
  }
}

vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: vi.fn(),
}))

vi.mock<unknown>(import('@/scripts/app'), () => ({
  app: {
    canvas: null,
  },
}))

beforeEach(() => {
  vi.mocked(useSettingStore().get).mockImplementation(() => [])
})

describe('keybindingService - dialog gate', () => {
  let keybindingService: ReturnType<typeof useKeybindingService>

  beforeEach(() => {
    vi.mocked(useCommandStore().execute).mockResolvedValue(undefined)
    vi.mocked(reportError).mockClear()

    const dialogStore = useDialogStore()
    dialogStore.dialogStack.length = 0

    registerCoreKeybindingCommands()
    keybindingService = useKeybindingService()
    keybindingService.registerCoreKeybindings()
  })

  function createKeyboardEvent(
    key: string,
    target: HTMLElement = document.body,
    modifiers: { ctrlKey?: boolean; metaKey?: boolean; repeat?: boolean } = {},
  ): KeyboardEvent {
    const event = new KeyboardEvent('keydown', {
      key,
      bubbles: true,
      cancelable: true,
      ...modifiers,
    })
    event.composedPath = vi.fn(() => [target])
    return event
  }

  it('executes a global keybinding when no dialog is open', async () => {
    const event = createKeyboardEvent('w')
    await keybindingService.keybindHandler(event)

    expect(useCommandStore().execute).toHaveBeenCalledWith(
      'Workspace.ToggleSidebarTab.workflows',
    )
  })

  it('does NOT execute a global keybinding while a dialog is open', async () => {
    const dialogStore = useDialogStore()
    dialogStore.dialogStack.push(createTestDialogInstance('templates-dialog'))

    const event = createKeyboardEvent('w')
    await keybindingService.keybindHandler(event)

    expect(useCommandStore().execute).not.toHaveBeenCalled()
  })

  it('does not execute a canvas keybinding while a dialog is open', () => {
    useCommandStore().registerCommand({
      id: 'Test.CanvasCommand',
      function: () => {},
    })
    useKeybindingStore().addUserKeybinding(
      new KeybindingImpl({
        commandId: 'Test.CanvasCommand',
        combo: { key: 'F9' },
        targetElementId: 'graph-canvas-container',
      }),
    )
    useDialogStore().dialogStack.push(
      createTestDialogInstance('templates-dialog'),
    )

    const event = createKeyboardEvent('F9')

    expect(keybindingService.executeCanvasKeybinding(event)).toBe(false)
    expect(useCommandStore().execute).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)
  })

  it('does NOT execute a global keybinding from inside an open dialog', async () => {
    const dialogStore = useDialogStore()
    dialogStore.dialogStack.push(createTestDialogInstance('templates-dialog'))

    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    const inner = document.createElement('button')
    dialog.appendChild(inner)
    document.body.appendChild(dialog)

    try {
      const event = createKeyboardEvent('w', inner)
      await keybindingService.keybindHandler(event)

      expect(useCommandStore().execute).not.toHaveBeenCalled()
      expect(event.defaultPrevented).toBe(false)
    } finally {
      document.body.removeChild(dialog)
    }
  })

  it('does NOT execute a global keybinding while a local modal is open', async () => {
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    dialog.setAttribute('aria-modal', 'true')
    document.body.appendChild(dialog)

    try {
      const event = createKeyboardEvent('w')
      await keybindingService.keybindHandler(event)

      expect(useCommandStore().execute).not.toHaveBeenCalled()
      expect(event.defaultPrevented).toBe(false)
    } finally {
      document.body.removeChild(dialog)
    }
  })

  it('does NOT queue a job with Ctrl+Enter while the Cloud maintenance notice covers the app', async () => {
    render(MaintenancePage, { global: { plugins: [i18n] } })

    const event = createKeyboardEvent('Enter', document.body, { ctrlKey: true })
    await keybindingService.keybindHandler(event)

    expect(useCommandStore().execute).not.toHaveBeenCalled()
  })

  it('executes Ctrl+S while an ARIA modal is hidden', async () => {
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    dialog.setAttribute('aria-modal', 'true')
    dialog.hidden = true
    document.body.appendChild(dialog)

    try {
      const event = createKeyboardEvent('s', document.body, { ctrlKey: true })
      await keybindingService.keybindHandler(event)

      expect(useCommandStore().execute).toHaveBeenCalledWith(
        'Comfy.SaveWorkflow',
      )
      expect(event.defaultPrevented).toBe(true)
    } finally {
      document.body.removeChild(dialog)
    }
  })

  it.for([
    {
      hiddenBy: 'aria-hidden attribute',
      hide: (element: HTMLElement) =>
        element.setAttribute('aria-hidden', 'true'),
    },
    {
      hiddenBy: 'hidden attribute',
      hide: (element: HTMLElement) => element.setAttribute('hidden', ''),
    },
    {
      hiddenBy: 'CSS',
      hide: (element: HTMLElement) => (element.style.display = 'none'),
    },
    {
      hiddenBy: 'CSS visibility',
      hide: (element: HTMLElement) => (element.style.visibility = 'hidden'),
    },
  ])(
    'executes Ctrl+S while an ARIA modal is inside an ancestor hidden by $hiddenBy',
    async ({ hide }) => {
      const wrapper = document.createElement('div')
      hide(wrapper)
      const dialog = document.createElement('div')
      dialog.setAttribute('role', 'dialog')
      dialog.setAttribute('aria-modal', 'true')
      wrapper.appendChild(dialog)
      document.body.appendChild(wrapper)

      try {
        const event = createKeyboardEvent('s', document.body, { ctrlKey: true })
        await keybindingService.keybindHandler(event)

        expect(useCommandStore().execute).toHaveBeenCalledWith(
          'Comfy.SaveWorkflow',
        )
        expect(event.defaultPrevented).toBe(true)
      } finally {
        document.body.removeChild(wrapper)
      }
    },
  )

  it('does NOT execute a global keybinding while a reka dialog is open', async () => {
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    dialog.setAttribute('data-state', 'open')
    document.body.appendChild(dialog)

    try {
      const event = createKeyboardEvent('w')
      await keybindingService.keybindHandler(event)

      expect(useCommandStore().execute).not.toHaveBeenCalled()
      expect(event.defaultPrevented).toBe(false)
    } finally {
      document.body.removeChild(dialog)
    }
  })

  it.for([
    { label: 'Ctrl+S', modifiers: { ctrlKey: true } },
    { label: 'Meta+S', modifiers: { metaKey: true } },
  ])(
    'still suppresses the browser default for $label while a dialog is open',
    async ({ modifiers }) => {
      const dialogStore = useDialogStore()
      dialogStore.dialogStack.push(createTestDialogInstance('templates-dialog'))

      const event = createKeyboardEvent('s', document.body, modifiers)
      await keybindingService.keybindHandler(event)

      expect(useCommandStore().execute).not.toHaveBeenCalled()
      expect(event.defaultPrevented).toBe(true)
    },
  )

  it('executes a global keybinding while a reka popover is open', async () => {
    const popper = document.createElement('div')
    popper.setAttribute('data-reka-popper-content-wrapper', '')
    const popover = document.createElement('div')
    popover.setAttribute('role', 'dialog')
    popover.setAttribute('data-state', 'open')
    popper.appendChild(popover)
    document.body.appendChild(popper)

    try {
      const event = createKeyboardEvent('w')
      await keybindingService.keybindHandler(event)

      expect(useCommandStore().execute).toHaveBeenCalledWith(
        'Workspace.ToggleSidebarTab.workflows',
      )
    } finally {
      document.body.removeChild(popper)
    }
  })

  it('reports a save shortcut blocked by a managed dialog', async () => {
    useDialogStore().dialogStack.push(
      createTestDialogInstance('templates-dialog'),
    )

    const event = createKeyboardEvent('s', document.body, { ctrlKey: true })
    await keybindingService.keybindHandler(event)

    expect(reportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
      errorType: 'keybinding_blocked_by_modal',
      surface: 'workspace',
      level: 'warning',
      sentryMode: 'never',
      logToConsole: false,
      tags: {
        command_id: 'Comfy.SaveWorkflow',
        modal_source: 'managed_dialog',
        dialog_key: 'other',
      },
    })
  })

  it.for([
    { key: 'dialog-k3x9q2a', tag: 'generated' },
    { key: 'extension-my-node-settings', tag: 'extension' },
    { key: 'my-extension-dialog', tag: 'other' },
  ])('reports dialog key $key as $tag', async ({ key, tag }) => {
    useDialogStore().dialogStack.push(createTestDialogInstance(key))

    const event = createKeyboardEvent('s', document.body, { ctrlKey: true })
    await keybindingService.keybindHandler(event)

    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      expect.any(Error),
      expect.objectContaining({
        tags: {
          command_id: 'Comfy.SaveWorkflow',
          modal_source: 'managed_dialog',
          dialog_key: tag,
        },
      }),
    )
  })

  it('tags the newest managed dialog when several are open', async () => {
    const component = markRaw({ template: '<div />' })
    useDialogStore().showDialog({ key: 'dialog-older1', component })
    useDialogStore().showDialog({ key: 'extension-newer', component })

    const event = createKeyboardEvent('s', document.body, { ctrlKey: true })
    await keybindingService.keybindHandler(event)

    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      expect.any(Error),
      expect.objectContaining({
        tags: {
          command_id: 'Comfy.SaveWorkflow',
          modal_source: 'managed_dialog',
          dialog_key: 'extension',
        },
      }),
    )
  })

  it('names the DOM modal that blocked a save shortcut', async () => {
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    dialog.setAttribute('aria-modal', 'true')
    document.body.appendChild(dialog)

    try {
      const event = createKeyboardEvent('s', document.body, { ctrlKey: true })
      await keybindingService.keybindHandler(event)

      expect(reportError).toHaveBeenCalledExactlyOnceWith(
        expect.any(Error),
        expect.objectContaining({
          tags: {
            command_id: 'Comfy.SaveWorkflow',
            modal_source: 'aria_modal',
          },
        }),
      )
    } finally {
      document.body.removeChild(dialog)
    }
  })

  it('does not report a blocked shortcut that is not a save', async () => {
    useDialogStore().dialogStack.push(
      createTestDialogInstance('templates-dialog'),
    )

    await keybindingService.keybindHandler(createKeyboardEvent('w'))

    expect(reportError).not.toHaveBeenCalled()
  })

  it('does not report a save that runs', async () => {
    const event = createKeyboardEvent('s', document.body, { ctrlKey: true })
    await keybindingService.keybindHandler(event)

    expect(useCommandStore().execute).toHaveBeenCalledWith('Comfy.SaveWorkflow')
    expect(reportError).not.toHaveBeenCalled()
  })

  it('reports a blocked save once per command and modal source', async () => {
    useDialogStore().dialogStack.push(
      createTestDialogInstance('templates-dialog'),
    )

    const press = () =>
      keybindingService.keybindHandler(
        createKeyboardEvent('s', document.body, { ctrlKey: true }),
      )
    await press()
    await press()
    await press()

    expect(reportError).toHaveBeenCalledOnce()
  })

  it('does not report a held-down save shortcut', async () => {
    useDialogStore().dialogStack.push(
      createTestDialogInstance('templates-dialog'),
    )

    const event = createKeyboardEvent('s', document.body, {
      ctrlKey: true,
      repeat: true,
    })
    await keybindingService.keybindHandler(event)

    expect(event.defaultPrevented).toBe(true)
    expect(reportError).not.toHaveBeenCalled()
  })
})
