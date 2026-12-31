import { createEventHook, until, useEventListener } from '@vueuse/core'
import { defineStore } from 'pinia'
import { computed, shallowRef, watch } from 'vue'

import { safeLocalStorage } from '@/base/storage/safeStorage'
import { clearLegacyAgentStorage } from '@/platform/workflow/persistence/base/storageIO'
import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'
import { zAgentRunMode } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import type {
  AgentRunModePreference,
  AgentRunModeValue,
} from '@/workbench/extensions/agent/schemas/agentApiSchema'
import { settledAgentStorageScope } from '@/workbench/extensions/agent/utils/agentStorageScope'
export type { AgentRunModeValue } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import {
  AgentApiError,
  createAgentRestClient,
} from '@/workbench/extensions/agent/services/agent/agentRestClient'

import { useAgentSendGateStore } from './agentSendGateStore'

const DEFAULT_PREFERENCE: AgentRunModePreference = {
  mode: 'ask_approval',
  credit_limit: null,
}

function parsePreference(value: string | null): AgentRunModePreference {
  if (value === null) return DEFAULT_PREFERENCE
  try {
    return zAgentRunMode.catch(DEFAULT_PREFERENCE).parse(JSON.parse(value))
  } catch {
    return DEFAULT_PREFERENCE
  }
}

function readPreference(key: string | null): AgentRunModePreference {
  return key === null
    ? DEFAULT_PREFERENCE
    : parsePreference(safeLocalStorage.getItem(key))
}

export const useAgentRunModeStore = defineStore('agentRunMode', () => {
  const api = createAgentRestClient()
  clearLegacyAgentStorage()
  const storageKey = computed(() => {
    const owner = settledAgentStorageScope()
    return owner === null ? null : StorageKeys.agentRunModePreference(owner)
  })
  const preference = shallowRef(readPreference(storageKey.value))
  let syncRevision = 0
  let scopeRevision = 0
  watch(
    storageKey,
    (key) => {
      syncRevision++
      scopeRevision++
      preference.value = readPreference(key)
    },
    { flush: 'sync' },
  )
  useEventListener(window, 'storage', (event) => {
    if (!safeLocalStorage.isStorageArea(event.storageArea)) return
    if (storageKey.value === null) return
    if (event.key !== null && event.key !== storageKey.value) return
    syncRevision++
    preference.value = parsePreference(event.newValue)
  })
  const mode = computed(() => preference.value.mode)
  const creditLimit = computed(() => preference.value.credit_limit)
  let saveRevision = 0
  let loadRevision = 0
  let appliedSaveRevision = 0
  const userSaved = createEventHook<AgentRunModePreference>()

  function apply(nextPreference: AgentRunModePreference): void {
    preference.value = nextPreference
    if (storageKey.value === null) return
    safeLocalStorage.setItem(storageKey.value, JSON.stringify(nextPreference))
  }

  async function load(): Promise<void> {
    const owner = settledAgentStorageScope()
    if (owner === null) return
    const request = ++loadRevision
    const revision = saveRevision
    const appliedRevision = appliedSaveRevision
    const storageRevision = syncRevision
    try {
      const serverPreference = await api.getRunMode()
      if (
        owner === settledAgentStorageScope() &&
        request === loadRevision &&
        revision === saveRevision &&
        appliedRevision === appliedSaveRevision &&
        storageRevision === syncRevision
      )
        apply(serverPreference)
    } catch (error) {
      if (!(error instanceof AgentApiError && error.status === 404)) throw error
    }
  }

  async function save(
    nextMode: AgentRunModeValue,
    nextLimit: number | null,
  ): Promise<void> {
    let owner = settledAgentStorageScope()
    const next = zAgentRunMode.parse({
      mode: nextMode,
      credit_limit: nextLimit,
    })
    const revision = ++saveRevision
    let storageRevision = syncRevision
    const startScopeRevision = scopeRevision
    let applied: boolean
    const isCurrent = () =>
      owner === settledAgentStorageScope() && storageRevision === syncRevision
    const applySaved = (savedPreference: AgentRunModePreference): boolean => {
      if (owner === null || !isCurrent() || revision <= appliedSaveRevision)
        return false
      appliedSaveRevision = revision
      apply(savedPreference)
      void userSaved.trigger(savedPreference)
      return true
    }
    try {
      const sendGate = useAgentSendGateStore()
      if (sendGate.isSending) {
        await until(() => sendGate.isSending).toBe(false)
        if (owner === null) {
          owner = settledAgentStorageScope()
          storageRevision = syncRevision
        }
      }
      if (!isCurrent() || revision !== saveRevision) return
      applied = applySaved(await api.putRunMode(next))
    } catch (error) {
      if (!(error instanceof AgentApiError && error.status === 404)) throw error
      applied = applySaved(next)
    }
    const reenteredOwner =
      scopeRevision !== startScopeRevision &&
      owner === settledAgentStorageScope()
    if (
      owner === null ||
      (!applied && revision === saveRevision && reenteredOwner)
    )
      await load()
  }

  return { mode, creditLimit, load, save, onUserSaved: userSaved.on }
})
