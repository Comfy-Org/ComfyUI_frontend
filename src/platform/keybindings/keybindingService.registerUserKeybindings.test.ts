import { KeybindingImpl } from '@comfyorg/keybindings/keybinding'
import { useKeybindingStore } from '@comfyorg/keybindings/keybindingStore'
import type { Keybinding } from '@comfyorg/keybindings/types'
import { reportError } from '@comfyorg/telemetry/reportError'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useKeybindingService } from '@/platform/keybindings/keybindingService'
import { useSettingStore } from '@/platform/settings/settingStore'

vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: vi.fn(),
}))

describe('keybindingService - registerUserKeybindings', () => {
  beforeEach(() => {
    useSettingStore().settingValues['Comfy.Keybinding.NewBindings'] = []
    useSettingStore().settingValues['Comfy.Keybinding.UnsetBindings'] = []
  })

  it('does not warn when unset binding targets a command that no longer exists', () => {
    // A command removed from the app (e.g. ConvertSelectedNodesToGroupNode,
    // removed in #12931) can still linger in the persisted UnsetBindings.
    useSettingStore().settingValues['Comfy.Keybinding.UnsetBindings'] = [
      {
        commandId: 'ConvertSelectedNodesToGroupNode',
        combo: { key: 'g', ctrl: true, alt: false, shift: false },
      },
    ]

    useKeybindingService().registerUserKeybindings()

    expect(console.warn).not.toHaveBeenCalledWith(
      expect.stringContaining('Trying to unset non-exist keybinding'),
    )
  })

  it('unsets a default binding registered before the user bindings load', () => {
    const keybindingStore = useKeybindingStore()
    const combo = { key: 'g', ctrl: true, alt: false, shift: false }
    keybindingStore.addDefaultKeybinding(
      new KeybindingImpl({ commandId: 'Comfy.Test.Registered', combo }),
    )

    useSettingStore().settingValues['Comfy.Keybinding.UnsetBindings'] = [
      { commandId: 'Comfy.Test.Registered', combo },
    ]

    useKeybindingService().registerUserKeybindings()

    expect(console.warn).not.toHaveBeenCalledWith(
      expect.stringContaining('Trying to unset non-exist keybinding'),
    )
    expect(
      keybindingStore.getKeybindingByCommandId('Comfy.Test.Registered'),
    ).toBeUndefined()
  })

  it('applies an unset to a binding registered after the user bindings load', () => {
    const combo = { key: 'd', ctrl: false, alt: false, shift: false }
    useSettingStore().settingValues['Comfy.Keybinding.UnsetBindings'] = [
      { commandId: 'LateExtension.Insert', combo },
    ]

    useKeybindingService().registerUserKeybindings()
    const keybindingStore = useKeybindingStore()
    keybindingStore.addDefaultKeybinding(
      new KeybindingImpl({ commandId: 'LateExtension.Insert', combo }),
    )

    expect(
      keybindingStore.getKeybindingByCommandId('LateExtension.Insert'),
    ).toBeUndefined()
  })

  it('drops an unset whose key another default binding already holds', async () => {
    const settingStore = useSettingStore()
    vi.mocked(settingStore.setMany).mockResolvedValue(undefined)
    const combo = { key: 'b', ctrl: true, alt: false, shift: false }
    const keybindingStore = useKeybindingStore()
    keybindingStore.addDefaultKeybinding(
      new KeybindingImpl({
        commandId: 'Comfy.Test.Bypass',
        combo,
        targetElementId: 'graph-canvas-container',
      }),
    )
    settingStore.settingValues['Comfy.Keybinding.UnsetBindings'] = [
      {
        commandId: 'Comfy.Test.Bypass',
        combo,
        targetElementId: 'graph-canvas',
      },
    ]

    const keybindingService = useKeybindingService()
    keybindingService.registerUserKeybindings()
    await keybindingService.persistUserKeybindings()

    expect(
      keybindingStore.getKeybindingByCommandId('Comfy.Test.Bypass'),
    ).toBeDefined()
    expect(keybindingStore.isCurrentPresetModified).toBe(false)
    expect(settingStore.setMany).toHaveBeenCalledWith(
      expect.objectContaining({ 'Comfy.Keybinding.UnsetBindings': [] }),
    )
  })

  it('reports saved bindings that claim one combo and keeps the last one active', () => {
    const keybindingStore = useKeybindingStore()
    const combo = { key: 'k', ctrl: true, alt: false, shift: false }
    useSettingStore().settingValues['Comfy.Keybinding.NewBindings'] = [
      { commandId: 'Comfy.Test.First', combo },
      { commandId: 'Comfy.Test.Second', combo },
    ]

    useKeybindingService().registerUserKeybindings()

    expect(
      keybindingStore.getUserKeybindingValues().map((b) => b.commandId),
    ).toEqual(['Comfy.Test.Second'])
    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      expect.any(Error),
      expect.objectContaining({
        errorType: 'failure_restoring_user_keybindings',
        tags: { outcome: 'degraded' },
      }),
    )
  })

  it('keeps other saved shortcuts when an edit persists after a clashing restore', async () => {
    const settingStore = useSettingStore()
    vi.mocked(settingStore.setMany).mockResolvedValue(undefined)
    const clashing = { key: 'k', ctrl: true, alt: false, shift: false }
    const unrelated = { key: 'l', ctrl: true, alt: false, shift: false }
    settingStore.settingValues['Comfy.Keybinding.NewBindings'] = [
      { commandId: 'Comfy.Test.First', combo: clashing },
      { commandId: 'Comfy.Test.Second', combo: clashing },
      { commandId: 'Comfy.Test.Unrelated', combo: unrelated },
    ]

    const keybindingService = useKeybindingService()
    keybindingService.registerUserKeybindings()
    useKeybindingStore().addUserKeybinding(
      new KeybindingImpl({
        commandId: 'Comfy.Test.Edited',
        combo: { key: 'm', ctrl: true, alt: false, shift: false },
      }),
    )
    await keybindingService.persistUserKeybindings()

    expect(settingStore.setMany).toHaveBeenCalledWith(
      expect.objectContaining({
        'Comfy.Keybinding.NewBindings': [
          expect.objectContaining({ commandId: 'Comfy.Test.Second' }),
          expect.objectContaining({ commandId: 'Comfy.Test.Unrelated' }),
          expect.objectContaining({ commandId: 'Comfy.Test.Edited' }),
        ],
      }),
    )
  })

  describe('with malformed saved entries', () => {
    const ctrlA = { key: 'a', ctrl: true, alt: false, shift: false }
    const ctrlB = { key: 'b', ctrl: true, alt: false, shift: false }

    function settingsFromDisk(entries: unknown[]): Keybinding[] {
      return JSON.parse(JSON.stringify(entries))
    }

    it.for([
      { name: 'no combo', malformed: { commandId: 'Comfy.Test.Bad' } },
      {
        name: 'no key',
        malformed: { commandId: 'Comfy.Test.Bad', combo: { ctrl: true } },
      },
      { name: 'no command', malformed: { combo: ctrlA } },
    ])(
      'keeps every other saved shortcut through a save when a binding has $name',
      async ({ malformed }) => {
        const settingStore = useSettingStore()
        vi.mocked(settingStore.setMany).mockResolvedValue(undefined)
        settingStore.settingValues['Comfy.Keybinding.NewBindings'] =
          settingsFromDisk([
            { commandId: 'Comfy.Test.Before', combo: ctrlA },
            malformed,
            { commandId: 'Comfy.Test.After', combo: ctrlB },
          ])

        const keybindingService = useKeybindingService()
        keybindingService.registerUserKeybindings()
        await keybindingService.persistUserKeybindings()

        expect(settingStore.setMany).toHaveBeenCalledWith(
          expect.objectContaining({
            'Comfy.Keybinding.NewBindings': [
              expect.objectContaining({ commandId: 'Comfy.Test.Before' }),
              expect.objectContaining({ commandId: 'Comfy.Test.After' }),
            ],
          }),
        )
        expect(reportError).toHaveBeenCalledExactlyOnceWith(
          expect.any(Error),
          expect.objectContaining({
            errorType: 'failure_restoring_user_keybindings',
            tags: { outcome: 'degraded' },
            context: { invalidCount: 1 },
          }),
        )
      },
    )

    it('keeps saved shortcuts and valid unsets when an unset entry is malformed', () => {
      const keybindingStore = useKeybindingStore()
      const settingStore = useSettingStore()
      const unset = { commandId: 'Comfy.Test.Unset', combo: ctrlA }
      keybindingStore.addDefaultKeybinding(new KeybindingImpl(unset))
      settingStore.settingValues['Comfy.Keybinding.UnsetBindings'] =
        settingsFromDisk([{ commandId: 'Comfy.Test.Bad' }, unset])
      settingStore.settingValues['Comfy.Keybinding.NewBindings'] = [
        { commandId: 'Comfy.Test.Saved', combo: ctrlB },
      ]

      useKeybindingService().registerUserKeybindings()

      expect(
        keybindingStore.getKeybindingsByCommandId('Comfy.Test.Unset'),
      ).toEqual([])
      expect(
        keybindingStore.getKeybindingsByCommandId('Comfy.Test.Saved'),
      ).toHaveLength(1)
    })
  })

  it('does not mark the default preset modified for an unset still waiting for its binding', () => {
    useSettingStore().settingValues['Comfy.Keybinding.UnsetBindings'] = [
      {
        commandId: 'UninstalledExtension.Run',
        combo: { key: 'g', ctrl: false, alt: true, shift: false },
      },
    ]

    useKeybindingService().registerUserKeybindings()

    expect(useKeybindingStore().isCurrentPresetModified).toBe(false)
  })

  it('forgets a waiting unset when all keybindings are reset', async () => {
    const settingStore = useSettingStore()
    vi.mocked(settingStore.setMany).mockResolvedValue(undefined)
    settingStore.settingValues['Comfy.Keybinding.UnsetBindings'] = [
      {
        commandId: 'DisabledExtension.Run',
        combo: { key: 'r', ctrl: true, alt: false, shift: false },
      },
    ]

    const keybindingService = useKeybindingService()
    keybindingService.registerUserKeybindings()
    useKeybindingStore().resetAllKeybindings()
    await keybindingService.persistUserKeybindings()

    expect(settingStore.setMany).toHaveBeenCalledWith(
      expect.objectContaining({ 'Comfy.Keybinding.UnsetBindings': [] }),
    )
  })

  it('saves back an unset whose binding has not registered', async () => {
    const settingStore = useSettingStore()
    vi.mocked(settingStore.setMany).mockResolvedValue(undefined)
    const unset = {
      commandId: 'DisabledExtension.Run',
      combo: { key: 'r', ctrl: true, alt: false, shift: false },
    }
    settingStore.settingValues['Comfy.Keybinding.UnsetBindings'] = [unset]

    const keybindingService = useKeybindingService()
    keybindingService.registerUserKeybindings()
    await keybindingService.persistUserKeybindings()

    expect(settingStore.setMany).toHaveBeenCalledWith(
      expect.objectContaining({
        'Comfy.Keybinding.UnsetBindings': [
          expect.objectContaining({
            commandId: unset.commandId,
            combo: expect.objectContaining({ key: 'r', ctrl: true }),
          }),
        ],
      }),
    )
  })
})
