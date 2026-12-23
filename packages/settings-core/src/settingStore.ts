import { retry } from 'es-toolkit'
import { cloneDeep } from 'es-toolkit/compat'
import { createEventHook, until, useAsyncState } from '@vueuse/core'
import { compare, valid } from 'semver'
import { ref } from 'vue'
import type { Ref } from 'vue'

import { CANVAS_NAVIGATION_PRESETS } from './canvasNavigation'
import type { SettingParams, Settings } from './types'
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import type { SettingChangedMetadata } from '@comfyorg/telemetry/types'

export const getSettingInfo = (setting: SettingParams) => {
  const parts = setting.category || setting.id.split('.')
  return {
    category: parts[0] ?? 'Other',
    subCategory: parts[1] ?? 'Other',
  }
}

interface SettingChange {
  id: string
  value: unknown
  oldValue: unknown
}

interface AppliedSetting<TValue> {
  previousValue: TValue
  newValue: TValue
  writeToken: number
}

type RevertibleSettingId =
  | 'Comfy.Extension.Disabled'
  | 'Comfy.Extension.DisabledPacks'
  | 'Comfy.AgentPanel.OnboardedScopes'
  | 'Comfy.Templates.HasOpenedLibrary'

export type SettingWriteOutcome =
  | { status: 'saved' | 'unchanged' }
  | { status: 'refused'; statusCode: number; statusText: string }
  | { status: 'indeterminate'; statusCode: number; statusText: string }
  | { status: 'unconfirmed'; cause: unknown }

const PRE_STORAGE_REFUSAL_STATUSES = new Set([
  400, 404, 405, 413, 414, 415, 422, 431,
])

function resolveDefaultValue<T>(value: T | (() => T)): T {
  return typeof value === 'function' ? (value as () => T)() : value
}

function tryMigrateDeprecatedValue(
  setting: SettingParams | undefined,
  value: unknown,
) {
  return setting?.migrateDeprecatedValue?.(value) ?? value
}

async function callHandler(
  setting: SettingParams | undefined,
  newValue: unknown,
  oldValue: unknown,
) {
  try {
    await setting?.onChange?.(newValue, oldValue)
  } catch (error) {
    console.warn(`[settings] onChange handler for ${setting?.id} failed`, error)
  }
}

async function onChange(
  setting: SettingParams | undefined,
  newValue: unknown,
  oldValue: unknown,
  notify: (change: SettingChange) => void,
) {
  const handled = callHandler(setting, newValue, oldValue)
  if (setting) {
    notify({ id: setting.id, value: newValue, oldValue })
  }
  await handled
}

async function persistMigration(write: () => Promise<unknown>) {
  try {
    await write()
  } catch (error) {
    console.warn(
      '[settings] Failed to persist migration; retrying on next load',
      error,
    )
  }
}

function settingChangedEvent<K extends keyof Settings>(
  setting: SettingParams | undefined,
  key: K,
  applied: AppliedSetting<Settings[K]>,
): SettingChangedMetadata | undefined {
  if (!setting) return undefined

  const telemetry = setting.telemetry
  const isVisible = setting.type !== 'hidden'
  const trackChanges = telemetry?.trackChanges ?? isVisible
  if (!trackChanges) return undefined

  const includeValues = telemetry?.includeValues ?? isVisible
  return includeValues
    ? {
        setting_id: key,
        previous_value: applied.previousValue,
        new_value: applied.newValue,
      }
    : { setting_id: key }
}

export interface SettingPersistence {
  getSettings(options: { skipStatusRetry: boolean }): Promise<Partial<Settings>>
  storeSetting(
    id: keyof Settings,
    value: Settings[keyof Settings],
  ): Promise<Response>
  storeSettings(settings: Partial<Settings>): Promise<unknown>
}

const LOD_THRESHOLD_FONT_SIZE_PX_AT_DPR_1 = 14

function lodFontSizeMatchingZoomThreshold(zoomThreshold: number): number {
  return Math.round(zoomThreshold * LOD_THRESHOLD_FONT_SIZE_PX_AT_DPR_1)
}

function isSessionEnded(error: unknown): boolean {
  return (
    error instanceof Error && (error as { status?: unknown }).status === 401
  )
}

export function settingStoreSetup(persistence: SettingPersistence) {
  const settingValues: Ref<Partial<Settings>> = ref({})
  const settingsById = ref<Record<string, SettingParams>>({})
  const latestWrite = new Map<keyof Settings, number>()
  const settingChanged = createEventHook<SettingChange>()
  let backgroundWriteFailureReported = false

  const {
    isReady,
    isLoading,
    error,
    execute: loadSettingValues,
  } = useAsyncState(
    async () => {
      if (Object.keys(settingsById.value).length) {
        throw new Error(
          'Setting values must be loaded before any setting is registered.',
        )
      }
      settingValues.value = await retry(
        () => persistence.getSettings({ skipStatusRetry: true }),
        {
          retries: 3,
          delay: (attempt) => Math.min(1000 * Math.pow(2, attempt), 8000),
          shouldRetry: (error) => !isSessionEnded(error),
        },
      )
      await migrateZoomThresholdToFontSize()
      await migrateCanvasNavigationOverrides()
    },
    undefined,
    {
      immediate: false,
      onError: (error) => {
        if (isSessionEnded(error)) return
        reportError(error, {
          surface: 'platform',
          errorType: 'error_loading_settings',
        })
      },
    },
  )

  async function load(): Promise<void> {
    if (isReady.value) return

    if (isLoading.value) {
      await until(isLoading).toBe(false)
      return
    }

    await loadSettingValues()
  }

  function exists(key: keyof Settings) {
    return settingValues.value[key] !== undefined
  }

  async function applySettingLocally<K extends keyof Settings>(
    key: K,
    value: Settings[K],
  ): Promise<AppliedSetting<Settings[K]> | undefined> {
    const clonedValue = cloneDeep(value)
    const newValue = tryMigrateDeprecatedValue(
      settingsById.value[key],
      clonedValue,
    )
    const oldValue = get(key)
    if (newValue === oldValue) return undefined

    const typedNewValue = newValue as Settings[K]
    settingValues.value[key] = typedNewValue
    const writeToken = (latestWrite.get(key) ?? 0) + 1
    latestWrite.set(key, writeToken)

    await onChange(
      settingsById.value[key],
      newValue,
      oldValue,
      settingChanged.trigger,
    )

    if (latestWrite.get(key) !== writeToken) return undefined
    return {
      previousValue: oldValue,
      newValue: typedNewValue,
      writeToken,
    }
  }

  async function revertSettingLocally<K extends keyof Settings>(
    key: K,
    hadValue: boolean,
    applied: AppliedSetting<Settings[K]>,
  ) {
    if (latestWrite.get(key) !== applied.writeToken) return
    if (hadValue) settingValues.value[key] = applied.previousValue
    else delete settingValues.value[key]
    await onChange(
      settingsById.value[key],
      applied.previousValue,
      applied.newValue,
      settingChanged.trigger,
    )
  }

  async function setWithOutcome<K extends RevertibleSettingId>(
    key: K,
    value: Settings[K],
  ): Promise<SettingWriteOutcome> {
    const hadValue = exists(key)
    const applied = await applySettingLocally(key, value)
    if (applied === undefined) return { status: 'unchanged' }

    let response: Response
    try {
      response = await persistence.storeSetting(key, applied.newValue)
    } catch (cause) {
      return { status: 'unconfirmed', cause }
    }

    if (!response.ok) return settleFailedWrite(key, hadValue, applied, response)

    const event = settingChangedEvent(settingsById.value[key], key, applied)
    if (event) useTelemetry()?.trackSettingChanged(event)
    return { status: 'saved' }
  }

  async function settleFailedWrite<K extends keyof Settings>(
    key: K,
    hadValue: boolean,
    applied: AppliedSetting<Settings[K]>,
    response: Response,
  ): Promise<SettingWriteOutcome> {
    const status = PRE_STORAGE_REFUSAL_STATUSES.has(response.status)
      ? 'refused'
      : 'indeterminate'
    if (status === 'refused') await revertSettingLocally(key, hadValue, applied)
    return {
      status,
      statusCode: response.status,
      statusText: response.statusText,
    }
  }

  async function set<K extends keyof Settings>(
    key: K,
    value: Settings[K],
  ): Promise<SettingWriteOutcome> {
    const hadValue = exists(key)
    const applied = await applySettingLocally(key, value)
    if (applied === undefined) return { status: 'unchanged' }
    const response = await persistence.storeSetting(key, applied.newValue)
    if (!response.ok) return settleFailedWrite(key, hadValue, applied, response)

    const event = settingChangedEvent(settingsById.value[key], key, applied)
    if (event) useTelemetry()?.trackSettingChanged(event)
    return { status: 'saved' }
  }

  function setInBackground<K extends keyof Settings>(
    key: K,
    value: Settings[K],
  ): void {
    set(key, value).then(
      (outcome) => {
        if (outcome.status !== 'indeterminate' || outcome.statusCode === 401)
          return
        reportBackgroundWriteFailure(
          key,
          new Error(
            `Setting save returned ${outcome.statusCode} ${outcome.statusText}`.trimEnd(),
          ),
          { status_code: outcome.statusCode },
        )
      },
      (error: unknown) => {
        if (isSessionEnded(error)) return
        reportBackgroundWriteFailure(key, error)
      },
    )
  }

  function reportBackgroundWriteFailure(
    key: keyof Settings,
    error: unknown,
    tags: Record<string, number> = {},
  ): void {
    if (backgroundWriteFailureReported) return
    backgroundWriteFailureReported = true
    reportError(error, {
      surface: 'platform',
      errorType: 'failure_writing_setting',
      level: 'warning',
      sentryMode: 'once_per_page',
      tags: { setting: key, ...tags },
    })
  }

  async function setMany(settings: Partial<Settings>) {
    const updatedSettings: Partial<Settings> = {}
    const telemetryEvents: SettingChangedMetadata[] = []

    for (const key of Object.keys(settings) as (keyof Settings)[]) {
      const applied = await applySettingLocally(key, settings[key])
      if (applied !== undefined) {
        Object.assign(updatedSettings, { [key]: applied.newValue })
        const event = settingChangedEvent(settingsById.value[key], key, applied)
        if (event) telemetryEvents.push(event)
      }
    }

    if (Object.keys(updatedSettings).length > 0) {
      await persistence.storeSettings(updatedSettings)
      const telemetry = useTelemetry()
      for (const event of telemetryEvents) {
        telemetry?.trackSettingChanged(event)
      }
    }
  }

  function get<K extends keyof Settings>(key: K): Settings[K] {
    return cloneDeep(settingValues.value[key] ?? getDefaultValue(key)!)
  }

  function getSettingById<K extends keyof Settings>(
    key: K,
  ): SettingParams<Settings[K]> | undefined {
    return settingsById.value[key] as SettingParams<Settings[K]> | undefined
  }

  function getDefaultValue<K extends keyof Settings>(
    key: K,
  ): Settings[K] | undefined {
    const param = getSettingById(key)

    if (param === undefined) return

    const versionedDefault = getVersionedDefaultValue(key, param)

    return versionedDefault ?? resolveDefaultValue(param.defaultValue)
  }

  function getVersionedDefaultValue<
    K extends keyof Settings,
    TValue = Settings[K],
  >(key: K, param: SettingParams<TValue> | undefined): TValue | null {
    const defaultsByInstallVersion = param?.defaultsByInstallVersion
    if (defaultsByInstallVersion && key !== 'Comfy.InstalledVersion') {
      const installedVersion = get('Comfy.InstalledVersion')

      if (installedVersion) {
        const sortedVersions = Object.keys(defaultsByInstallVersion).sort(
          (a, b) => compare(b, a),
        )

        for (const version of sortedVersions) {
          if (!valid(version)) {
            continue
          }

          if (compare(installedVersion, version) >= 0) {
            const versionedDefault =
              defaultsByInstallVersion[
                version as keyof typeof defaultsByInstallVersion
              ]
            if (versionedDefault !== undefined) {
              return typeof versionedDefault === 'function'
                ? versionedDefault()
                : versionedDefault
            }
          }
        }
      }
    }

    return null
  }

  function addSetting(setting: SettingParams) {
    if (setting.id in settingsById.value) {
      console.warn(`Setting already registered: ${setting.id}`)
      return
    }

    settingsById.value[setting.id] = setting

    if (settingValues.value[setting.id] !== undefined) {
      Object.assign(settingValues.value, {
        [setting.id]: tryMigrateDeprecatedValue(
          setting,
          settingValues.value[setting.id],
        ),
      })
    }
    void onChange(setting, get(setting.id), undefined, settingChanged.trigger)
  }

  async function migrateCanvasNavigationOverrides() {
    const storedMode = settingValues.value['Comfy.Canvas.NavigationMode']
    const preset =
      typeof storedMode === 'string'
        ? CANVAS_NAVIGATION_PRESETS[storedMode]
        : undefined
    if (!preset) return

    const unset: Partial<Settings> = {}
    for (const id of Object.keys(preset) as (keyof Settings)[]) {
      if (settingValues.value[id] === undefined) {
        Object.assign(unset, { [id]: preset[id] })
      }
    }
    if (!Object.keys(unset).length) return

    Object.assign(settingValues.value, unset)
    await persistMigration(() => persistence.storeSettings(unset))
  }

  async function migrateZoomThresholdToFontSize() {
    const oldKey = 'LiteGraph.Canvas.LowQualityRenderingZoomThreshold'
    const newKey = 'LiteGraph.Canvas.MinFontSizeForLOD'

    if (
      settingValues.value[oldKey] !== undefined &&
      settingValues.value[newKey] === undefined
    ) {
      const oldValue = settingValues.value[oldKey]

      const mappedFontSize = lodFontSizeMatchingZoomThreshold(oldValue)
      const clampedFontSize = Math.max(1, Math.min(24, mappedFontSize))

      settingValues.value[newKey] = clampedFontSize

      delete settingValues.value[oldKey]

      await persistMigration(async () => {
        await persistence.storeSetting(newKey, clampedFontSize)
        await persistence.storeSetting(oldKey, undefined)
      })
    }
  }

  return {
    settingValues,
    settingsById,
    isReady,
    isLoading,
    error,
    load,
    addSetting,
    applySettingLocally,
    set,
    setInBackground,
    setWithOutcome,
    setMany,
    get,
    exists,
    getDefaultValue,
    onSettingChanged: settingChanged.on,
  }
}
