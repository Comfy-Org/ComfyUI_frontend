import { countBy } from 'es-toolkit'
import { computed, ref, toRef } from 'vue'
import type { Ref } from 'vue'

import { sortFilenamesCaseInsensitive } from '@/core/graph/widgets/comboValueOrder'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useComboStepping } from '@/renderer/extensions/vueNodes/widgets/composables/useComboStepping'
import {
  matchesSearchTerms,
  toSearchTerms,
  toSearchText
} from '@/renderer/extensions/vueNodes/widgets/utils/looseSearch'
import type { WidgetValue } from '@comfyorg/graph-model/widgetValue'
import type { IWidgetOptions } from '@comfyorg/graph-model/widgets'

interface ComboOption {
  kind: 'value'
  key: string
  label: string
  rawValue: NonNullable<WidgetValue>
  value: string
  path?: string[]
}

interface ComboFolder {
  kind: 'folder'
  key: string
  label: string
  directory: string[]
}

export type ComboItem = ComboOption | ComboFolder

export function useComboOptions(
  getOptions: () => IWidgetOptions | undefined,
  value: Ref<WidgetValue>,
  config: {
    filenameSummary: () => boolean
    lockedDirectory: Ref<string[] | undefined>
    onSelect: (option: ComboOption) => void
  }
) {
  const settings = useSettingStore()
  const options = toRef(getOptions)
  const searchQuery = ref('')
  const directory = ref<string[]>([])
  const revision = ref(0)
  const summarizeFilename = computed(
    () => config.filenameSummary() && !options.value?.getOptionLabel
  )
  const normalized = computed(() => {
    void revision.value
    const resolved = resolveOptions(options.value)
    return settings.get('Comfy.VueNodes.CaseInsensitiveModelSort')
      ? sortFilenamesCaseInsensitive(resolved, (option) => option.value)
      : resolved
  })
  const dynamicOptions = computed(
    () => typeof options.value?.values === 'function'
  )
  const hasFolders = computed(() =>
    normalized.value.some((option) => option.path)
  )
  const isFilterable = computed(
    () =>
      hasFolders.value ||
      Boolean(config.lockedDirectory.value) ||
      normalized.value.length > 4
  )
  const selectedValue = computed(() =>
    value.value == null ? undefined : String(value.value)
  )
  const selectedOption = computed(() =>
    normalized.value.find((option) => option.value === selectedValue.value)
  )
  const showContainingPath = computed(() => {
    const mode = settings.get('Comfy.VueNodes.ShowNestedValuePath')
    return (
      mode === 'Always' ||
      (mode === 'When Locked' && Boolean(config.lockedDirectory.value))
    )
  })
  const selection = computed(() => {
    const option = selectedOption.value
    const invalid =
      options.value?.values !== undefined &&
      Boolean(selectedValue.value) &&
      !option
    const label = option ? option.label : invalid ? String(value.value) : ''
    return {
      option,
      invalid,
      summary: summarizeFilename.value ? summarizeModelLabel(label) : label
    }
  })
  const longestLabel = computed(() =>
    normalized.value.reduce(
      (longest, { label }) => (label.length > longest.length ? label : longest),
      ''
    )
  )
  const scoped = computed(() => {
    const lock = config.lockedDirectory.value
    return lock
      ? normalized.value.filter((option) => isInDirectory(option.path, lock))
      : normalized.value
  })
  const { isStepDisabled, stepOption } = useComboStepping({
    options: scoped,
    selectedOption: () => selection.value.option,
    disabled: () => Boolean(options.value?.disabled),
    dynamicOptions,
    refreshOptions,
    onSelect: config.onSelect
  })
  const openingDirectory = computed(() => {
    const selected = selection.value.option?.path
    const lock = config.lockedDirectory.value
    return lock && !isInDirectory(selected, lock)
      ? [...lock]
      : hasFolders.value
        ? (selected?.slice(0, -1) ?? [])
        : []
  })
  const searchIndex = computed(() =>
    scoped.value.map((option) => ({
      option,
      fields: [toSearchText(option.value), toSearchText(option.label)]
    }))
  )
  const browseOptions = computed(() => {
    const terms = toSearchTerms(searchQuery.value)
    if (!hasFolders.value || terms.length)
      return terms.length
        ? searchIndex.value
            .filter(({ fields }) => matchesSearchTerms(terms, fields))
            .map(({ option }) => option)
        : scoped.value
    return getComboFolderRows(scoped.value, directory.value)
  })
  const parentDirectory = computed(() =>
    hasFolders.value &&
    !searchQuery.value.trim() &&
    directory.value.length > (config.lockedDirectory.value?.length ?? 0)
      ? directory.value.slice(0, -1)
      : undefined
  )
  function refreshOptions() {
    revision.value++
  }
  function summarizeModelLabel(label: string) {
    const summary = showContainingPath.value
      ? pathWithinLock(label, config.lockedDirectory.value)
      : label.split(/[/\\]/).at(-1)
    return settings.get('Comfy.VueNodes.HideSafeModelExtensions')
      ? summary?.replace(/^(.+)\.(?:safetensors|sft)$/i, '$1')
      : summary
  }

  return {
    searchQuery,
    directory,
    hasFolders,
    isFilterable,
    selection,
    longestLabel,
    isStepDisabled,
    stepOption,
    openingDirectory,
    browseOptions,
    parentDirectory,
    refreshOptions
  }
}

export function resolveComboValues(
  values: unknown
): NonNullable<WidgetValue>[] {
  try {
    const resolved = typeof values === 'function' ? values() : values
    return Array.isArray(resolved)
      ? resolved.filter((value) => value != null).map(toWidgetValue)
      : []
  } catch (error) {
    console.error('[WidgetSelectDefault] Failed to resolve options', error)
    return []
  }
}

function resolveOptions(options: IWidgetOptions | undefined): ComboOption[] {
  return resolveComboValues(options?.values).map((rawValue) => {
    const value = String(rawValue)
    return {
      kind: 'value',
      key: `value:${value}`,
      value,
      rawValue,
      label: getOptionLabel(value, options?.getOptionLabel),
      path: optionPath(value, options)
    }
  })
}

function optionPath(value: string, options: IWidgetOptions | undefined) {
  if (!options?.getOptionPath)
    return options?.getOptionLabel ? undefined : fileParts(value)
  try {
    return options.getOptionPath(value)
  } catch (error) {
    console.error('[WidgetSelectDefault] Failed to map option path', error)
    return undefined
  }
}

function toWidgetValue(value: unknown): NonNullable<WidgetValue> {
  return typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    (typeof value === 'object' && value !== null)
    ? value
    : String(value)
}

function getOptionLabel(
  value: string,
  labeler: IWidgetOptions['getOptionLabel']
) {
  try {
    return labeler?.(value) || value
  } catch (error) {
    console.error('[WidgetSelectDefault] Failed to map option label', error)
    return value
  }
}

function fileParts(value: string) {
  return /[/\\][^/\\]+\.[a-z][a-z0-9]{0,15}$/i.test(value)
    ? value.split(/[/\\]/).filter(Boolean)
    : undefined
}

function pathWithinLock(value: string, lock: string[] | undefined) {
  return lock && isInDirectory(fileParts(value), lock)
    ? fileParts(value)?.slice(lock.length).join(value.match(/[/\\]/)?.[0])
    : value
}

function isInDirectory(parts: string[] | undefined, path: string[]) {
  return (
    parts !== undefined &&
    path.length < parts.length &&
    path.every((part, index) => parts[index] === part)
  )
}

function getComboFolderRows(
  options: ComboOption[],
  directory: string[]
): (ComboOption | ComboFolder)[] {
  const children = new Map<string, ComboFolder>()
  const files: ComboOption[] = []
  for (const option of options) {
    const parts = option.path ?? [option.value]
    if (!directory.every((part, index) => parts[index] === part)) continue
    const label = parts.at(directory.length)
    if (label === undefined) continue
    if (parts.length === directory.length + 1) {
      files.push({ ...option, label })
    } else if (!children.has(label)) {
      const path = [...directory, label]
      children.set(label, {
        kind: 'folder',
        key: `folder:${path.join('/')}`,
        label,
        directory: path
      })
    }
  }
  const labelCounts = countBy(files, (option) => option.label)
  return [
    ...children.values(),
    ...files.map((option) =>
      labelCounts[option.label] > 1
        ? { ...option, label: option.value }
        : option
    )
  ]
}
