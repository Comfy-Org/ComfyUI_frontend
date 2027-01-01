<template>
  <aside
    v-if="notice && !dismissed"
    :key="dismissalKey(notice)"
    role="status"
    class="fixed inset-x-3 bottom-24 z-panel mx-auto flex w-fit max-w-full flex-wrap items-center gap-3 rounded-xl border border-border bg-popover p-3 text-sm text-foreground shadow-lg md:bottom-16"
  >
    <span class="min-w-0 flex-1 basis-48">{{ notice.text }}</span>
    <StarterCreditActions :notice />
    <Button
      variant="muted-textonly"
      :aria-label="t('g.close')"
      @click="dismiss"
    >
      <i aria-hidden="true" class="icon-[lucide--x] size-4" />
    </Button>
  </aside>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { reportError } from '@comfyorg/telemetry/reportError'
import { useDocumentVisibility, useEventListener } from '@vueuse/core'
import {
  computed,
  onErrorCaptured,
  onScopeDispose,
  shallowRef,
  watch,
} from 'vue'
import { useI18n } from 'vue-i18n'

import { onBillingRefresh } from '@/platform/billing/billingRefresh'
import {
  dismissalKey,
  selectBanner,
} from '@/platform/billing/composables/creditBanner'
import type {
  BannerCopy,
  CreditBanner,
} from '@/platform/billing/composables/creditBanner'
import {
  currentCreditScope,
  fetchStarterCredit,
  recordCreditMessage,
} from '@/platform/billing/composables/useStarterCredit'
import { useSafeLocalStorage } from '@/platform/storage/useSafeStorage'
import { api } from '@/scripts/api'

import StarterCreditActions from './StarterCreditActions.vue'

const copy = defineProps<BannerCopy>()
const { t } = useI18n()
const tab = useDocumentVisibility()
const scope = computed(() => {
  if (tab.value !== 'visible' || (!copy.low && !copy.ended)) return
  return currentCreditScope()
})
const notice = shallowRef<CreditBanner>()
const dismissed = useSafeLocalStorage(
  () => (notice.value ? dismissalKey(notice.value) : 'starterCredit.inactive'),
  false,
  { writeDefaults: false, flush: 'sync' },
)
let generation = 0
let expiry: ReturnType<typeof setTimeout> | undefined

async function refresh() {
  const request = ++generation
  clearTimeout(expiry)
  notice.value = undefined
  const current = scope.value
  if (!current) return
  const offer = await fetchStarterCredit(current.workspaceId)
  if (generation !== request || current.key !== scope.value?.key || !offer)
    return
  const banner = selectBanner(offer, current.userId, copy)
  if (banner) {
    recordCreditMessage(banner, 'eligible')
    notice.value = banner
  }
  if (offer.state === 'active') scheduleExpiry(offer.expires_at)
}

function scheduleExpiry(expiresAt?: string) {
  if (expiresAt) {
    const remaining = Date.parse(expiresAt) - Date.now()
    if (remaining > 0)
      expiry = setTimeout(refresh, Math.min(remaining, 2147483647))
  }
}

function dismiss() {
  if (!notice.value) return
  dismissed.value = true
  recordCreditMessage(notice.value, 'dismissed')
}

watch([scope, () => copy.low, () => copy.ended], refresh, {
  immediate: true,
  flush: 'sync',
})
useEventListener(api, 'execution_success', refresh)
onScopeDispose(onBillingRefresh(refresh))
onScopeDispose(() => {
  generation++
  clearTimeout(expiry)
})
onErrorCaptured(() => {
  notice.value = undefined
  reportError(new Error('Could not display deployment credit'), {
    surface: 'billing',
    errorType: 'error_rendering_deployment_credit',
  })
  return false
})
</script>
