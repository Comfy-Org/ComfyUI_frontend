import { groupBy } from 'es-toolkit/compat'
import { defineStore } from 'pinia'
import { computed, ref, shallowRef } from 'vue'

import type { KeyComboImpl } from './keyCombo'
import { KeybindingImpl } from './keybinding'
import type { KeybindingPreset } from './types'

type KeybindingMap = Partial<Record<string, KeybindingImpl>>

type DefaultSource = 'core' | 'extension'

interface DefaultRegistration {
  binding: KeybindingImpl
  source: DefaultSource
}

export interface KeybindingCandidate {
  binding: KeybindingImpl
  targetElementId?: string
  source: 'user' | DefaultSource
  coreTarget?: string
}

interface UserChoices {
  user: KeybindingImpl[]
  unset: KeybindingImpl[]
}

export interface KeybindingConflict {
  existing: KeybindingImpl
  incoming: KeybindingImpl
}

export type KeymapChange =
  | { ok: true; changed: boolean }
  | { ok: false; reason: 'conflict'; conflict: KeybindingConflict }

interface KeymapWriteOptions {
  replaceConflicts?: boolean
}

interface SavedChoices {
  newBindings: KeybindingImpl[]
  unsetBindings: KeybindingImpl[]
}

const EMPTY_USER_CHOICES: UserChoices = { user: [], unset: [] }

export function keybindingScope(targetElementId?: string) {
  return targetElementId === 'graph-canvas'
    ? 'graph-canvas-container'
    : targetElementId
}

function slotKey(combo: KeyComboImpl, targetElementId?: string) {
  const scope = keybindingScope(targetElementId)
  return scope ? JSON.stringify([combo.serialize(), scope]) : combo.serialize()
}

function defaultSlot(binding: KeybindingImpl) {
  return slotKey(binding.combo, binding.targetElementId)
}

function targetsByCommand(
  registrations: DefaultRegistration[],
  source: DefaultSource
) {
  const targets = new Map<string, string | undefined>()
  for (const entry of registrations) {
    if (entry.source !== source) continue
    const { commandId, targetElementId } = entry.binding
    if (!targets.has(commandId)) targets.set(commandId, targetElementId)
    else if (targets.get(commandId) !== targetElementId)
      targets.set(commandId, undefined)
  }
  return targets
}

function keybindingValues(keybindings: KeybindingMap): KeybindingImpl[] {
  return Object.values(keybindings).filter(
    (keybinding): keybinding is KeybindingImpl => keybinding !== undefined
  )
}

function refuseConflict(
  existing: KeybindingImpl,
  incoming: KeybindingImpl
): KeymapChange {
  return { ok: false, reason: 'conflict', conflict: { existing, incoming } }
}

export const useKeybindingStore = defineStore('keybinding', () => {
  const registrations = shallowRef<Record<string, DefaultRegistration[]>>({})
  const choices = shallowRef<UserChoices>(EMPTY_USER_CHOICES)

  const winningDefaults = computed(() => {
    const winners = new Map<string, DefaultRegistration>()
    for (const [slot, entries] of Object.entries(registrations.value)) {
      winners.set(
        slot,
        entries.find((entry) => entry.source === 'extension') ?? entries[0]
      )
    }
    return winners
  })
  const defaultKeybindings = computed<KeybindingMap>(() =>
    Object.fromEntries(
      Array.from(winningDefaults.value, ([slot, entry]) => [
        slot,
        entry.binding
      ])
    )
  )
  const declarations = computed(() => Object.values(registrations.value).flat())
  const coreTargets = computed(() =>
    targetsByCommand(declarations.value, 'core')
  )
  const extensionTargets = computed(() =>
    targetsByCommand(declarations.value, 'extension')
  )
  const defaultKeybindingsByCommandId = computed(() =>
    groupBy(keybindingValues(defaultKeybindings.value), 'commandId')
  )

  function getDefaultTarget(commandId: string) {
    return coreTargets.value.has(commandId)
      ? coreTargets.value.get(commandId)
      : extensionTargets.value.get(commandId)
  }

  function userTarget(binding: KeybindingImpl) {
    return binding.targetElementId ?? coreTargets.value.get(binding.commandId)
  }

  function userSlot(binding: KeybindingImpl) {
    return slotKey(binding.combo, userTarget(binding))
  }

  function findSavedChoiceConflicts(bindings: KeybindingImpl[]) {
    const claimed = new Map<string, KeybindingImpl>()
    const conflicts: KeybindingConflict[] = []
    for (const incoming of bindings) {
      const slot = userSlot(incoming)
      const existing = claimed.get(slot)
      if (existing && !existing.equals(incoming)) {
        conflicts.push({ existing, incoming })
      }
      claimed.set(slot, incoming)
    }
    return conflicts
  }

  const currentPresetName = ref('default')
  const savedPresetData = ref<KeybindingPreset | null>(null)

  const serializeBinding = (b: KeybindingImpl) =>
    `${b.commandId}:${b.combo.serialize()}:${b.targetElementId ?? ''}`

  const savedPresetSerialized = computed(() => {
    if (!savedPresetData.value) return null
    const savedNew = savedPresetData.value.newBindings
      .map((b) => serializeBinding(new KeybindingImpl(b)))
      .sort()
      .join('|')
    const savedUnset = savedPresetData.value.unsetBindings
      .map((b) => serializeBinding(new KeybindingImpl(b)))
      .sort()
      .join('|')
    return { savedNew, savedUnset }
  })

  const isCurrentPresetModified = computed(() => {
    const newBindings = getUserKeybindingValues()

    if (currentPresetName.value === 'default') {
      return (
        newBindings.length > 0 ||
        Object.keys(getUserUnsetKeybindings()).length > 0
      )
    }

    if (!savedPresetSerialized.value) return false

    const currentNew = newBindings.map(serializeBinding).sort().join('|')
    const currentUnset = getUserUnsetKeybindingValues()
      .map(serializeBinding)
      .sort()
      .join('|')

    return (
      currentNew !== savedPresetSerialized.value.savedNew ||
      currentUnset !== savedPresetSerialized.value.savedUnset
    )
  })

  function getUserKeybindings(): KeybindingMap {
    return Object.fromEntries(
      choices.value.user.map((binding) => [userSlot(binding), binding])
    )
  }

  function getUserKeybindingValues() {
    return [...choices.value.user]
  }

  function getUserUnsetKeybindings(): KeybindingMap {
    const active: KeybindingMap = {}
    for (const binding of choices.value.unset) {
      const slot = userSlot(binding)
      if (defaultKeybindings.value[slot]?.equals(binding)) {
        active[slot] = binding
      }
    }
    return active
  }

  function getUserUnsetKeybindingValues() {
    return [...choices.value.unset]
  }

  function effectiveKeymap(current: UserChoices): KeybindingMap {
    const result = { ...defaultKeybindings.value }
    for (const binding of current.unset) {
      const slot = userSlot(binding)
      if (result[slot]?.equals(binding)) delete result[slot]
    }
    for (const binding of current.user) {
      result[userSlot(binding)] = binding
    }
    return result
  }

  function withUnsetChoice(
    current: UserChoices,
    binding: KeybindingImpl
  ): UserChoices {
    const registered = defaultKeybindings.value[userSlot(binding)]
    if (
      registered?.commandId === binding.commandId &&
      !registered.equals(binding)
    ) {
      return current
    }
    if (current.unset.some((unset) => unset.equals(binding))) return current
    return { ...current, unset: [...current.unset, binding] }
  }

  function withUserBinding(
    current: UserChoices,
    binding: KeybindingImpl
  ): UserChoices {
    const slot = userSlot(binding)
    const existing = defaultKeybindings.value[slot]
    const updated = {
      user: [...current.user.filter((old) => userSlot(old) !== slot), binding],
      unset: current.unset.filter((old) => !old.equals(binding))
    }
    return existing && !existing.equals(binding)
      ? withUnsetChoice(updated, existing)
      : updated
  }

  function withoutBinding(
    current: UserChoices,
    binding: KeybindingImpl
  ): UserChoices {
    const slot = userSlot(binding)
    if (!effectiveKeymap(current)[slot]?.equals(binding)) {
      console.warn(
        `Trying to unset non-exist keybinding: ${JSON.stringify(binding)}`
      )
      return current
    }

    const remaining = {
      ...current,
      user: current.user.filter((old) => !old.equals(binding))
    }
    if (
      registrations.value[slot]?.some((entry) => entry.binding.equals(binding))
    ) {
      return withUnsetChoice(remaining, binding)
    }
    return remaining
  }

  function withoutBindings(
    current: UserChoices,
    bindings: KeybindingImpl[]
  ): UserChoices {
    return bindings.reduce(withoutBinding, current)
  }

  function writeUserBinding(
    base: UserChoices,
    keybinding: KeybindingImpl,
    { replaceConflicts = false }: KeymapWriteOptions
  ): KeymapChange {
    const existing = effectiveKeymap(base)[userSlot(keybinding)]
    if (existing && !existing.equals(keybinding) && !replaceConflicts) {
      return refuseConflict(existing, keybinding)
    }
    choices.value = withUserBinding(base, keybinding)
    return { ok: true, changed: true }
  }

  const effective = computed(() => effectiveKeymap(choices.value))
  const keybindings = computed(() => keybindingValues(effective.value))

  const candidatesByCombo = computed(() => {
    const byCombo = new Map<string, KeybindingCandidate[]>()
    const users = getUserKeybindings()
    for (const [slot, binding] of Object.entries(effective.value)) {
      if (!binding) continue
      const combo = binding.combo.serialize()
      const candidates = byCombo.get(combo) ?? []
      const source = users[slot]
        ? 'user'
        : winningDefaults.value.get(slot)?.source
      if (!source) continue
      candidates.push({
        binding,
        source,
        coreTarget: coreTargets.value.get(binding.commandId),
        targetElementId:
          source === 'user' ? userTarget(binding) : binding.targetElementId
      })
      byCombo.set(combo, candidates)
    }
    return byCombo
  })

  function getKeybindingCandidates(combo: KeyComboImpl) {
    return candidatesByCombo.value.get(combo.serialize()) ?? []
  }

  function getKeybindingInScope(combo: KeyComboImpl, targetElementId?: string) {
    return effective.value[slotKey(combo, targetElementId)]
  }

  function getKeybinding(combo: KeyComboImpl): KeybindingImpl | undefined {
    return (
      getKeybindingInScope(combo) ?? getKeybindingCandidates(combo)[0]?.binding
    )
  }

  const keybindingsByCommandId = computed<
    Partial<Record<string, KeybindingImpl[]>>
  >(() => {
    return groupBy(keybindings.value, 'commandId')
  })

  function getKeybindingsByCommandId(commandId: string) {
    return keybindingsByCommandId.value[commandId] ?? []
  }

  function getKeybindingByCommandId(commandId: string) {
    return getKeybindingsByCommandId(commandId).at(0)
  }

  function addDefaultKeybinding(
    keybinding: KeybindingImpl,
    source: DefaultSource = 'extension'
  ): KeymapChange {
    const slot = defaultSlot(keybinding)
    const entries = registrations.value[slot] ?? []
    if (
      entries.some(
        (entry) => entry.source === source && entry.binding.equals(keybinding)
      )
    ) {
      return { ok: true, changed: false }
    }
    const existing = entries.find((entry) => entry.source === source)
    const registration = { binding: keybinding, source }
    registrations.value = {
      ...registrations.value,
      [slot]: [...entries, registration]
    }
    return existing
      ? refuseConflict(existing.binding, keybinding)
      : { ok: true, changed: true }
  }

  function registerExtensionKeybinding(binding: KeybindingImpl) {
    addDefaultKeybinding(binding, 'extension')
    const slot = defaultSlot(binding)
    return () => {
      const next = { ...registrations.value }
      if (!Object.hasOwn(next, slot)) return
      const remaining = next[slot].filter((entry) => entry.binding !== binding)
      if (remaining.length) next[slot] = remaining
      else delete next[slot]
      registrations.value = next
    }
  }

  function addUserKeybinding(
    keybinding: KeybindingImpl,
    options: KeymapWriteOptions = {}
  ): KeymapChange {
    return writeUserBinding(choices.value, keybinding, options)
  }

  function userChoicesFromSaved({
    newBindings,
    unsetBindings
  }: SavedChoices): UserChoices {
    return newBindings.reduce(
      withUserBinding,
      unsetBindings.reduce(withUnsetChoice, EMPTY_USER_CHOICES)
    )
  }

  function applySavedChoices({
    newBindings,
    unsetBindings
  }: SavedChoices): KeymapChange {
    const conflict = findSavedChoiceConflicts(newBindings).at(0)
    if (conflict) return refuseConflict(conflict.existing, conflict.incoming)

    choices.value = userChoicesFromSaved({ newBindings, unsetBindings })
    return { ok: true, changed: true }
  }

  function restoreSavedChoices(saved: SavedChoices): KeybindingConflict[] {
    choices.value = userChoicesFromSaved(saved)
    return findSavedChoiceConflicts(saved.newBindings)
  }

  function unsetKeybinding(keybinding: KeybindingImpl) {
    choices.value = withoutBinding(choices.value, keybinding)
  }

  function updateKeybindingOnCommand(
    keybinding: KeybindingImpl,
    options: KeymapWriteOptions = {}
  ): KeymapChange {
    const currentKeybinding = getKeybindingByCommandId(keybinding.commandId)
    if (currentKeybinding?.equals(keybinding)) {
      return { ok: true, changed: false }
    }
    const base = currentKeybinding
      ? withoutBinding(choices.value, currentKeybinding)
      : choices.value
    return writeUserBinding(base, keybinding, options)
  }

  function resetAllKeybindings() {
    choices.value = EMPTY_USER_CHOICES
  }

  function removeAllKeybindingsForCommand(commandId: string): boolean {
    const currentBindings = getKeybindingsByCommandId(commandId)
    if (currentBindings.length === 0) return false
    choices.value = withoutBindings(choices.value, currentBindings)
    return true
  }

  function updateSpecificKeybinding(
    oldBinding: KeybindingImpl,
    newBinding: KeybindingImpl,
    options: KeymapWriteOptions = {}
  ): KeymapChange {
    return writeUserBinding(
      withoutBinding(choices.value, oldBinding),
      newBinding,
      options
    )
  }

  function resetKeybindingForCommand(commandId: string): KeymapChange {
    if (!isCommandKeybindingModified(commandId))
      return { ok: true, changed: false }

    const candidate = {
      user: choices.value.user.filter(
        (binding) => binding.commandId !== commandId
      ),
      unset: choices.value.unset.filter(
        (binding) => binding.commandId !== commandId
      )
    }
    const keymap = effectiveKeymap(candidate)
    for (const binding of defaultKeybindingsByCommandId.value[commandId] ??
      []) {
      const holder = keymap[defaultSlot(binding)]
      if (holder && !holder.equals(binding)) {
        return refuseConflict(holder, binding)
      }
    }
    choices.value = candidate
    return { ok: true, changed: true }
  }

  const modifiedCommandIds = computed(() => {
    const modified = new Set(
      choices.value.user.map((binding) => binding.commandId)
    )
    for (const [slot, binding] of Object.entries(defaultKeybindings.value)) {
      if (binding && !binding.equals(effective.value[slot])) {
        modified.add(binding.commandId)
      }
    }
    return modified
  })

  function isCommandKeybindingModified(commandId: string): boolean {
    return modifiedCommandIds.value.has(commandId)
  }

  return {
    keybindings,
    getUserKeybindings,
    getUserKeybindingValues,
    getUserUnsetKeybindings,
    getUserUnsetKeybindingValues,
    getDefaultTarget,
    getKeybinding,
    getKeybindingInScope,
    getKeybindingCandidates,
    findSavedChoiceConflicts,
    getKeybindingsByCommandId,
    getKeybindingByCommandId,
    addDefaultKeybinding,
    registerExtensionKeybinding,
    addUserKeybinding,
    applySavedChoices,
    restoreSavedChoices,
    unsetKeybinding,
    updateKeybindingOnCommand,
    resetAllKeybindings,
    resetKeybindingForCommand,
    isCommandKeybindingModified,
    currentPresetName,
    savedPresetData,
    isCurrentPresetModified,
    removeAllKeybindingsForCommand,
    updateSpecificKeybinding
  }
})
