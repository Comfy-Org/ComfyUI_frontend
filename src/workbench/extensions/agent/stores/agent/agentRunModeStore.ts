import { createEventHook, until } from '@vueuse/core'
import { defineStore } from 'pinia'
import { computed } from 'vue'

import { useSafeLocalStorage } from '@/platform/storage/useSafeStorage'
import { clearLegacyAgentStorage } from '@/platform/workflow/persistence/base/storageIO'
import {
  getAccountStorageScope,
  StorageKeys,
} from '@/platform/workflow/persistence/base/storageKeys'
import { zAgentRunMode } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import type {
  AgentRunModePreference,
  AgentRunModeValue,
} from '@/workbench/extensions/agent/schemas/agentApiSchema'
import { agentStorageScope } from '@/workbench/extensions/agent/utils/agentStorageScope'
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

export const useAgentRunModeStore = defineStore('agentRunMode', () => {
  const api = createAgentRestClient()
  clearLegacyAgentStorage()
  const preference = useSafeLocalStorage<AgentRunModePreference>(
    () => StorageKeys.agentRunModePreference(agentStorageScope()),
    DEFAULT_PREFERENCE,
    {
      writeDefaults: false,
      listenToStorageChanges: false,
      flush: 'sync',
      serializer: {
        read: (value) => {
          try {
            return zAgentRunMode
              .catch(DEFAULT_PREFERENCE)
              .parse(JSON.parse(value))
          } catch {
            return DEFAULT_PREFERENCE
          }
        },
        write: JSON.stringify,
      },
    },
  )
  const mode = computed(() => preference.value.mode)
  const creditLimit = computed(() => preference.value.credit_limit)
  let saveRevision = 0
  let appliedSaveRevision = 0
  const userSaved = createEventHook<AgentRunModePreference>()

  function apply(nextPreference: AgentRunModePreference): void {
    preference.value = nextPreference
  }

  function localPreference(): AgentRunModePreference {
    const parsed = zAgentRunMode.safeParse(preference.value)
    if (parsed.success) return parsed.data

    apply(DEFAULT_PREFERENCE)
    return DEFAULT_PREFERENCE
  }

  async function load(): Promise<void> {
    const owner = getAccountStorageScope()
    const revision = saveRevision
    const appliedRevision = appliedSaveRevision
    try {
      const serverPreference = await api.getRunMode()
      if (
        owner === getAccountStorageScope() &&
        revision === saveRevision &&
        appliedRevision === appliedSaveRevision
      )
        apply(serverPreference)
    } catch (error) {
      if (!(error instanceof AgentApiError && error.status === 404)) throw error
      localPreference()
    }
  }

  async function save(
    nextMode: AgentRunModeValue,
    nextLimit: number | null,
  ): Promise<void> {
    const owner = getAccountStorageScope()
    const next = zAgentRunMode.parse({
      mode: nextMode,
      credit_limit: nextLimit,
    })
    const revision = ++saveRevision
    const applySaved = (savedPreference: AgentRunModePreference) => {
      if (owner !== getAccountStorageScope() || revision <= appliedSaveRevision)
        return
      appliedSaveRevision = revision
      apply(savedPreference)
      void userSaved.trigger(savedPreference)
    }
    try {
      const sendGate = useAgentSendGateStore()
      if (sendGate.isSending) await until(() => sendGate.isSending).toBe(false)
      if (owner !== getAccountStorageScope() || revision !== saveRevision)
        return
      applySaved(await api.putRunMode(next))
    } catch (error) {
      if (!(error instanceof AgentApiError && error.status === 404)) throw error
      applySaved(next)
    }
  }

  localPreference()

  return { mode, creditLimit, load, save, onUserSaved: userSaved.on }
})
