<script setup lang="ts">
import { computed, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import { billingIntentPath } from '@comfyorg/billing-contract'

import { safeReturnTo } from '@/auth/returnTo'
import BillingShell from '@/components/BillingShell.vue'
import { useBillingEntry } from '@/entry/billingEntry'
import { HANDOFF_PATH, handoffTab, isHandoffPath } from '@/handoff/handoffTab'
import { SIGN_IN_PATH } from '@/router'
import { billedScope, billingWebLivePhase } from '@/session/billingWebAuth'
import EntryErrorView from '@/views/EntryErrorView.vue'

const { error } = useBillingEntry()
const route = useRoute()
const router = useRouter()

function addressInRouter(): string {
  const base = import.meta.env.BASE_URL.replace(/\/$/, '')
  const { pathname, search, hash } = window.location
  const path = pathname.startsWith(base)
    ? pathname.slice(base.length)
    : pathname
  return `${path}${search}${hash}`
}

watch(billingWebLivePhase, (next) => {
  if (route.meta.public) return
  if (handoffTab.value !== undefined) {
    if (next !== 'authenticated' && !isHandoffPath(route.path))
      void router.replace(HANDOFF_PATH)
    return
  }
  if (next !== 'error' || route.path === SIGN_IN_PATH) return
  void router.replace({
    path: SIGN_IN_PATH,
    query: { returnTo: addressInRouter() },
  })
})

/**
 * A checkout link that cannot be read, or a top-up link whose amount cannot,
 * is that route's own 404 on the full page, so the route decides how to
 * explain it once the variant is known, which takes a signed-in session;
 * every other unreadable link is explained here, before any session. On the
 * sign-in page the link is the one it will return to.
 */
const CHECKOUT_PATH = billingIntentPath('checkout')
const TOPUP_PATH = billingIntentPath('top-up')
const routeExplainsError = computed(() => {
  const path =
    route.path === SIGN_IN_PATH
      ? safeReturnTo(route.query.returnTo).split('?')[0]
      : route.path
  return (
    path === CHECKOUT_PATH ||
    (path === TOPUP_PATH && error.value === 'INVALID_AMOUNT')
  )
})

const leavingEndedHandoff = computed(
  () => handoffTab.value !== undefined && !isHandoffPath(route.path),
)

/** A new key is a new scope, so the shell remounts with a fresh client. */
const scopeKey = computed(() =>
  billedScope.value
    ? `${billedScope.value.uid}:${billedScope.value.workspace.id}`
    : undefined,
)
</script>

<template>
  <RouterView v-if="route.meta.public" />
  <!-- An entry error outranks the session: no account repairs a bad link. -->
  <EntryErrorView v-else-if="error && !routeExplainsError" />
  <BillingShell v-else-if="scopeKey" :key="scopeKey">
    <RouterView />
  </BillingShell>
  <RouterView v-else-if="!leavingEndedHandoff" />
</template>
