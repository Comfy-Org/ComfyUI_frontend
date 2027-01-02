import { StorageSerializers } from '@vueuse/core'
import { defineStore } from 'pinia'
import { computed, ref, shallowRef } from 'vue'

import type { ServerFeatureFlag } from '@/platform/remoteConfig/serverFeatureFlag'
import { useSafeLocalStorage } from '@/platform/storage/useSafeStorage'

import type { RemoteConfig } from './types'

type RemoteConfigLoadState =
  | 'unloaded'
  | 'anonymous'
  | 'authenticated'
  | 'error'
type AuthenticatedRemoteConfigLoadState =
  | 'unloaded'
  | 'loading'
  | 'authenticated'
  | 'error'

export type RemoteConfigFailure =
  | { reason: 'timeout' }
  | { reason: 'http'; status: number }
  | { reason: 'network' }

const AGENT_GRANT_FALLBACK_MS = 15 * 60_000

export function configValueOrDefault<K extends keyof RemoteConfig>(
  remoteConfig: RemoteConfig,
  key: K,
  defaultValue: NonNullable<RemoteConfig[K]>,
): NonNullable<RemoteConfig[K]> {
  const configValue = remoteConfig[key]
  return configValue || defaultValue
}

/** Runtime configuration served by `/features`, changed only through its actions. */
export const useRemoteConfigStore = defineStore('remoteConfig', () => {
  const config = shallowRef<RemoteConfig>({})
  let balanceRead = 0
  let lastBalanceWrite = 0

  function beginBalanceRead() {
    return ++balanceRead
  }

  function acceptFreeTierBalance(
    balance: RemoteConfig['free_tier_balance'],
    read = beginBalanceRead(),
  ) {
    if (read < lastBalanceWrite) return
    lastBalanceWrite = read
    publishConfig(withBalance(config.value, balance))
  }

  const loadState = ref<RemoteConfigLoadState>('unloaded')
  const authenticatedLoadState =
    ref<AuthenticatedRemoteConfigLoadState>('unloaded')
  const errorStatus = ref<number | null>(null)
  const failure = ref<RemoteConfigFailure | null>(null)
  const agentGrant = ref<boolean>()
  const agentGrantValidUntil = ref<number>()
  let agentGrantExpiryTimer: ReturnType<typeof setTimeout> | undefined

  const cachedBillingControlEnabled = useSafeLocalStorage<boolean | undefined>(
    'billing_control_enabled' satisfies `${ServerFeatureFlag.BILLING_CONTROL_ENABLED}`,
    undefined,
    { serializer: StorageSerializers.boolean },
  )
  const cachedV1PaymentRecovery = useSafeLocalStorage<boolean | undefined>(
    'v1_payment_recovery' satisfies `${ServerFeatureFlag.V1_PAYMENT_RECOVERY}`,
    undefined,
    { serializer: StorageSerializers.boolean },
  )

  function withBalance(
    source: RemoteConfig,
    balance: RemoteConfig['free_tier_balance'],
  ) {
    const next = { ...source }
    if (balance) next.free_tier_balance = balance
    else delete next.free_tier_balance
    return next
  }

  function publishConfig(next: RemoteConfig): void {
    window.__CONFIG__ = next
    config.value = next
  }

  function clearAgentGrant(): void {
    clearTimeout(agentGrantExpiryTimer)
    agentGrantExpiryTimer = undefined
    agentGrant.value = undefined
    agentGrantValidUntil.value = undefined
  }

  function grantAgentForSession(granted: boolean): void {
    clearTimeout(agentGrantExpiryTimer)
    agentGrant.value = granted
    const validUntil = Date.now() + AGENT_GRANT_FALLBACK_MS
    agentGrantValidUntil.value = validUntil
    agentGrantExpiryTimer = setTimeout(() => {
      if (agentGrantValidUntil.value !== validUntil) return
      clearAgentGrant()
    }, AGENT_GRANT_FALLBACK_MS)
  }

  function beginAuthenticatedLoad(): void {
    authenticatedLoadState.value = 'loading'
  }

  function abandonAuthenticatedLoad(
    previous: AuthenticatedRemoteConfigLoadState,
  ): void {
    authenticatedLoadState.value = previous
  }

  function acceptConfig(
    next: RemoteConfig,
    authenticated: boolean,
    read = beginBalanceRead(),
  ): void {
    if (read < lastBalanceWrite) {
      next = withBalance(next, config.value.free_tier_balance)
    } else {
      lastBalanceWrite = read
    }
    publishConfig(next)
    errorStatus.value = null
    failure.value = null
    loadState.value = authenticated ? 'authenticated' : 'anonymous'
    if (!authenticated) {
      authenticatedLoadState.value = 'unloaded'
      clearAgentGrant()
      return
    }
    authenticatedLoadState.value = 'authenticated'
    cachedBillingControlEnabled.value = Boolean(next.billing_control_enabled)
    cachedV1PaymentRecovery.value = Boolean(next.v1_payment_recovery)
    grantAgentForSession(next['agent-in-app-experience'] === true)
  }

  function failLoad(
    authenticated: boolean,
    reason: RemoteConfigFailure | null = null,
  ): void {
    failure.value = reason
    const status = reason?.reason === 'http' ? reason.status : undefined
    const identityRejected = authenticated && (status === 401 || status === 403)
    errorStatus.value = identityRejected ? status : null
    if (identityRejected) {
      lastBalanceWrite = beginBalanceRead()
      const { assets } = config.value
      publishConfig(assets === undefined ? {} : { assets })
      clearAgentGrant()
    }
    if (authenticated) authenticatedLoadState.value = 'error'
    loadState.value = 'error'
  }

  function invalidate(): void {
    lastBalanceWrite = beginBalanceRead()
    const {
      assets,
      comfy_api_base_url,
      comfy_cloud_base_url,
      comfy_platform_base_url,
    } = config.value
    publishConfig({
      ...(assets !== undefined && { assets }),
      ...(comfy_api_base_url && { comfy_api_base_url }),
      ...(comfy_cloud_base_url && { comfy_cloud_base_url }),
      ...(comfy_platform_base_url && { comfy_platform_base_url }),
    })
    errorStatus.value = null
    failure.value = null
    loadState.value = 'unloaded'
    authenticatedLoadState.value = 'unloaded'
    clearAgentGrant()
  }

  return {
    config: computed(() => config.value),
    loadState: computed(() => loadState.value),
    authenticatedLoadState: computed(() => authenticatedLoadState.value),
    isAuthenticatedConfigLoaded: computed(
      () => authenticatedLoadState.value === 'authenticated',
    ),
    errorStatus: computed(() => errorStatus.value),
    failure: computed(() => failure.value),
    agentGrant: computed(() => agentGrant.value),
    agentGrantValidUntil: computed(() => agentGrantValidUntil.value),
    cachedBillingControlEnabled: computed(
      () => cachedBillingControlEnabled.value,
    ),
    cachedV1PaymentRecovery: computed(() => cachedV1PaymentRecovery.value),
    beginAuthenticatedLoad,
    abandonAuthenticatedLoad,
    beginBalanceRead,
    acceptFreeTierBalance,
    acceptConfig,
    failLoad,
    invalidate,
  }
})
