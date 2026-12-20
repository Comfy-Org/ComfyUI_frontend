import { computed } from 'vue'

import {
  isTurnstileEnabled,
  normalizeTurnstileMode,
} from '@comfyorg/account-core/turnstile'

import { getTurnstileSiteKey } from '@/platform/auth/config/turnstile'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import type { TurnstileMode } from '@/platform/remoteConfig/types'

export { useTurnstileGate } from '@comfyorg/account-ui/auth/turnstileGate'

export function useTurnstile() {
  const { flags } = useFeatureFlags()
  const mode = computed<TurnstileMode>(() =>
    normalizeTurnstileMode(flags.signupTurnstileMode),
  )
  const siteKey = computed(getTurnstileSiteKey)
  const enabled = computed(() => isTurnstileEnabled(mode.value, siteKey.value))
  const enforced = computed(() => enabled.value && mode.value === 'enforce')

  return { mode, siteKey, enabled, enforced }
}
