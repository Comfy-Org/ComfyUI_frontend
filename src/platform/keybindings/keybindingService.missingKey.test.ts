import { beforeEach, describe, expect, it, vi } from 'vitest'

import { registerCoreKeybindingCommands } from '@/platform/keybindings/__fixtures__/registerCoreKeybindingCommands'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { useKeybindingService } from '@/platform/keybindings/keybindingService'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useDialogStore } from '@/stores/dialogStore'

/**
 * Safari autofill and password managers dispatch synthetic `keydown` events
 * whose `key` is undefined. The DOM types promise a string, so build the event
 * and then remove `key` the way those events arrive.
 */
function createKeydownWithoutKey(ctrlKey = false): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    ctrlKey,
    bubbles: true,
    cancelable: true,
  })
  Object.defineProperty(event, 'key', { value: undefined })
  event.preventDefault = vi.fn()
  event.composedPath = vi.fn(() => [document.body])
  return event
}

describe('keybindingService - keydown without a key', () => {
  let keybindingService: ReturnType<typeof useKeybindingService>

  beforeEach(() => {
    vi.mocked(useSettingStore().get).mockImplementation(() => [])
    useDialogStore().dialogStack = []
    useCommandStore().execute = vi.fn()

    registerCoreKeybindingCommands()
    keybindingService = useKeybindingService()
    keybindingService.registerCoreKeybindings()
  })

  it('ignores the event in the window handler', async () => {
    const event = createKeydownWithoutKey(true)

    await expect(keybindingService.keybindHandler(event)).resolves.toBe(
      undefined,
    )
    expect(useCommandStore().execute).not.toHaveBeenCalled()
    expect(event.preventDefault).not.toHaveBeenCalled()
  })

  it('ignores the event in the canvas handler', () => {
    const event = createKeydownWithoutKey()

    expect(keybindingService.executeCanvasKeybinding(event)).toBe(false)
    expect(useCommandStore().execute).not.toHaveBeenCalled()
  })
})
