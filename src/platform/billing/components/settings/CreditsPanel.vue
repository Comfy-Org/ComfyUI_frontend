<template>
  <div
    :class="
      cn(
        'credits-container flex flex-col gap-4',
        embedded ? 'shrink-0' : 'h-full',
      )
    "
  >
    <div v-if="!embedded">
      <h2 class="mb-2 text-2xl font-bold">
        {{ $t('credits.credits') }}
      </h2>
      <div class="my-4 border-t" />
    </div>

    <div v-if="embedded" class="rounded-2xl border p-6">
      <div class="mb-4 flex items-center justify-between">
        <h3 class="m-0 text-base font-semibold">
          {{ $t('credits.workspaceCredits') }}
        </h3>
        <Button
          variant="secondary"
          size="lg"
          @click="handleCreditsHistoryClick"
        >
          {{ $t('subscription.manageBilling') }}
        </Button>
      </div>
      <component :is="creditsTile" class="max-w-md" />
    </div>
    <component :is="creditsTile" v-else />

    <div v-if="!embedded" class="flex items-center justify-between">
      <h3 class="m-0">{{ $t('credits.activity') }}</h3>
      <Button variant="muted-textonly" @click="handleCreditsHistoryClick">
        <i class="icon-[lucide--arrow-up-right]" />
        {{ $t('credits.invoiceHistory') }}
      </Button>
    </div>

    <UsageLogsTable v-if="!embedded" ref="usageLogsTableRef" />

    <div v-if="!embedded" class="flex gap-2">
      <Button variant="muted-textonly" @click="handleFaqClick">
        <i class="icon-[lucide--circle-question-mark]" />
        {{ $t('credits.faqs') }}
      </Button>
      <Button variant="muted-textonly" @click="handleOpenPartnerNodesInfo">
        <i class="icon-[lucide--circle-question-mark]" />
        {{ $t('subscription.partnerNodesCredits') }}
      </Button>
      <Button variant="muted-textonly" @click="handleMessageSupport">
        <i class="icon-[lucide--messages-square]" />
        {{ $t('credits.messageSupport') }}
      </Button>
    </div>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { cn } from '@comfyorg/tailwind-utils'
import { useTelemetry } from '@comfyorg/telemetry'
import { computed, ref, watch } from 'vue'

import { useExternalLink } from '@/composables/useExternalLink'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import UsageLogsTable from '@/platform/billing/components/settings/UsageLogsTable.vue'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import CreditsTileLegacy from '@/platform/billing/legacy160/platform/billing/subscription/components/CreditsTile.vue'
import CreditsTile from '@/platform/billing/subscription/components/CreditsTile.vue'
import { openSupportForm } from '@/platform/support/openSupportForm'

const { flags } = useFeatureFlags()
const creditsTile = computed(() =>
  flags.billingNewUxEnabled ? CreditsTile : CreditsTileLegacy,
)

const { embedded = false } = defineProps<{
  embedded?: boolean
}>()

const { buildDocsUrl, docsPaths } = useExternalLink()
const { balance, manageSubscription } = useBillingContext()
const telemetry = useTelemetry()

const usageLogsTableRef = ref<InstanceType<typeof UsageLogsTable> | null>(null)

watch(balance, (next, previous) => {
  if (!next || !previous) return
  void usageLogsTableRef.value?.refresh()
})

const handleCreditsHistoryClick = async () => {
  await manageSubscription()
}

const handleMessageSupport = () => {
  telemetry?.trackHelpResourceClicked({
    resource_type: 'help_feedback',
    is_external: true,
    source: 'credits_panel',
  })
  openSupportForm('billing')
}

const handleFaqClick = () => {
  window.open(
    buildDocsUrl('/tutorials/api-nodes/faq', {
      campaign: 'credits_settings',
      includeLocale: true,
    }),
    '_blank',
    'noopener,noreferrer',
  )
}

const handleOpenPartnerNodesInfo = () => {
  window.open(
    buildDocsUrl(docsPaths.partnerNodesPricing, {
      campaign: 'credits_settings',
      includeLocale: true,
    }),
    '_blank',
    'noopener,noreferrer',
  )
}
</script>
