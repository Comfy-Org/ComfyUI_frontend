import { createEventHook, until } from '@vueuse/core'
import { defineStore } from 'pinia'
import { computed } from 'vue'

import { safeLocalStorage } from '@/base/storage/safeStorage'
import { useSafeLocalStorage } from '@/platform/storage/useSafeStorage'
import { zAgentRunMode } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import type {
  AgentRunModePreference,
  AgentRunModeValue,
} from '@/workbench/extensions/agent/schemas/agentApiSchema'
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
const DEFAULT_CREDIT_LIMIT = 300
const PREFERENCE_STORAGE_KEY = 'Comfy.Agent.RunModePreference'
const LEGACY_MODE_STORAGE_KEY = 'Comfy.Agent.RunMode'
const LEGACY_CREDIT_LIMIT_STORAGE_KEY = 'Comfy.Agent.RunCreditLimit'

function migrateLegacyPreference(): void {
  const storedPreference = safeLocalStorage.getItem(PREFERENCE_STORAGE_KEY)
  const legacyMode = safeLocalStorage.getItem(LEGACY_MODE_STORAGE_KEY)
  const legacyCreditLimit = safeLocalStorage.getItem(
    LEGACY_CREDIT_LIMIT_STORAGE_KEY,
  )
  let canRemoveLegacy = storedPreference !== null

  if (storedPreference === null && legacyMode !== null) {
    const mode = {
      ask: 'ask_approval',
      auto: 'auto',
      'auto-limit': 'auto_limited',
    }[legacyMode]
    const parsedCreditLimit = Number(legacyCreditLimit)
    const creditLimit =
      legacyCreditLimit !== null &&
      legacyCreditLimit !== '' &&
      Number.isInteger(parsedCreditLimit) &&
      parsedCreditLimit > 0
        ? parsedCreditLimit
        : DEFAULT_CREDIT_LIMIT
    const migrated = zAgentRunMode.safeParse({
      mode,
      credit_limit: mode === 'auto_limited' ? creditLimit : null,
    })
    if (migrated.success) {
      canRemoveLegacy =
        safeLocalStorage.setItem(
          PREFERENCE_STORAGE_KEY,
          JSON.stringify(migrated.data),
        ) === 'ok'
    }
  }

  if (canRemoveLegacy && (legacyMode !== null || legacyCreditLimit !== null)) {
    safeLocalStorage.removeItem(LEGACY_MODE_STORAGE_KEY)
    safeLocalStorage.removeItem(LEGACY_CREDIT_LIMIT_STORAGE_KEY)
  }
}

export const useAgentRunModeStore = defineStore('agentRunMode', () => {
  const api = createAgentRestClient()
  migrateLegacyPreference()
  const preference = useSafeLocalStorage<AgentRunModePreference>(
    PREFERENCE_STORAGE_KEY,
    DEFAULT_PREFERENCE,
    {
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
    const revision = saveRevision
    const appliedRevision = appliedSaveRevision
    try {
      const serverPreference = await api.getRunMode()
      if (revision === saveRevision && appliedRevision === appliedSaveRevision)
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
    const next = zAgentRunMode.parse({
      mode: nextMode,
      credit_limit: nextLimit,
    })
    const revision = ++saveRevision
    const applySaved = (savedPreference: AgentRunModePreference) => {
      if (revision <= appliedSaveRevision) return
      appliedSaveRevision = revision
      apply(savedPreference)
      void userSaved.trigger(savedPreference)
    }
    try {
      const sendGate = useAgentSendGateStore()
      if (sendGate.isSending) await until(() => sendGate.isSending).toBe(false)
      if (revision !== saveRevision) return
      applySaved(await api.putRunMode(next))
    } catch (error) {
      if (!(error instanceof AgentApiError && error.status === 404)) throw error
      applySaved(next)
    }
  }

  localPreference()

  return { mode, creditLimit, load, save, onUserSaved: userSaved.on }
})
