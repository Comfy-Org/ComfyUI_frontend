import type {
  SettingOption as HostSettingOption,
  SettingParams,
  Settings
} from '@comfyorg/settings-core/types'

import { invalidArgument } from '@/platform/nodeApi/shared/invalidArgument'
import { createHostEvent } from '@/platform/nodeApi/shared/hostEvent'
import { callListener } from '@/platform/nodeApi/shared/listeners'
import {
  frozenSavable,
  savableValue
} from '@/platform/nodeApi/shared/savableValue'
import { useSettingStore } from '@/platform/settings/settingStore'

import { isStoreKey } from '@/platform/nodeApi/v4/checkedFields'
import type {
  SettingAttrs,
  SettingDef,
  SettingOption,
  SettingsHandle,
  SettingType,
  SettingValue
} from '@/platform/nodeApi/v4/types'
import {
  isBoolean,
  isCallback,
  isFiniteNumber,
  isList,
  isName,
  isObject,
  isText,
  listOf,
  packObject
} from './packArguments'
import type { Check } from './packArguments'

interface SettingChange {
  readonly id: string
  readonly value: unknown
  readonly oldValue: unknown
}

const SETTING_FIELDS = {
  id: true,
  name: true,
  type: true,
  defaultValue: true,
  tooltip: true,
  category: true,
  options: true,
  attrs: true,
  onChange: true
} satisfies Record<keyof SettingDef, true>

const OPTION_FIELDS = {
  value: true,
  label: true
} satisfies Record<keyof Exclude<SettingOption, string>, true>

const ATTRS_FIELDS = {
  min: true,
  max: true,
  step: true
} satisfies Record<keyof SettingAttrs, true>

export function createSettingsHandle(): SettingsHandle {
  const onAnySettingChange = createHostEvent<[SettingChange]>(
    'settings.onChange',
    (emit) => useSettingStore().onSettingChanged(emit).off
  )

  const settings: SettingsHandle = {
    declare: declareSetting,

    get: (id) =>
      frozenSettingValue(useSettingStore().get(settingId('settings.get', id))),

    set(id, value) {
      const key = settingId('settings.set', id)
      const saved = savableValue('settings.set', value)
      return useSettingStore()
        .set(key, hostSettingValue(saved))
        .then((outcome) => {
          if (outcome.status === 'unconfirmed') throw outcome.cause
        })
    },

    onChange(id, listener) {
      const key = settingId('settings.onChange', id)
      if (!isCallback(listener)) {
        throw invalidArgument(
          'settings.onChange',
          'a function to call',
          listener
        )
      }
      return onAnySettingChange((change) => {
        if (change.id !== key) return
        listener(
          frozenSettingValue(change.value),
          frozenSettingValue(change.oldValue)
        )
      })
    }
  }
  return Object.freeze(settings)
}

function declareSetting(setting: unknown): void {
  const params = settingParams(setting)
  const store = useSettingStore()
  if (Object.hasOwn(store.settingsById, params.id)) {
    throw invalidArgument(
      'settings.declare',
      'an id no other setting has',
      params.id
    )
  }
  store.addSetting(params)
}

function settingId(member: string, id: unknown): keyof Settings {
  if (!isSettingId(id)) {
    throw invalidArgument(member, 'a setting id no object inherits', id)
  }
  return hostSettingId(id)
}

function isSettingId(value: unknown): value is string {
  return isName(value) && isStoreKey(value)
}

const DEFAULT_VALUE_CHECKS: Readonly<
  Record<SettingType, Check<string | number | boolean>>
> = {
  boolean: isBoolean,
  number: isFiniteNumber,
  slider: isFiniteNumber,
  combo: isOptionValue,
  text: isText,
  color: isText
}

function isSettingType(value: unknown): value is SettingType {
  return typeof value === 'string' && Object.hasOwn(DEFAULT_VALUE_CHECKS, value)
}

function isOptionValue(value: unknown): value is string | number {
  return isText(value) || isFiniteNumber(value)
}

function settingParams(setting: unknown): SettingParams {
  const fields = packObject(
    'settings.declare',
    'a setting definition',
    setting,
    SETTING_FIELDS
  )
  const id = fields.required(
    'id',
    isSettingId,
    'a non-empty string no object inherits'
  )
  const name = fields.required('name', isText, 'a string')
  const type = fields.required(
    'type',
    isSettingType,
    `one of ${Object.keys(DEFAULT_VALUE_CHECKS).join(', ')}`
  )
  const defaultValue = fields.required(
    'defaultValue',
    DEFAULT_VALUE_CHECKS[type],
    `a value a ${type} setting holds`
  )
  const tooltip = fields.optional('tooltip', isText, 'a string')
  const category = fields.optional(
    'category',
    listOf(isText),
    'a list of strings'
  )
  const options = fields.optional('options', isList, 'a list')
  const attrs = fields.optional('attrs', isObject, 'an object')
  const onChange = fields.optional('onChange', isCallback, 'a function')
  return {
    id: hostSettingId(id),
    name,
    type,
    defaultValue,
    tooltip,
    category: category && [...category],
    options: options && Array.from(options, hostOption),
    attrs: attrs && settingAttrs(attrs),
    onChange:
      onChange &&
      ((value: unknown, previous: unknown) => {
        callListener('settings.declare', () =>
          onChange(frozenSettingValue(value), frozenSettingValue(previous))
        )
      })
  }
}

function hostSettingId(id: string): keyof Settings {
  return id as keyof Settings
}

function hostSettingValue(value: SettingValue): Settings[keyof Settings] {
  return value as Settings[keyof Settings]
}

function hostOption(
  option: unknown,
  index: number
): string | HostSettingOption {
  if (isText(option)) return option
  const fields = packObject(
    'settings.declare',
    `options[${index}]`,
    option,
    OPTION_FIELDS,
    `options[${index}].`
  )
  return {
    value: fields.required('value', isOptionValue, 'a string or finite number'),
    text: fields.required('label', isText, 'a string')
  }
}

function settingAttrs(attrs: object): Record<string, number> {
  const fields = packObject(
    'settings.declare',
    'attrs',
    attrs,
    ATTRS_FIELDS,
    'attrs.'
  )
  const bounds: Record<string, number> = {}
  for (const key of ['min', 'max', 'step'] as const) {
    const bound = fields.optional(key, isFiniteNumber, 'a finite number')
    if (bound !== undefined) bounds[key] = bound
  }
  return bounds
}

function frozenSettingValue(value: unknown): SettingValue | undefined {
  return frozenSavable(value)
}
