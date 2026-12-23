import { KeybindingImpl } from '@comfyorg/keybindings/keybinding'
import { useKeybindingStore } from '@comfyorg/keybindings/keybindingStore'
import type { KeybindingPreset } from '@comfyorg/keybindings/types'
import { reportError } from '@comfyorg/telemetry/reportError'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useToast } from '@/components/ui/toast/toastStore'
import { useSettingStore } from '@/platform/settings/settingStore'
import { api } from '@/scripts/api'
import { useDialogService } from '@/services/dialogService'
import { useDialogStore } from '@/stores/dialogStore'

const mockDownloadBlob = vi.hoisted(() => vi.fn())
const mockUploadFile = vi.hoisted(() => vi.fn())
const mockSettingSet = vi.hoisted(() =>
  vi.fn<ReturnType<typeof useSettingStore>['set']>(async () => ({
    status: 'saved',
  })),
)
const mockPersistUserKeybindings = vi.hoisted(() =>
  vi.fn(async () => undefined),
)

vi.mock(import('@/scripts/api'))

vi.mock(import('@/base/common/downloadUtil'), () => ({
  downloadBlob: mockDownloadBlob,
}))

vi.mock(import('@/scripts/utils'), () => ({
  uploadFile: mockUploadFile,
}))

vi.mock(import('@/services/dialogService'))

function resolveSmallLayoutDialog(
  options: Parameters<
    ReturnType<typeof useDialogService>['showSmallLayoutDialog']
  >[0],
  result: boolean,
) {
  const props = options.props
  if (props && 'onResult' in props && typeof props.onResult === 'function') {
    props.onResult(result)
  }
  return useDialogStore().showDialog(options)
}

function closeSmallLayoutDialog(
  options: Parameters<
    ReturnType<typeof useDialogService>['showSmallLayoutDialog']
  >[0],
) {
  const props = options.dialogComponentProps
  if (props && 'onClose' in props && typeof props.onClose === 'function') {
    props.onClose()
  }
  return useDialogStore().showDialog(options)
}

vi.mock(import('@/composables/useErrorHandling'))
vi.mock(import('@comfyorg/telemetry/reportError'))

vi.mock<unknown>(import('@/platform/keybindings/keybindingService'), () => ({
  useKeybindingService: () => ({
    persistUserKeybindings: mockPersistUserKeybindings,
  }),
}))

vi.mock(import('@/i18n'))

beforeEach(() => {
  vi.mocked(useDialogService()).confirm.mockResolvedValue(true)
  vi.mocked(useDialogService()).prompt.mockResolvedValue('test-preset')
  vi.mocked(useDialogService()).showSmallLayoutDialog.mockImplementation(
    (options) => resolveSmallLayoutDialog(options, true),
  )
  vi.mocked(useDialogStore().closeDialog).mockImplementation(() => undefined)
  useDialogStore().dialogStack = []
})

beforeEach(() => {
  vi.mocked(useSettingStore().set).mockImplementation(mockSettingSet)
  vi.mocked(useSettingStore().get).mockImplementation(() => 'default')
})

describe('useKeybindingPresetService', () => {
  let store: ReturnType<typeof useKeybindingStore>

  beforeEach(() => {
    store = useKeybindingStore()
  })

  async function getPresetService() {
    const { useKeybindingPresetService } = await import('./presetService')
    return useKeybindingPresetService()
  }

  describe('listPresets', () => {
    it('parses API response correctly', async () => {
      vi.mocked(api.listUserDataFullInfo).mockResolvedValue([
        { path: 'vim.json', size: 100, modified: 123 },
        { path: 'emacs.json', size: 200, modified: 456 },
      ])

      const service = await getPresetService()
      const presets = await service.listPresets()

      expect(api.listUserDataFullInfo).toHaveBeenCalledWith('keybindings')
      expect(presets).toEqual(['vim', 'emacs'])
    })

    it('returns empty array when no presets exist', async () => {
      vi.mocked(api.listUserDataFullInfo).mockResolvedValue([])

      const service = await getPresetService()
      const presets = await service.listPresets()

      expect(presets).toEqual([])
    })
  })

  describe('savePreset', () => {
    it('calls storeUserData with correct path and data', async () => {
      vi.mocked(api.storeUserData).mockResolvedValue(new Response())

      const keybinding = new KeybindingImpl({
        commandId: 'test.cmd',
        combo: { key: 'A', ctrl: true },
      })
      store.addUserKeybinding(keybinding)

      const service = await getPresetService()
      await service.savePreset('my-preset')

      expect(api.storeUserData).toHaveBeenCalledWith(
        'keybindings/my-preset.json',
        expect.stringContaining('"name":"my-preset"'),
        { overwrite: true, stringify: false },
      )
      expect(store.currentPresetName).toBe('my-preset')
    })

    it('does not update store when storeUserData rejects', async () => {
      vi.mocked(api.storeUserData).mockRejectedValue(new Error('Server error'))

      const keybinding = new KeybindingImpl({
        commandId: 'test.cmd',
        combo: { key: 'A', ctrl: true },
      })
      store.addUserKeybinding(keybinding)
      store.currentPresetName = 'old-preset'

      const service = await getPresetService()
      await expect(service.savePreset('my-preset')).rejects.toThrow(
        'Server error',
      )

      expect(store.currentPresetName).toBe('old-preset')
      expect(store.savedPresetData).toBeNull()
    })
  })

  describe('deletePreset', () => {
    it('calls deleteUserData and resets to default if active', async () => {
      vi.mocked(api.deleteUserData).mockResolvedValue(
        new Response(null, { status: 200 }),
      )

      store.currentPresetName = 'vim'
      store.addUserKeybinding(
        new KeybindingImpl({
          commandId: 'test.cmd',
          combo: { key: 'A', ctrl: true },
        }),
      )

      const service = await getPresetService()
      await service.deletePreset('vim')

      expect(api.deleteUserData).toHaveBeenCalledWith('keybindings/vim.json')
      expect(store.currentPresetName).toBe('default')
      expect(Object.keys(store.getUserKeybindings())).toHaveLength(0)
      expect(useToast().info).toHaveBeenCalledWith(
        'g.keybindingPresets.presetDeleted',
        { duration: 3000 },
      )
    })

    it('rejects without changing state when the backend refuses deletion', async () => {
      vi.mocked(api.deleteUserData).mockResolvedValue(
        new Response(null, { status: 500 }),
      )

      store.currentPresetName = 'vim'

      const service = await getPresetService()

      await expect(service.deletePreset('vim')).rejects.toThrow(
        'g.keybindingPresets.deletePresetFailed',
      )

      expect(api.deleteUserData).toHaveBeenCalledWith('keybindings/vim.json')
      expect(store.currentPresetName).toBe('vim')
      expect(mockPersistUserKeybindings).not.toHaveBeenCalled()
    })

    it('does not change state when user cancels confirmation', async () => {
      vi.mocked(useDialogService()).confirm.mockResolvedValueOnce(false)
      store.currentPresetName = 'vim'

      const service = await getPresetService()
      await service.deletePreset('vim')

      expect(api.deleteUserData).not.toHaveBeenCalled()
      expect(store.currentPresetName).toBe('vim')
      expect(useToast().toasts).toHaveLength(0)
    })

    it('rejects infrastructure failures without changing state', async () => {
      vi.mocked(api.deleteUserData).mockRejectedValue(
        new Error('Network error'),
      )
      store.currentPresetName = 'vim'

      const service = await getPresetService()

      await expect(service.deletePreset('vim')).rejects.toThrow('Network error')
      expect(store.currentPresetName).toBe('vim')
      expect(useToast().toasts).toHaveLength(0)
    })

    it('does not reset to default when deleting a non-active preset', async () => {
      vi.mocked(api.deleteUserData).mockResolvedValue(
        new Response(null, { status: 200 }),
      )

      store.currentPresetName = 'emacs'

      const service = await getPresetService()
      await service.deletePreset('vim')

      expect(store.currentPresetName).toBe('emacs')
      expect(mockPersistUserKeybindings).not.toHaveBeenCalled()
    })

    it.fails('returns true after deleting a preset', async () => {
      vi.mocked(api.deleteUserData).mockResolvedValue(new Response())
      const service = await getPresetService()

      await expect(service.deletePreset('vim')).resolves.toBe(true)
    })

    it.fails('returns false when the backend refuses deletion', async () => {
      vi.mocked(api.deleteUserData).mockResolvedValue(
        new Response(null, { status: 500 }),
      )
      const service = await getPresetService()

      await expect(service.deletePreset('vim')).resolves.toBe(false)
      expect(useToast().error).toHaveBeenCalledWith('g.error', {
        description: 'g.keybindingPresets.deletePresetFailed',
      })
      expect(reportError).toHaveBeenCalledWith(expect.any(Error), {
        errorType: 'keybinding_preset_deletion_http_failure',
        tags: { status: 500 },
      })
    })

    it.fails('returns false when user cancels confirmation', async () => {
      vi.mocked(useDialogService()).confirm.mockResolvedValueOnce(false)
      const service = await getPresetService()

      await expect(service.deletePreset('vim')).resolves.toBe(false)
    })
  })

  describe('exportPreset', () => {
    it('calls downloadBlob with correct JSON', async () => {
      store.currentPresetName = 'my-preset'

      const service = await getPresetService()
      service.exportPreset()

      expect(mockDownloadBlob).toHaveBeenCalledWith(
        'my-preset.json',
        expect.any(Blob),
      )
    })
  })

  describe('importPreset', () => {
    it('validates and rejects invalid files', async () => {
      mockUploadFile.mockResolvedValue(
        new File(['{"invalid": true}'], 'bad.json', {
          type: 'application/json',
        }),
      )

      const service = await getPresetService()
      await expect(service.importPreset()).rejects.toThrow()
    })

    it('throws when file contains non-JSON content', async () => {
      mockUploadFile.mockResolvedValue(
        new File(['not valid json {{'], 'bad.json', {
          type: 'application/json',
        }),
      )

      const service = await getPresetService()
      await expect(service.importPreset()).rejects.toThrow(
        'g.keybindingPresets.invalidPresetFile',
      )
    })

    it('stores nothing when the imported preset conflicts with itself', async () => {
      const conflicting: KeybindingPreset = {
        name: 'broken',
        newBindings: [
          { commandId: 'first.cmd', combo: { key: 'A', ctrl: true } },
          { commandId: 'second.cmd', combo: { key: 'A', ctrl: true } },
        ],
        unsetBindings: [],
      }
      mockUploadFile.mockResolvedValue(
        new File([JSON.stringify(conflicting)], 'broken.json', {
          type: 'application/json',
        }),
      )

      const service = await getPresetService()
      await service.importPreset()

      expect(api.storeUserData).not.toHaveBeenCalled()
      expect(store.currentPresetName).toBe('default')
      expect(useToast().toasts).toEqual([
        expect.objectContaining({ kind: 'error' }),
      ])
    })

    it('saves preset to storage and switches to it', async () => {
      const validPreset: KeybindingPreset = {
        name: 'imported',
        newBindings: [
          { commandId: 'test.cmd', combo: { key: 'B', alt: true } },
        ],
        unsetBindings: [],
      }
      mockUploadFile.mockResolvedValue(
        new File([JSON.stringify(validPreset)], 'imported.json', {
          type: 'application/json',
        }),
      )
      vi.mocked(api.storeUserData).mockResolvedValue(new Response())
      vi.mocked(api.getUserData).mockResolvedValue(
        new Response(JSON.stringify(validPreset), { status: 200 }),
      )

      const service = await getPresetService()
      await service.importPreset()

      expect(api.storeUserData).toHaveBeenCalledWith(
        'keybindings/imported.json',
        JSON.stringify(validPreset),
        { overwrite: true, stringify: false },
      )
      expect(store.currentPresetName).toBe('imported')
      expect(Object.keys(store.getUserKeybindings())).toHaveLength(1)
    })
  })

  describe('presetFilePath sanitization', () => {
    it('rejects names with path separators', async () => {
      const service = await getPresetService()
      await expect(service.savePreset('../evil')).rejects.toThrow()
      await expect(service.savePreset('foo/bar')).rejects.toThrow()
      await expect(service.savePreset('foo\\bar')).rejects.toThrow()
    })

    it('rejects names starting with a dot', async () => {
      const service = await getPresetService()
      await expect(service.savePreset('.hidden')).rejects.toThrow()
    })

    it('rejects the reserved name "default"', async () => {
      const service = await getPresetService()
      await expect(service.savePreset('default')).rejects.toThrow()
    })

    it('rejects names ending with .json extension', async () => {
      const service = await getPresetService()
      await expect(service.savePreset('vim.json')).rejects.toThrow()
      await expect(service.savePreset('preset.JSON')).rejects.toThrow()
    })

    it('rejects empty names', async () => {
      const service = await getPresetService()
      await expect(service.savePreset('')).rejects.toThrow()
      await expect(service.savePreset('   ')).rejects.toThrow()
    })
  })

  describe('loadPreset name override', () => {
    it('overrides embedded name with the requested name', async () => {
      const presetData = {
        name: 'wrong-name',
        newBindings: [],
        unsetBindings: [],
      }
      vi.mocked(api.getUserData).mockResolvedValue(
        new Response(JSON.stringify(presetData), { status: 200 }),
      )

      const service = await getPresetService()
      const loaded = await service.loadPreset('correct-name')

      expect(loaded?.name).toBe('correct-name')
    })
  })

  describe('isCurrentPresetModified', () => {
    it('detects modifications when on default preset', () => {
      expect(store.isCurrentPresetModified).toBe(false)

      store.addUserKeybinding(
        new KeybindingImpl({
          commandId: 'test.cmd',
          combo: { key: 'A', ctrl: true },
        }),
      )

      expect(store.isCurrentPresetModified).toBe(true)
    })

    it('detects no modifications when saved data matches current state', () => {
      const keybinding = new KeybindingImpl({
        commandId: 'test.cmd',
        combo: { key: 'A', ctrl: true },
      })
      store.addUserKeybinding(keybinding)
      store.currentPresetName = 'my-preset'
      store.savedPresetData = {
        name: 'my-preset',
        newBindings: [
          { commandId: 'test.cmd', combo: { key: 'A', ctrl: true } },
        ],
        unsetBindings: [],
      }

      expect(store.isCurrentPresetModified).toBe(false)
    })

    it('detects modifications when saved data differs from current state', () => {
      store.addUserKeybinding(
        new KeybindingImpl({
          commandId: 'test.cmd',
          combo: { key: 'A', ctrl: true },
        }),
      )
      store.currentPresetName = 'my-preset'
      store.savedPresetData = {
        name: 'my-preset',
        newBindings: [
          { commandId: 'test.cmd', combo: { key: 'B', alt: true } },
        ],
        unsetBindings: [],
      }

      expect(store.isCurrentPresetModified).toBe(true)
    })
  })

  describe('applyPreset', () => {
    it('resets keybindings and applies preset data', async () => {
      store.addUserKeybinding(
        new KeybindingImpl({
          commandId: 'old.cmd',
          combo: { key: 'Z', ctrl: true },
        }),
      )

      const preset: KeybindingPreset = {
        name: 'vim',
        newBindings: [
          { commandId: 'new.cmd', combo: { key: 'A', ctrl: true } },
        ],
        unsetBindings: [],
      }

      const service = await getPresetService()
      service.applyPreset(preset)

      expect(store.currentPresetName).toBe('vim')
      expect(store.savedPresetData?.name).toBe('vim')
      expect(store.savedPresetData?.newBindings).toHaveLength(1)
      expect(store.savedPresetData?.newBindings[0].commandId).toBe('new.cmd')
      expect(Object.keys(store.getUserKeybindings())).toHaveLength(1)
      expect(
        store.getUserKeybindingValues().map(({ commandId }) => commandId),
      ).toEqual(['new.cmd'])
    })

    it('applies unset bindings from preset', async () => {
      store.addDefaultKeybinding(
        new KeybindingImpl({
          commandId: 'test.selectAll',
          combo: { key: 'a', ctrl: true },
        }),
      )

      const preset: KeybindingPreset = {
        name: 'vim',
        newBindings: [],
        unsetBindings: [
          { commandId: 'test.selectAll', combo: { key: 'a', ctrl: true } },
        ],
      }

      const service = await getPresetService()
      service.applyPreset(preset)

      expect(store.currentPresetName).toBe('vim')
      expect(
        store.getUserUnsetKeybindingValues().map(({ commandId }) => commandId),
      ).toEqual(['test.selectAll'])
    })

    it('leaves the keymap and preset name unchanged when a later entry conflicts', async () => {
      const live = new KeybindingImpl({
        commandId: 'live.cmd',
        combo: { key: 'Z', ctrl: true },
      })
      store.addUserKeybinding(live)
      const preset: KeybindingPreset = {
        name: 'broken',
        newBindings: [
          { commandId: 'first.cmd', combo: { key: 'A', ctrl: true } },
          { commandId: 'second.cmd', combo: { key: 'A', ctrl: true } },
        ],
        unsetBindings: [],
      }

      const service = await getPresetService()
      const applied = service.applyPreset(preset)

      expect(applied.ok).toBe(false)
      expect(store.getUserKeybindingValues()).toEqual([live])
      expect(store.currentPresetName).toBe('default')
      expect(store.savedPresetData).toBeNull()
    })

    it('keeps an unset for a binding that registers after the preset is applied', async () => {
      const combo = { key: 'd', ctrl: true }
      const preset: KeybindingPreset = {
        name: 'vim',
        newBindings: [],
        unsetBindings: [{ commandId: 'late.insert', combo }],
      }

      const service = await getPresetService()
      service.applyPreset(preset)
      expect(store.isCurrentPresetModified).toBe(false)
      store.addDefaultKeybinding(
        new KeybindingImpl({ commandId: 'late.insert', combo }),
      )

      expect(store.getKeybindingByCommandId('late.insert')).toBeUndefined()
      expect(store.isCurrentPresetModified).toBe(false)
    })
  })

  describe('switchPreset', () => {
    it('persists nothing when the target preset conflicts with itself', async () => {
      const conflicting: KeybindingPreset = {
        name: 'broken',
        newBindings: [
          { commandId: 'first.cmd', combo: { key: 'A', ctrl: true } },
          { commandId: 'second.cmd', combo: { key: 'A', ctrl: true } },
        ],
        unsetBindings: [],
      }
      vi.mocked(api.getUserData).mockResolvedValueOnce(
        new Response(JSON.stringify(conflicting), { status: 200 }),
      )

      const service = await getPresetService()
      await service.switchPreset('broken')

      expect(store.currentPresetName).toBe('default')
      expect(mockPersistUserKeybindings).not.toHaveBeenCalled()
      expect(mockSettingSet).not.toHaveBeenCalled()
      expect(useToast().toasts).toEqual([
        expect.objectContaining({ kind: 'error' }),
      ])
    })

    it('discards unsaved changes when dialog returns false', async () => {
      store.addUserKeybinding(
        new KeybindingImpl({
          commandId: 'dirty.cmd',
          combo: { key: 'X', ctrl: true },
        }),
      )

      vi.mocked(
        useDialogService(),
      ).showSmallLayoutDialog.mockImplementationOnce((options) =>
        resolveSmallLayoutDialog(options, false),
      )

      const targetPreset: KeybindingPreset = {
        name: 'vim',
        newBindings: [
          { commandId: 'vim.cmd', combo: { key: 'J', ctrl: false } },
        ],
        unsetBindings: [],
      }
      vi.mocked(api.getUserData).mockResolvedValueOnce(
        new Response(JSON.stringify(targetPreset), { status: 200 }),
      )

      const service = await getPresetService()
      await service.switchPreset('vim')

      expect(store.currentPresetName).toBe('vim')
    })

    it('saves unsaved changes when dialog returns true on non-default preset', async () => {
      store.currentPresetName = 'my-preset'
      store.savedPresetData = {
        name: 'my-preset',
        newBindings: [],
        unsetBindings: [],
      }
      store.addUserKeybinding(
        new KeybindingImpl({
          commandId: 'dirty.cmd',
          combo: { key: 'X', ctrl: true },
        }),
      )

      vi.mocked(api.storeUserData).mockResolvedValueOnce(new Response())

      const targetPreset: KeybindingPreset = {
        name: 'vim',
        newBindings: [
          { commandId: 'vim.cmd', combo: { key: 'J', ctrl: false } },
        ],
        unsetBindings: [],
      }
      vi.mocked(api.getUserData).mockResolvedValueOnce(
        new Response(JSON.stringify(targetPreset), { status: 200 }),
      )

      const service = await getPresetService()
      await service.switchPreset('vim')

      expect(api.storeUserData).toHaveBeenCalledWith(
        'keybindings/my-preset.json',
        expect.any(String),
        { overwrite: true, stringify: false },
      )
      expect(store.currentPresetName).toBe('vim')
    })

    it('cancels switch when dialog returns null', async () => {
      store.addUserKeybinding(
        new KeybindingImpl({
          commandId: 'dirty.cmd',
          combo: { key: 'X', ctrl: true },
        }),
      )

      vi.mocked(
        useDialogService(),
      ).showSmallLayoutDialog.mockImplementationOnce((options) =>
        closeSmallLayoutDialog(options),
      )

      const service = await getPresetService()
      await service.switchPreset('vim')

      expect(store.currentPresetName).toBe('default')
      expect(api.getUserData).not.toHaveBeenCalled()
    })

    it('switches without dialog when preset is not modified', async () => {
      const targetPreset: KeybindingPreset = {
        name: 'vim',
        newBindings: [
          { commandId: 'vim.cmd', combo: { key: 'J', ctrl: false } },
        ],
        unsetBindings: [],
      }
      vi.mocked(api.getUserData).mockResolvedValueOnce(
        new Response(JSON.stringify(targetPreset), { status: 200 }),
      )

      const service = await getPresetService()
      await service.switchPreset('vim')

      expect(useDialogService().showSmallLayoutDialog).not.toHaveBeenCalled()
      expect(store.currentPresetName).toBe('vim')
    })

    it('prompts save-as-new when modified default preset and user chooses save', async () => {
      store.addUserKeybinding(
        new KeybindingImpl({
          commandId: 'dirty.cmd',
          combo: { key: 'X', ctrl: true },
        }),
      )

      // promptAndSaveNewPreset succeeds
      vi.mocked(api.listUserDataFullInfo).mockResolvedValueOnce([])
      vi.mocked(api.storeUserData).mockResolvedValueOnce(new Response())

      const targetPreset: KeybindingPreset = {
        name: 'vim',
        newBindings: [
          { commandId: 'vim.cmd', combo: { key: 'J', ctrl: false } },
        ],
        unsetBindings: [],
      }
      vi.mocked(api.getUserData).mockResolvedValueOnce(
        new Response(JSON.stringify(targetPreset), { status: 200 }),
      )

      const service = await getPresetService()
      await service.switchPreset('vim')

      expect(useDialogService().prompt).toHaveBeenCalled()
      expect(store.currentPresetName).toBe('vim')
    })

    it('cancels switch when modified default preset and save-as-new is cancelled', async () => {
      store.addUserKeybinding(
        new KeybindingImpl({
          commandId: 'dirty.cmd',
          combo: { key: 'X', ctrl: true },
        }),
      )

      // promptAndSaveNewPreset returns false (user cancels prompt)
      vi.mocked(useDialogService()).prompt.mockResolvedValueOnce(null)

      const service = await getPresetService()
      await service.switchPreset('vim')

      expect(api.getUserData).not.toHaveBeenCalled()
      expect(store.currentPresetName).toBe('default')
    })

    it('switches to default target after unsaved changes dialog', async () => {
      store.currentPresetName = 'my-preset'
      store.savedPresetData = {
        name: 'my-preset',
        newBindings: [],
        unsetBindings: [],
      }
      store.addUserKeybinding(
        new KeybindingImpl({
          commandId: 'dirty.cmd',
          combo: { key: 'X', ctrl: true },
        }),
      )

      // Dialog returns false (discard)
      vi.mocked(
        useDialogService(),
      ).showSmallLayoutDialog.mockImplementationOnce((options) =>
        resolveSmallLayoutDialog(options, false),
      )

      const service = await getPresetService()
      await service.switchPreset('default')

      expect(store.currentPresetName).toBe('default')
      expect(store.savedPresetData).toBeNull()
    })
  })

  describe('promptAndSaveNewPreset', () => {
    it('returns false when user cancels prompt', async () => {
      vi.mocked(useDialogService()).prompt.mockResolvedValueOnce(null)

      const service = await getPresetService()
      const result = await service.promptAndSaveNewPreset()

      expect(result).toBe(false)
    })

    it('returns false when user enters empty name', async () => {
      vi.mocked(useDialogService()).prompt.mockResolvedValueOnce('   ')

      const service = await getPresetService()
      const result = await service.promptAndSaveNewPreset()

      expect(result).toBe(false)
    })

    it('saves successfully with valid name', async () => {
      vi.mocked(api.listUserDataFullInfo).mockResolvedValueOnce([])
      vi.mocked(api.storeUserData).mockResolvedValueOnce(new Response())

      const service = await getPresetService()
      const result = await service.promptAndSaveNewPreset()

      expect(result).toBe(true)
      expect(api.storeUserData).toHaveBeenCalledWith(
        'keybindings/test-preset.json',
        expect.any(String),
        { overwrite: true, stringify: false },
      )
    })

    it('confirms overwrite when preset name already exists', async () => {
      vi.mocked(api.listUserDataFullInfo).mockResolvedValueOnce([
        { path: 'test-preset.json', size: 100, modified: 123 },
      ])
      vi.mocked(api.storeUserData).mockResolvedValueOnce(new Response())

      const service = await getPresetService()
      const result = await service.promptAndSaveNewPreset()

      expect(result).toBe(true)
      expect(useDialogService().confirm).toHaveBeenCalled()
      expect(api.storeUserData).toHaveBeenCalledWith(
        'keybindings/test-preset.json',
        expect.any(String),
        { overwrite: true, stringify: false },
      )
    })

    it('returns false when user rejects overwrite', async () => {
      vi.mocked(api.listUserDataFullInfo).mockResolvedValueOnce([
        { path: 'test-preset.json', size: 100, modified: 123 },
      ])
      vi.mocked(useDialogService()).confirm.mockResolvedValueOnce(false)

      const service = await getPresetService()
      const result = await service.promptAndSaveNewPreset()

      expect(result).toBe(false)
      expect(api.storeUserData).not.toHaveBeenCalled()
    })
  })

  describe('switchToDefaultPreset', () => {
    it('resets bindings and updates store and settings', async () => {
      store.addUserKeybinding(
        new KeybindingImpl({
          commandId: 'test.cmd',
          combo: { key: 'A', ctrl: true },
        }),
      )
      store.currentPresetName = 'vim'
      store.savedPresetData = {
        name: 'vim',
        newBindings: [],
        unsetBindings: [],
      }

      const service = await getPresetService()
      await service.switchToDefaultPreset()

      expect(Object.keys(store.getUserKeybindings())).toHaveLength(0)
      expect(store.currentPresetName).toBe('default')
      expect(store.savedPresetData).toBeNull()
      expect(mockPersistUserKeybindings).toHaveBeenCalled()
      expect(mockSettingSet).toHaveBeenCalledWith(
        'Comfy.Keybinding.CurrentPreset',
        'default',
      )
    })

    it('does not reset bindings when resetBindings is false', async () => {
      store.addUserKeybinding(
        new KeybindingImpl({
          commandId: 'test.cmd',
          combo: { key: 'A', ctrl: true },
        }),
      )
      store.currentPresetName = 'vim'

      const service = await getPresetService()
      await service.switchToDefaultPreset({ resetBindings: false })

      expect(Object.keys(store.getUserKeybindings())).toHaveLength(1)
      expect(store.currentPresetName).toBe('default')
      expect(store.savedPresetData).toBeNull()
    })
  })

  describe('loadPreset error handling', () => {
    it('throws when API returns non-ok response', async () => {
      vi.mocked(api.getUserData).mockResolvedValueOnce(
        new Response(null, { status: 404 }),
      )

      const service = await getPresetService()
      await expect(service.loadPreset('missing')).rejects.toThrow(
        'g.keybindingPresets.loadPresetFailed',
      )
    })

    it('throws when response contains invalid JSON', async () => {
      vi.mocked(api.getUserData).mockResolvedValueOnce(
        new Response('not-json{{{', { status: 200 }),
      )

      const service = await getPresetService()
      await expect(service.loadPreset('bad-json')).rejects.toThrow()
    })

    it('throws when Zod validation fails', async () => {
      vi.mocked(api.getUserData).mockResolvedValueOnce(
        new Response(JSON.stringify({ name: 'valid', wrongField: true }), {
          status: 200,
        }),
      )

      const service = await getPresetService()
      await expect(service.loadPreset('bad-schema')).rejects.toThrow(
        'g.keybindingPresets.invalidPresetFile',
      )
    })
  })
})

vi.mock(import('@/scripts/app'))
