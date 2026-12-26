import { UnauthorizedError } from '@comfyorg/api-client/ComfyApi'
import type { Keybinding } from '@comfyorg/keybindings/types'
import type { LinkReleaseTriggerAction } from '@comfyorg/settings-core/searchBoxTypes'
import { getSettingInfo } from '@comfyorg/settings-core/settingStore'
import type { SettingParams, Settings } from '@comfyorg/settings-core/types'
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import { beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest'

import { useSettingStore } from '@/platform/settings/settingStore'
import { api } from '@/scripts/api'
import type { NodeBadgeMode } from '@/types/nodeSource'

vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@comfyorg/telemetry/reportError'))

vi.mock(import('@/scripts/api'))

describe('useSettingStore', () => {
  let store: ReturnType<typeof useSettingStore>

  beforeEach(() => {
    store = useSettingStore()
  })

  it('preserves enum types when reading settings', () => {
    expectTypeOf<
      Settings['Comfy.NodeBadge.NodeIdBadgeMode']
    >().toEqualTypeOf<NodeBadgeMode>()
    expectTypeOf<
      Settings['Comfy.LinkRelease.Action']
    >().toEqualTypeOf<LinkReleaseTriggerAction>()
  })

  it('should initialize with empty settings', () => {
    expect(store.settingValues).toEqual({})
    expect(store.settingsById).toEqual({})
  })

  describe('extension callbacks', () => {
    it('keeps core callbacks immediate while applying the latest extension value once at readiness', async () => {
      store.deferExtensionSettingCallbacks(new AbortController().signal)
      const coreCallback = vi.fn()
      const extensionCallback = vi.fn()
      store.addSetting({
        id: 'Comfy.Locale',
        name: 'Locale',
        type: 'text',
        defaultValue: 'en',
        onChange: coreCallback,
      })
      store.addExtensionSetting({
        id: 'Comfy.Validation.Workflows',
        name: 'Validation',
        type: 'boolean',
        defaultValue: false,
        onChange: extensionCallback,
      })

      await store.applySettingLocally('Comfy.Validation.Workflows', true)

      expect(coreCallback).toHaveBeenCalledExactlyOnceWith('en', undefined)
      expect(store.get('Comfy.Validation.Workflows')).toBe(true)
      expect(extensionCallback).not.toHaveBeenCalled()

      await store.activateExtensionSettingCallbacks()
      await store.activateExtensionSettingCallbacks()

      expect(extensionCallback).toHaveBeenCalledExactlyOnceWith(true, undefined)

      await store.applySettingLocally('Comfy.Validation.Workflows', false)

      expect(extensionCallback).toHaveBeenLastCalledWith(false, true)
    })

    it('preserves the current editor callbacks when an aborted loader resumes', async () => {
      const staleEditor = new AbortController()
      staleEditor.abort()
      store.deferExtensionSettingCallbacks(new AbortController().signal)
      const onChange = vi.fn()
      store.addExtensionSetting({
        id: 'Comfy.Validation.Workflows',
        name: 'Validation',
        type: 'boolean',
        defaultValue: false,
        onChange,
      })

      store.deferExtensionSettingCallbacks(staleEditor.signal)
      await store.activateExtensionSettingCallbacks()

      expect(onChange).toHaveBeenCalledExactlyOnceWith(false, undefined)

      await store.applySettingLocally('Comfy.Validation.Workflows', true)

      expect(onChange).toHaveBeenLastCalledWith(true, false)
    })

    it('activates late registrations immediately', async () => {
      store.deferExtensionSettingCallbacks(new AbortController().signal)
      await store.activateExtensionSettingCallbacks()
      const onChange = vi.fn()

      store.addExtensionSetting({
        id: 'Comfy.Validation.Workflows',
        name: 'Validation',
        type: 'boolean',
        defaultValue: true,
        onChange,
      })

      expect(onChange).toHaveBeenCalledExactlyOnceWith(true, undefined)
    })

    it('awaits async callbacks before completing activation', async () => {
      store.deferExtensionSettingCallbacks(new AbortController().signal)
      let finishCallback = () => {}
      const callback = new Promise<void>((resolve) => {
        finishCallback = resolve
      })
      store.addExtensionSetting({
        id: 'Comfy.Validation.Workflows',
        name: 'Validation',
        type: 'boolean',
        defaultValue: false,
        onChange: () => callback,
      })
      const activated = vi.fn()

      const activation = store
        .activateExtensionSettingCallbacks()
        .then(activated)
      await Promise.resolve()
      expect(activated).not.toHaveBeenCalled()
      finishCallback()
      await activation

      expect(activated).toHaveBeenCalledOnce()
    })

    it('discards pending callbacks when the editor is disposed', async () => {
      const editor = new AbortController()
      store.deferExtensionSettingCallbacks(editor.signal)
      const onChange = vi.fn()
      store.addExtensionSetting({
        id: 'Comfy.Validation.Workflows',
        name: 'Validation',
        type: 'boolean',
        defaultValue: false,
        onChange,
      })

      editor.abort()
      await store.activateExtensionSettingCallbacks()
      await store.applySettingLocally('Comfy.Validation.Workflows', true)

      expect(onChange).not.toHaveBeenCalled()
    })

    it.for([
      {
        failure: 'synchronous',
        fail: () => {
          throw new Error('broken')
        },
      },
      {
        failure: 'asynchronous',
        fail: () => Promise.reject(new Error('broken')),
      },
    ])('isolates a $failure callback failure', async ({ fail }) => {
      store.deferExtensionSettingCallbacks(new AbortController().signal)
      const healthyCallback = vi.fn()
      store.addExtensionSetting({
        id: 'Comfy.Locale',
        name: 'Locale',
        type: 'text',
        defaultValue: 'en',
        onChange: fail,
      })
      store.addExtensionSetting({
        id: 'Comfy.Validation.Workflows',
        name: 'Validation',
        type: 'boolean',
        defaultValue: true,
        onChange: healthyCallback,
      })

      await store.activateExtensionSettingCallbacks()

      expect(healthyCallback).toHaveBeenCalledExactlyOnceWith(true, undefined)
      expect(reportError).toHaveBeenCalledExactlyOnceWith(new Error('broken'), {
        errorType: 'failure_running_extension_setting_callback',
        surface: 'platform',
        level: 'warning',
        tags: { setting: 'Comfy.Locale' },
      })
    })
  })

  describe('load', () => {
    it('should load settings from API', async () => {
      const mockSettings = { 'Comfy.Locale': 'value' }
      vi.mocked(api.getSettings).mockResolvedValue(
        mockSettings as Partial<Settings> as Settings,
      )

      await store.load()

      expect(store.settingValues).toEqual(mockSettings)
      expect(api.getSettings).toHaveBeenCalled()
    })

    it('loads settings without the shared status retry stacking on its own backoff', async () => {
      vi.mocked(api.getSettings).mockResolvedValue({} as Settings)

      await store.load()

      expect(api.getSettings).toHaveBeenCalledWith({ skipStatusRetry: true })
    })

    describe('Canvas Navigation override migration', () => {
      const NAV = 'Comfy.Canvas.NavigationMode'
      const LEFT = 'Comfy.Canvas.LeftMouseClickBehavior'
      const WHEEL = 'Comfy.Canvas.MouseWheelScroll'

      const loadWith = async (persisted: Record<string, unknown>) => {
        vi.mocked(api.getSettings).mockResolvedValue(persisted as Settings)
        await store.load()
      }

      it('supplies both overrides for a stored preset', async () => {
        await loadWith({ [NAV]: 'standard' })

        expect(api.storeSettings).toHaveBeenCalledWith({
          [LEFT]: 'select',
          [WHEEL]: 'panning',
        })
        expect(store.settingValues).toMatchObject({
          [NAV]: 'standard',
          [LEFT]: 'select',
          [WHEEL]: 'panning',
        })
      })

      it('supplies only the override that is missing', async () => {
        await loadWith({ [NAV]: 'standard', [WHEEL]: 'zoom' })

        expect(api.storeSettings).toHaveBeenCalledWith({ [LEFT]: 'select' })
        expect(store.settingValues[WHEEL]).toBe('zoom')
      })

      it('leaves a stored custom mode alone', async () => {
        await loadWith({ [NAV]: 'custom' })

        expect(api.storeSettings).not.toHaveBeenCalled()
        expect(store.settingValues[LEFT]).toBeUndefined()
      })

      it('leaves a profile with both overrides alone', async () => {
        await loadWith({
          [NAV]: 'legacy',
          [LEFT]: 'select',
          [WHEEL]: 'panning',
        })

        expect(api.storeSettings).not.toHaveBeenCalled()
      })

      it('writes nothing for a profile with no stored mode', async () => {
        await loadWith({})

        expect(api.storeSettings).not.toHaveBeenCalled()
      })

      // GraphCanvas rethrows `error` before registering any core setting, so a
      // rejection here would leave the app unable to start.
      it('leaves the store loadable when the write fails', async () => {
        vi.mocked(api.storeSettings).mockRejectedValue(new Error('offline'))

        await loadWith({ [NAV]: 'standard' })

        expect(store.error).toBeUndefined()
        expect(store.isReady).toBe(true)
        expect(store.settingValues[LEFT]).toBe('select')
      })
    })

    it('leaves the store loadable when the zoom threshold write fails', async () => {
      vi.mocked(api.storeSetting).mockRejectedValue(new Error('offline'))
      vi.mocked(api.getSettings).mockResolvedValue({
        'LiteGraph.Canvas.LowQualityRenderingZoomThreshold': 0.6,
      } as Partial<Settings> as Settings)

      await store.load()

      expect(store.error).toBeUndefined()
      expect(store.isReady).toBe(true)
      expect(store.settingValues['LiteGraph.Canvas.MinFontSizeForLOD']).toBe(8)
    })

    it('keeps a 401 as the error without retrying or reporting it', async () => {
      const unauthorized = new UnauthorizedError(
        'Failed to load settings: 401 Unauthorized',
      )
      vi.mocked(api.getSettings).mockRejectedValue(unauthorized)

      await store.load()

      expect(api.getSettings).toHaveBeenCalledTimes(1)
      expect(store.error).toBe(unauthorized)
      expect(reportError).not.toHaveBeenCalled()
    })

    it('still reports a load failure that is not a 401', async () => {
      store.addSetting({
        id: 'Comfy.Locale',
        name: 'Comfy.Locale',
        type: 'text',
        defaultValue: 'default',
      })

      await store.load()

      expect(reportError).toHaveBeenCalledExactlyOnceWith(store.error, {
        surface: 'platform',
        errorType: 'error_loading_settings',
      })
    })

    it('should set error if settings are loaded after registration', async () => {
      const setting: SettingParams = {
        id: 'Comfy.Locale',
        name: 'Comfy.Locale',
        type: 'text',
        defaultValue: 'default',
      }
      store.addSetting(setting)

      await store.load()

      expect(store.error).toBeInstanceOf(Error)
      expect(store.error).toHaveProperty(
        'message',
        'Setting values must be loaded before any setting is registered.',
      )
    })
  })

  describe('addSetting', () => {
    it('should register a new setting', () => {
      const setting: SettingParams = {
        id: 'Comfy.Locale',
        name: 'Comfy.Locale',
        type: 'text',
        defaultValue: 'default',
      }

      store.addSetting(setting)

      expect(store.settingsById['Comfy.Locale']).toEqual(setting)
    })

    it('should warn and skip for duplicate setting ID', () => {
      const setting: SettingParams = {
        id: 'Comfy.Locale',
        name: 'Comfy.Locale',
        type: 'text',
        defaultValue: 'default',
      }

      store.addSetting(setting)
      store.addSetting(setting)

      expect(console.warn).toHaveBeenCalledWith(
        'Setting already registered: Comfy.Locale',
      )
    })

    it('should migrate deprecated values', () => {
      const setting: SettingParams = {
        id: 'Comfy.Locale',
        name: 'Comfy.Locale',
        type: 'text',
        defaultValue: 'default',
        migrateDeprecatedValue: (val: unknown) => (val as string).toUpperCase(),
      }

      store.settingValues['Comfy.Locale'] = 'oldvalue'
      store.addSetting(setting)

      expect(store.settingValues['Comfy.Locale']).toBe('OLDVALUE')
    })
  })

  describe('getDefaultValue', () => {
    beforeEach(() => {
      // Set up installed version for most tests
      store.settingValues['Comfy.InstalledVersion'] = '1.30.0'
    })

    it('should return regular default value when no defaultsByInstallVersion', () => {
      const setting: SettingParams = {
        id: 'Comfy.Locale',
        name: 'Test Setting',
        type: 'text',
        defaultValue: 'regular-default',
      }
      store.addSetting(setting)

      const result = store.getDefaultValue('Comfy.Locale')
      expect(result).toBe('regular-default')
    })

    it('should return versioned default when user version matches', () => {
      const setting: SettingParams = {
        id: 'Comfy.Locale',
        name: 'Test Setting',
        type: 'text',
        defaultValue: 'regular-default',
        defaultsByInstallVersion: {
          '1.21.3': 'version-1.21.3-default',
          '1.40.3': 'version-1.40.3-default',
        },
      }
      store.addSetting(setting)

      const result = store.getDefaultValue('Comfy.Locale')
      // installedVersion is 1.30.0, so should get 1.21.3 default
      expect(result).toBe('version-1.21.3-default')
    })

    it('should return regular default when user version is lower than all versioned defaults', () => {
      store.settingValues['Comfy.InstalledVersion'] = '1.10.0'

      const setting: SettingParams = {
        id: 'Comfy.Locale',
        name: 'Test Setting',
        type: 'text',
        defaultValue: 'regular-default',
        defaultsByInstallVersion: {
          '1.21.3': 'version-1.21.3-default',
          '1.40.3': 'version-1.40.3-default',
        },
      }
      store.addSetting(setting)

      const result = store.getDefaultValue('Comfy.Locale')
      // installedVersion is 1.10.0, lower than all versioned defaults
      expect(result).toBe('regular-default')
    })

    it('should return regular default when no installed version (existing users)', () => {
      // Clear installed version to simulate existing user
      delete store.settingValues['Comfy.InstalledVersion']

      const setting: SettingParams = {
        id: 'Comfy.Locale',
        name: 'Test Setting',
        type: 'text',
        defaultValue: 'regular-default',
        defaultsByInstallVersion: {
          '1.21.3': 'version-1.21.3-default',
          '1.40.3': 'version-1.40.3-default',
        },
      }
      store.addSetting(setting)

      const result = store.getDefaultValue('Comfy.Locale')
      // No installed version, should use backward compatibility
      expect(result).toBe('regular-default')
    })

    it.for([
      {
        setting: {
          id: 'Comfy.EnableTooltips',
          name: 'Tooltips',
          type: 'boolean',
          defaultValue: true,
          defaultsByInstallVersion: { '1.21.3': false },
        } satisfies SettingParams<boolean>,
        expected: false,
      },
      {
        setting: {
          id: 'Comfy.Graph.ZoomSpeed',
          name: 'Zoom speed',
          type: 'number',
          defaultValue: 1,
          defaultsByInstallVersion: { '1.21.3': 0 },
        } satisfies SettingParams<number>,
        expected: 0,
      },
      {
        setting: {
          id: 'Comfy.Locale',
          name: 'Locale',
          type: 'text',
          defaultValue: 'en',
          defaultsByInstallVersion: { '1.21.3': '' },
        } satisfies SettingParams<string>,
        expected: '',
      },
    ])(
      'should return a falsy versioned default ($expected)',
      ({ setting, expected }) => {
        store.addSetting(setting)

        expect(store.getDefaultValue(setting.id)).toBe(expected)
      },
    )

    it('should handle function-based regular defaults with versioned defaults', () => {
      store.settingValues['Comfy.InstalledVersion'] = '1.10.0'

      const setting: SettingParams = {
        id: 'Comfy.Locale',
        name: 'Test Setting',
        type: 'text',
        defaultValue: () => 'dynamic-regular-default',
        defaultsByInstallVersion: {
          '1.21.3': 'version-1.21.3-default',
          '1.40.3': 'version-1.40.3-default',
        },
      }
      store.addSetting(setting)

      const result = store.getDefaultValue('Comfy.Locale')
      // installedVersion is 1.10.0, should fallback to function-based regular default
      expect(result).toBe('dynamic-regular-default')
    })

    it('should handle complex version comparison correctly', () => {
      const setting: SettingParams = {
        id: 'Comfy.Locale',
        name: 'Test Setting',
        type: 'text',
        defaultValue: 'regular-default',
        defaultsByInstallVersion: {
          '1.21.3': 'version-1.21.3-default',
          '1.21.10': 'version-1.21.10-default',
          '1.40.3': 'version-1.40.3-default',
        },
      }
      store.addSetting(setting)

      // Test with 1.21.5 - should get 1.21.3 default
      store.settingValues['Comfy.InstalledVersion'] = '1.21.5'
      expect(store.getDefaultValue('Comfy.Locale')).toBe(
        'version-1.21.3-default',
      )

      // Test with 1.21.15 - should get 1.21.10 default
      store.settingValues['Comfy.InstalledVersion'] = '1.21.15'
      expect(store.getDefaultValue('Comfy.Locale')).toBe(
        'version-1.21.10-default',
      )

      // Test with 1.21.3 exactly - should get 1.21.3 default
      store.settingValues['Comfy.InstalledVersion'] = '1.21.3'
      expect(store.getDefaultValue('Comfy.Locale')).toBe(
        'version-1.21.3-default',
      )
    })

    it('should work with get() method using versioned defaults', () => {
      const setting: SettingParams = {
        id: 'Comfy.Locale',
        name: 'Test Setting',
        type: 'text',
        defaultValue: 'regular-default',
        defaultsByInstallVersion: {
          '1.21.3': 'version-1.21.3-default',
          '1.40.3': 'version-1.40.3-default',
        },
      }
      store.addSetting(setting)

      // get() should use getDefaultValue internally
      const result = store.get('Comfy.Locale')
      expect(result).toBe('version-1.21.3-default')
    })

    it('should handle mixed function and static versioned defaults', () => {
      const setting: SettingParams = {
        id: 'Comfy.Locale',
        name: 'Test Setting',
        type: 'text',
        defaultValue: 'regular-default',
        defaultsByInstallVersion: {
          '1.21.3': () => 'dynamic-1.21.3-default',
          '1.40.3': 'static-1.40.3-default',
        },
      }
      store.addSetting(setting)

      // Test with 1.30.0 - should get dynamic 1.21.3 default
      store.settingValues['Comfy.InstalledVersion'] = '1.30.0'
      expect(store.getDefaultValue('Comfy.Locale')).toBe(
        'dynamic-1.21.3-default',
      )

      // Test with 1.50.0 - should get static 1.40.3 default
      store.settingValues['Comfy.InstalledVersion'] = '1.50.0'
      expect(store.getDefaultValue('Comfy.Locale')).toBe(
        'static-1.40.3-default',
      )
    })

    it('should handle version sorting correctly', () => {
      const setting: SettingParams = {
        id: 'Comfy.Locale',
        name: 'Test Setting',
        type: 'text',
        defaultValue: 'regular-default',
        defaultsByInstallVersion: {
          '1.40.3': 'version-1.40.3-default',
          '1.21.3': 'version-1.21.3-default', // Unsorted order
          '1.35.0': 'version-1.35.0-default',
        },
      }
      store.addSetting(setting)

      // Test with 1.37.0 - should get 1.35.0 default (highest version <= 1.37.0)
      store.settingValues['Comfy.InstalledVersion'] = '1.37.0'
      expect(store.getDefaultValue('Comfy.Locale')).toBe(
        'version-1.35.0-default',
      )
    })
  })

  describe('get and set', () => {
    it('should get default value when setting not exists', () => {
      const setting: SettingParams = {
        id: 'Comfy.Locale',
        name: 'Comfy.Locale',
        type: 'text',
        defaultValue: 'default',
      }
      store.addSetting(setting)

      expect(store.get('Comfy.Locale')).toBe('default')
    })

    it('should set value and trigger onChange', async () => {
      const onChangeMock = vi.fn()
      const settingChangedMock = vi.fn()
      store.onSettingChanged(settingChangedMock)
      const setting: SettingParams = {
        id: 'Comfy.Locale',
        name: 'Comfy.Locale',
        type: 'text',
        defaultValue: 'default',
        onChange: onChangeMock,
      }
      store.addSetting(setting)
      // Adding the new setting should trigger onChange
      expect(onChangeMock).toHaveBeenCalledTimes(1)
      expect(settingChangedMock).toHaveBeenCalledWith({
        id: 'Comfy.Locale',
        value: 'default',
        oldValue: undefined,
      })

      await store.set('Comfy.Locale', 'newvalue')

      expect(store.get('Comfy.Locale')).toBe('newvalue')
      expect(onChangeMock).toHaveBeenCalledWith('newvalue', 'default')
      expect(onChangeMock).toHaveBeenCalledTimes(2)
      expect(settingChangedMock).toHaveBeenLastCalledWith({
        id: 'Comfy.Locale',
        value: 'newvalue',
        oldValue: 'default',
      })
      expect(api.storeSetting).toHaveBeenCalledWith('Comfy.Locale', 'newvalue')

      // Set a different value, it should trigger onChange
      await store.set('Comfy.Locale', 'differentvalue')
      expect(onChangeMock).toHaveBeenCalledWith('differentvalue', 'newvalue')
      expect(onChangeMock).toHaveBeenCalledTimes(3)
      expect(settingChangedMock).toHaveBeenCalledTimes(3)
      expect(api.storeSetting).toHaveBeenCalledWith(
        'Comfy.Locale',
        'differentvalue',
      )
    })

    it('announces both sides of a refused revertible setting write', async () => {
      const key = 'Comfy.Extension.DisabledPacks'
      store.settingValues[key] = ['/extensions/saved/']
      store.addSetting({
        id: key,
        name: key,
        type: 'hidden',
        defaultValue: [],
      })
      const changes: unknown[] = []
      store.onSettingChanged(({ value }) => changes.push(value))
      vi.mocked(api.storeSetting).mockResolvedValue(
        new Response(null, { status: 400, statusText: 'Bad Request' }),
      )

      expect(
        await store.setWithOutcome(key, ['/extensions/rejected/']),
      ).toEqual({
        status: 'refused',
        statusCode: 400,
        statusText: 'Bad Request',
      })

      expect(api.storeSetting).toHaveBeenCalledWith(key, [
        '/extensions/rejected/',
      ])
      expect(store.get(key)).toEqual(['/extensions/saved/'])
      expect(changes).toEqual([
        ['/extensions/rejected/'],
        ['/extensions/saved/'],
      ])
    })

    it('retains a revertible setting write after an indeterminate response', async () => {
      const key = 'Comfy.Extension.DisabledPacks'
      store.settingValues[key] = ['/extensions/saved/']
      vi.mocked(api.storeSetting).mockResolvedValue(
        new Response(null, { status: 500, statusText: 'Server Error' }),
      )

      expect(await store.setWithOutcome(key, ['/extensions/pending/'])).toEqual(
        {
          status: 'indeterminate',
          statusCode: 500,
          statusText: 'Server Error',
        },
      )
      expect(store.get(key)).toEqual(['/extensions/pending/'])
    })

    it('awaits an onChange handler before persisting the value', async () => {
      const order: string[] = []
      vi.mocked(api.storeSetting).mockImplementation(async () => {
        order.push('storeSetting')
        return new Response()
      })
      store.addSetting({
        id: 'Comfy.Locale',
        name: 'Comfy.Locale',
        type: 'text',
        defaultValue: 'default',
        onChange: async (_value, old) => {
          if (!old) return
          await Promise.resolve()
          order.push('onChange')
        },
      })

      await store.set('Comfy.Locale', 'newvalue')

      expect(order).toEqual(['onChange', 'storeSetting'])
    })

    // onChange is extension-facing, and set() persists only after awaiting it,
    // so an unisolated failure would discard the user's change unsaved.
    it.for([
      {
        label: 'rejects',
        onChange: async () => {
          throw new Error('extension blew up')
        },
      },
      {
        label: 'throws synchronously',
        onChange: () => {
          throw new Error('extension blew up')
        },
      },
    ])('persists the value when a handler $label', async ({ onChange }) => {
      store.addSetting({
        id: 'Comfy.Locale',
        name: 'Comfy.Locale',
        type: 'text',
        defaultValue: 'default',
        onChange,
      })

      expect(await store.set('Comfy.Locale', 'newvalue')).toEqual({
        status: 'saved',
      })

      expect(api.storeSetting).toHaveBeenCalledWith('Comfy.Locale', 'newvalue')
      expect(store.get('Comfy.Locale')).toBe('newvalue')
    })

    it('does not persist a value a newer set() has superseded', async () => {
      let releaseFirst = () => {}
      const firstHandlerGate = new Promise<void>((resolve) => {
        releaseFirst = resolve
      })
      let isFirstChange = true
      store.addSetting({
        id: 'Comfy.Locale',
        name: 'Comfy.Locale',
        type: 'text',
        defaultValue: 'default',
        onChange: async (_value, old) => {
          if (!old || !isFirstChange) return
          isFirstChange = false
          await firstHandlerGate
        },
      })

      const stalled = store.set('Comfy.Locale', 'first')
      await store.set('Comfy.Locale', 'second')
      releaseFirst()
      await stalled

      expect(store.get('Comfy.Locale')).toBe('second')
      expect(api.storeSetting).toHaveBeenLastCalledWith(
        'Comfy.Locale',
        'second',
      )
    })

    it('exposes the new value to onChange handlers', async () => {
      const observed: unknown[] = []
      store.addSetting({
        id: 'Comfy.Locale',
        name: 'Comfy.Locale',
        type: 'text',
        defaultValue: 'default',
        onChange: () => {
          observed.push(store.get('Comfy.Locale'))
        },
      })

      await store.set('Comfy.Locale', 'newvalue')

      expect(observed).toEqual(['default', 'newvalue'])
    })

    it('tracks visible settings with values by default', async () => {
      store.addSetting({
        id: 'Comfy.Locale',
        name: 'Comfy.Locale',
        type: 'text',
        defaultValue: 'default',
      })

      await store.set('Comfy.Locale', 'newvalue')

      expect(useTelemetry()?.trackSettingChanged).toHaveBeenCalledWith({
        setting_id: 'Comfy.Locale',
        previous_value: 'default',
        new_value: 'newvalue',
      })
    })

    it('does not track hidden settings by default', async () => {
      store.addSetting({
        id: 'Comfy.Locale',
        name: 'Comfy.Locale',
        type: 'hidden',
        defaultValue: 'default',
      })

      await store.set('Comfy.Locale', 'newvalue')

      expect(useTelemetry()?.trackSettingChanged).not.toHaveBeenCalled()
    })

    it('does not track visible settings that opt out', async () => {
      store.addSetting({
        id: 'Comfy.Locale',
        name: 'Comfy.Locale',
        type: 'text',
        defaultValue: 'default',
        telemetry: { trackChanges: false },
      })

      await store.set('Comfy.Locale', 'newvalue')

      expect(useTelemetry()?.trackSettingChanged).not.toHaveBeenCalled()
    })

    it('tracks visible settings without values when values opt out', async () => {
      store.addSetting({
        id: 'Comfy.Locale',
        name: 'Comfy.Locale',
        type: 'text',
        defaultValue: 'default',
        telemetry: { includeValues: false },
      })

      await store.set('Comfy.Locale', 'newvalue')

      expect(useTelemetry()?.trackSettingChanged).toHaveBeenCalledWith({
        setting_id: 'Comfy.Locale',
      })
    })

    it('tracks hidden settings that opt in, without shipping values by default', async () => {
      store.addSetting({
        id: 'Comfy.Locale',
        name: 'Comfy.Locale',
        type: 'hidden',
        defaultValue: 'default',
        telemetry: { trackChanges: true },
      })

      await store.set('Comfy.Locale', 'newvalue')
      expect(useTelemetry()?.trackSettingChanged).toHaveBeenCalledWith({
        setting_id: 'Comfy.Locale',
      })

      // Setting the same value again is a no-op and should not re-emit
      await store.set('Comfy.Locale', 'newvalue')
      expect(useTelemetry()?.trackSettingChanged).toHaveBeenCalledTimes(1)
    })

    it('ships previous/new values when the setting opts into includeValues', async () => {
      store.addSetting({
        id: 'Comfy.ColorPalette',
        name: 'The active color palette id',
        type: 'hidden',
        defaultValue: 'dark',
        telemetry: { trackChanges: true, includeValues: true },
      })

      await store.set('Comfy.ColorPalette', 'light')

      expect(useTelemetry()?.trackSettingChanged).toHaveBeenCalledWith({
        setting_id: 'Comfy.ColorPalette',
        previous_value: 'dark',
        new_value: 'light',
      })
    })

    it.for([
      {
        status: 400,
        statusText: 'Bad Request',
        outcome: 'refused',
        kept: 'saved',
      },
      {
        status: 500,
        statusText: 'Server Error',
        outcome: 'indeterminate',
        kept: 'unsaved',
      },
    ])(
      'reports a set the server answers with $status as $outcome and keeps the $kept value',
      async ({ status, statusText, outcome, kept }) => {
        store.settingValues['Comfy.Locale'] = 'saved'
        vi.mocked(api.storeSetting).mockResolvedValue(
          new Response(null, { status, statusText }),
        )

        expect(await store.set('Comfy.Locale', 'unsaved')).toEqual({
          status: outcome,
          statusCode: status,
          statusText,
        })
        expect(store.get('Comfy.Locale')).toBe(kept)
      },
    )

    it('does not track telemetry when persistence fails', async () => {
      store.addSetting({
        id: 'Comfy.Locale',
        name: 'Comfy.Locale',
        type: 'text',
        defaultValue: 'default',
        telemetry: { trackChanges: true },
      })
      vi.mocked(api.storeSetting).mockRejectedValueOnce(new Error('failed'))

      await expect(store.set('Comfy.Locale', 'newvalue')).rejects.toThrow(
        'failed',
      )

      expect(useTelemetry()?.trackSettingChanged).not.toHaveBeenCalled()
    })

    describe('object mutation prevention', () => {
      beforeEach(() => {
        const setting: SettingParams = {
          id: 'Comfy.NodeLibrary.BookmarksCustomization',
          name: 'Test setting',
          type: 'hidden',
          defaultValue: {},
        }
        store.addSetting(setting)
      })

      it('should prevent mutations of objects after set', async () => {
        const originalObject = {
          folder: { icon: 'bookmark', color: 'blue' },
        }

        await store.set(
          'Comfy.NodeLibrary.BookmarksCustomization',
          originalObject,
        )

        originalObject.folder.icon = 'changed'
        originalObject.folder.color = 'red'

        const storedValue = store.get(
          'Comfy.NodeLibrary.BookmarksCustomization',
        )

        expect(storedValue).toEqual({
          folder: { icon: 'bookmark', color: 'blue' },
        })
      })

      it('should prevent mutations of retrieved objects', async () => {
        const initialValue = {
          folder: { icon: 'bookmark', color: 'blue' },
        }

        await store.set(
          'Comfy.NodeLibrary.BookmarksCustomization',
          initialValue,
        )

        const retrievedValue = store.get(
          'Comfy.NodeLibrary.BookmarksCustomization',
        )
        retrievedValue.folder.icon = 'changed'
        retrievedValue.folder.color = 'red'

        const newRetrievedValue = store.get(
          'Comfy.NodeLibrary.BookmarksCustomization',
        )

        expect(newRetrievedValue).toEqual({
          folder: { icon: 'bookmark', color: 'blue' },
        })
      })

      it('should prevent mutations of arrays after set', async () => {
        const binding: Keybinding = {
          commandId: 'Comfy.Test',
          combo: { key: 'a' },
        }
        const originalArray: Keybinding[] = [binding]

        await store.set('Comfy.Keybinding.NewBindings', originalArray)

        originalArray.push({ commandId: 'Comfy.Other', combo: { key: 'b' } })
        binding.combo.key = 'changed'

        const storedValue = store.get('Comfy.Keybinding.NewBindings')

        expect(storedValue).toEqual([
          { commandId: 'Comfy.Test', combo: { key: 'a' } },
        ])
      })

      it('should prevent mutations of retrieved arrays', async () => {
        const initialArray: Keybinding[] = [
          { commandId: 'Comfy.Test', combo: { key: 'a' } },
        ]

        await store.set('Comfy.Keybinding.NewBindings', initialArray)

        const retrievedArray = store.get('Comfy.Keybinding.NewBindings')
        retrievedArray.push({
          commandId: 'Comfy.Other',
          combo: { key: 'b' },
        })
        retrievedArray[0].combo.key = 'changed'

        const newRetrievedValue = store.get('Comfy.Keybinding.NewBindings')

        expect(newRetrievedValue).toEqual([
          { commandId: 'Comfy.Test', combo: { key: 'a' } },
        ])
      })
    })
  })

  describe('setInBackground', () => {
    beforeEach(() => {
      store.addSetting({
        id: 'Comfy.Queue.History.Expanded',
        name: 'Queue history expanded',
        type: 'hidden',
        defaultValue: false,
      })
    })

    it('reports a failed save once as a warning and keeps the new value', async () => {
      const timeout = new DOMException('Fetch timeout', 'TimeoutError')
      vi.mocked(api.storeSetting).mockRejectedValueOnce(timeout)

      store.setInBackground('Comfy.Queue.History.Expanded', true)
      await vi.waitFor(() => expect(reportError).toHaveBeenCalledTimes(1))

      expect(reportError).toHaveBeenCalledWith(timeout, {
        surface: 'platform',
        errorType: 'failure_writing_setting',
        level: 'warning',
        sentryMode: 'once_per_page',
        tags: { setting: 'Comfy.Queue.History.Expanded' },
      })
      expect(store.get('Comfy.Queue.History.Expanded')).toBe(true)
    })

    it('reports only the first failed save on a page', async () => {
      vi.mocked(api.storeSetting)
        .mockRejectedValueOnce(
          new DOMException('Fetch timeout', 'TimeoutError'),
        )
        .mockRejectedValueOnce(
          new DOMException('Fetch timeout', 'TimeoutError'),
        )

      store.setInBackground('Comfy.Queue.History.Expanded', true)
      await vi.waitFor(() => expect(reportError).toHaveBeenCalledTimes(1))
      store.setInBackground('Comfy.Queue.History.Expanded', false)
      await vi.waitFor(() => expect(api.storeSetting).toHaveBeenCalledTimes(2))
      await vi.advanceTimersByTimeAsync(0)

      expect(reportError).toHaveBeenCalledTimes(1)
      expect(store.get('Comfy.Queue.History.Expanded')).toBe(false)
    })

    it('does not report a save the session ended for', async () => {
      vi.mocked(api.storeSetting).mockRejectedValueOnce(
        new UnauthorizedError('Session ended'),
      )

      store.setInBackground('Comfy.Queue.History.Expanded', true)
      await vi.waitFor(() => expect(api.storeSetting).toHaveBeenCalled())
      await vi.advanceTimersByTimeAsync(0)

      expect(reportError).not.toHaveBeenCalled()
    })

    it('reports a save the server could not confirm (5xx) and keeps the new value', async () => {
      vi.mocked(api.storeSetting).mockResolvedValueOnce(
        new Response(null, { status: 503, statusText: 'Service Unavailable' }),
      )

      store.setInBackground('Comfy.Queue.History.Expanded', true)
      await vi.waitFor(() => expect(reportError).toHaveBeenCalledTimes(1))

      const [error, options] = vi.mocked(reportError).mock.calls[0]
      expect(error).toBeInstanceOf(Error)
      expect((error as Error).message).toContain('503')
      expect(options).toEqual({
        surface: 'platform',
        errorType: 'failure_writing_setting',
        level: 'warning',
        sentryMode: 'once_per_page',
        tags: { setting: 'Comfy.Queue.History.Expanded', status_code: 503 },
      })
      expect(store.get('Comfy.Queue.History.Expanded')).toBe(true)
    })

    it('shares the once-per-page limit between thrown and 5xx failures', async () => {
      vi.mocked(api.storeSetting)
        .mockRejectedValueOnce(
          new DOMException('Fetch timeout', 'TimeoutError'),
        )
        .mockResolvedValueOnce(new Response(null, { status: 500 }))

      store.setInBackground('Comfy.Queue.History.Expanded', true)
      await vi.waitFor(() => expect(reportError).toHaveBeenCalledTimes(1))
      store.setInBackground('Comfy.Queue.History.Expanded', false)
      await vi.waitFor(() => expect(api.storeSetting).toHaveBeenCalledTimes(2))
      await vi.advanceTimersByTimeAsync(0)

      expect(reportError).toHaveBeenCalledTimes(1)
    })

    it('does not report a 401 response or a refused save', async () => {
      vi.mocked(api.storeSetting)
        .mockResolvedValueOnce(new Response(null, { status: 401 }))
        .mockResolvedValueOnce(new Response(null, { status: 400 }))

      store.setInBackground('Comfy.Queue.History.Expanded', true)
      await vi.waitFor(() => expect(api.storeSetting).toHaveBeenCalledTimes(1))
      await vi.advanceTimersByTimeAsync(0)
      store.setInBackground('Comfy.Queue.History.Expanded', false)
      await vi.waitFor(() => expect(api.storeSetting).toHaveBeenCalledTimes(2))
      await vi.advanceTimersByTimeAsync(0)

      expect(reportError).not.toHaveBeenCalled()
    })
  })

  describe('setManyInBackground', () => {
    beforeEach(() => {
      store.addSetting({
        id: 'Comfy.Release.Version',
        name: 'Release version',
        type: 'hidden',
        defaultValue: '',
      })
      store.addSetting({
        id: 'Comfy.Release.Status',
        name: 'Release status',
        type: 'hidden',
        defaultValue: 'skipped',
      })
    })

    it('reports a failed save once as a warning and keeps the new values', async () => {
      const timeout = new DOMException('Fetch timeout', 'TimeoutError')
      vi.mocked(api.storeSettings).mockRejectedValueOnce(timeout)

      store.setManyInBackground({
        'Comfy.Release.Version': '1.2.3',
        'Comfy.Release.Status': "what's new seen",
      })
      await vi.waitFor(() => expect(reportError).toHaveBeenCalledTimes(1))

      expect(reportError).toHaveBeenCalledWith(timeout, {
        surface: 'platform',
        errorType: 'failure_writing_setting',
        level: 'warning',
        sentryMode: 'once_per_page',
        tags: { setting: 'Comfy.Release.Version' },
      })
      expect(store.get('Comfy.Release.Version')).toBe('1.2.3')
      expect(store.get('Comfy.Release.Status')).toBe("what's new seen")
    })

    it('does not report a save the session ended for', async () => {
      vi.mocked(api.storeSettings).mockRejectedValueOnce(
        new UnauthorizedError('Session ended'),
      )

      store.setManyInBackground({ 'Comfy.Release.Version': '1.2.3' })
      await vi.waitFor(() => expect(api.storeSettings).toHaveBeenCalled())
      await vi.advanceTimersByTimeAsync(0)

      expect(reportError).not.toHaveBeenCalled()
    })

    it.for([
      {
        failure: 'response',
        save: async () => new Response(null, { status: 500 }),
      },
      {
        failure: 'rejection',
        save: () => Promise.reject(new Error('Offline')),
      },
    ])(
      'reports a setting actually sent after filtering unchanged values ($failure)',
      async ({ save }) => {
        await store.set('Comfy.Release.Version', '1.2.3')
        vi.mocked(api.storeSettings).mockImplementationOnce(save)

        store.setManyInBackground({
          'Comfy.Release.Version': '1.2.3',
          'Comfy.Release.Status': "what's new seen",
        })
        await vi.waitFor(() => expect(reportError).toHaveBeenCalledTimes(1))

        expect(api.storeSettings).toHaveBeenCalledWith({
          'Comfy.Release.Status': "what's new seen",
        })
        expect(vi.mocked(reportError).mock.calls[0][1].tags?.setting).toBe(
          'Comfy.Release.Status',
        )
      },
    )

    it('reports a save the server answered with an error status', async () => {
      vi.mocked(api.storeSettings).mockResolvedValueOnce(
        new Response(null, { status: 500, statusText: 'Server Error' }),
      )

      store.setManyInBackground({ 'Comfy.Release.Version': '1.2.3' })
      await vi.waitFor(() => expect(reportError).toHaveBeenCalledTimes(1))

      const [error, options] = vi.mocked(reportError).mock.calls[0]
      expect(error).toHaveProperty('message', expect.stringContaining('500'))
      expect(options).toEqual({
        surface: 'platform',
        errorType: 'failure_writing_setting',
        level: 'warning',
        sentryMode: 'once_per_page',
        tags: { setting: 'Comfy.Release.Version', status_code: 500 },
      })
      expect(store.get('Comfy.Release.Version')).toBe('1.2.3')
    })

    it('does not report a 401 response or a successful save', async () => {
      vi.mocked(api.storeSettings)
        .mockResolvedValueOnce(new Response(null, { status: 401 }))
        .mockResolvedValueOnce(new Response(null, { status: 200 }))

      store.setManyInBackground({ 'Comfy.Release.Version': '1.2.3' })
      await vi.waitFor(() => expect(api.storeSettings).toHaveBeenCalledTimes(1))
      await vi.advanceTimersByTimeAsync(0)
      store.setManyInBackground({ 'Comfy.Release.Version': '1.2.4' })
      await vi.waitFor(() => expect(api.storeSettings).toHaveBeenCalledTimes(2))
      await vi.advanceTimersByTimeAsync(0)

      expect(reportError).not.toHaveBeenCalled()
    })
  })

  describe('setMany', () => {
    it('should set multiple values and make a single API call', async () => {
      const onChange1 = vi.fn()
      const onChange2 = vi.fn()
      store.addSetting({
        id: 'Comfy.Release.Version',
        name: 'Release Version',
        type: 'hidden',
        defaultValue: '',
        onChange: onChange1,
      })
      store.addSetting({
        id: 'Comfy.Release.Status',
        name: 'Release Status',
        type: 'hidden',
        defaultValue: 'skipped',
        onChange: onChange2,
      })
      vi.clearAllMocks()

      await store.setMany({
        'Comfy.Release.Version': '1.0.0',
        'Comfy.Release.Status': 'changelog seen',
      })

      expect(store.get('Comfy.Release.Version')).toBe('1.0.0')
      expect(store.get('Comfy.Release.Status')).toBe('changelog seen')
      expect(onChange1).toHaveBeenCalledWith('1.0.0', '')
      expect(onChange2).toHaveBeenCalledWith('changelog seen', 'skipped')
      expect(api.storeSettings).toHaveBeenCalledTimes(1)
      expect(api.storeSettings).toHaveBeenCalledWith({
        'Comfy.Release.Version': '1.0.0',
        'Comfy.Release.Status': 'changelog seen',
      })
      expect(api.storeSetting).not.toHaveBeenCalled()
    })

    it('tracks only the settings in a batch that opt in', async () => {
      store.addSetting({
        id: 'Comfy.ColorPalette',
        name: 'The active color palette id',
        type: 'hidden',
        defaultValue: 'dark',
        telemetry: { trackChanges: true, includeValues: true },
      })
      store.addSetting({
        id: 'Comfy.Release.Version',
        name: 'Release Version',
        type: 'hidden',
        defaultValue: '',
      })

      await store.setMany({
        'Comfy.ColorPalette': 'light',
        'Comfy.Release.Version': '1.0.0',
      })

      expect(useTelemetry()?.trackSettingChanged).toHaveBeenCalledTimes(1)
      expect(useTelemetry()?.trackSettingChanged).toHaveBeenCalledWith({
        setting_id: 'Comfy.ColorPalette',
        previous_value: 'dark',
        new_value: 'light',
      })
    })

    it('should skip unchanged values', async () => {
      store.addSetting({
        id: 'Comfy.Release.Version',
        name: 'Release Version',
        type: 'hidden',
        defaultValue: '',
      })
      store.addSetting({
        id: 'Comfy.Release.Status',
        name: 'Release Status',
        type: 'hidden',
        defaultValue: 'skipped',
      })
      await store.set('Comfy.Release.Version', 'existing')
      vi.clearAllMocks()

      await store.setMany({
        'Comfy.Release.Version': 'existing',
        'Comfy.Release.Status': 'changelog seen',
      })

      expect(api.storeSettings).toHaveBeenCalledWith({
        'Comfy.Release.Status': 'changelog seen',
      })
    })

    it('should not call API when all values are unchanged', async () => {
      store.addSetting({
        id: 'Comfy.Release.Version',
        name: 'Release Version',
        type: 'hidden',
        defaultValue: '',
      })
      await store.set('Comfy.Release.Version', 'existing')
      vi.clearAllMocks()

      await store.setMany({ 'Comfy.Release.Version': 'existing' })

      expect(api.storeSettings).not.toHaveBeenCalled()
      expect(useTelemetry()?.trackSettingChanged).not.toHaveBeenCalled()
    })
  })
})

describe('getSettingInfo', () => {
  const baseSetting: SettingParams = {
    id: 'Comfy.Locale',
    name: 'Comfy.Locale',
    type: 'text',
    defaultValue: 'default',
  }

  it('should handle settings with explicit category array', () => {
    const setting: SettingParams = {
      ...baseSetting,
      id: 'Comfy.Locale',
      category: ['Main', 'Sub', 'Detail'],
    }

    const result = getSettingInfo(setting)

    expect(result).toEqual({
      category: 'Main',
      subCategory: 'Sub',
    })
  })

  it('should handle settings with id-based categorization', () => {
    const setting: SettingParams = {
      ...baseSetting,
      id: 'Comfy.NodeLibrary.Bookmarks.V2',
    }

    const result = getSettingInfo(setting)

    expect(result).toEqual({
      category: 'Comfy',
      subCategory: 'NodeLibrary',
    })
  })

  it('should use "Other" as default subCategory when missing', () => {
    const setting: SettingParams = {
      ...baseSetting,
      category: ['single'],
    }

    const result = getSettingInfo(setting)

    expect(result).toEqual({
      category: 'single',
      subCategory: 'Other',
    })
  })

  it('should use "Other" as default category when missing', () => {
    const setting: SettingParams = {
      ...baseSetting,
      category: [],
    }

    const result = getSettingInfo(setting)

    expect(result).toEqual({
      category: 'Other',
      subCategory: 'Other',
    })
  })
})
