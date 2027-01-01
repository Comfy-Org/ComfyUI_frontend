<template>
  <aside
    v-if="notice"
    :key="notice.offer.offer_ref"
    role="status"
    class="fixed inset-x-3 bottom-24 z-panel mx-auto flex w-fit max-w-full flex-wrap items-center gap-3 rounded-xl border border-border bg-popover p-3 text-sm text-foreground shadow-lg md:bottom-16"
  >
    <span class="min-w-0 flex-1 basis-48">{{ notice.text }}</span>
    <StarterCreditActions :notice />
  </aside>
</template>

<script setup lang="ts">
import { reportError } from '@comfyorg/telemetry/reportError'
import { useDocumentVisibility, useEventListener } from '@vueuse/core'
import {
  computed,
  onErrorCaptured,
  onScopeDispose,
  shallowRef,
  watch,
} from 'vue'

import { onBillingRefresh } from '@/platform/billing/billingRefresh'
import { selectBanner } from '@/platform/billing/composables/creditBanner'
import type {
  BannerCopy,
  CreditBanner,
} from '@/platform/billing/composables/creditBanner'
import {
  currentCreditScope,
  fetchStarterCredit,
  recordCreditMessage,
} from '@/platform/billing/composables/useStarterCredit'
import { api } from '@/scripts/api'

import StarterCreditActions from './StarterCreditActions.vue'

const copy = defineProps<BannerCopy>()
const tab = useDocumentVisibility()
const scope = computed(() => {
  if (tab.value !== 'visible' || (!copy.low && !copy.ended)) return
  return currentCreditScope()
})
const notice = shallowRef<CreditBanner>()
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
