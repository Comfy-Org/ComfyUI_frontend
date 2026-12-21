<template>
  <div class="flex flex-col gap-2 px-3" data-testid="run-capacity-panel">
    <RunCapacityMeter :capacity="capacity" />
    <RunCapacityNote
      v-if="!dismissed"
      :capacity="capacity"
      @upgrade="showSubscriptionDialog()"
      @contact-sales="openLink(CONTACT_SALES_URL)"
      @learn-more="openLink(LIMITS_DOCS_URL)"
      @dismiss="dismissed = true"
    />
  </div>
</template>

<script setup lang="ts">
import { CONTACT_SALES_URL as SALES_URL } from '@comfyorg/account-core/billing'

import { useSubscriptionPaywall } from '@/platform/billing/composables/useSubscriptionPaywall'
import { productLink } from '@/platform/links/productLink'
import { useSafeSessionStorage } from '@/platform/storage/useSafeStorage'

import type { RunCapacity } from './runCapacity'
import RunCapacityMeter from './RunCapacityMeter.vue'
import RunCapacityNote from './RunCapacityNote.vue'

const CONTACT_SALES_URL = productLink(SALES_URL, 'parallel_runs_note')
const LIMITS_DOCS_URL = productLink(
  'https://docs.comfy.org/tutorials/partner-nodes/concurrency-limits',
  'parallel_runs_note',
)

const { capacity } = defineProps<{
  capacity: RunCapacity
}>()

const { showSubscriptionDialog } = useSubscriptionPaywall()
const dismissed = useSafeSessionStorage<boolean>(
  'Comfy.Queue.RunCapacityNoteDismissed',
  false,
)

function openLink(url: string) {
  window.open(url, '_blank', 'noopener,noreferrer')
}
</script>
