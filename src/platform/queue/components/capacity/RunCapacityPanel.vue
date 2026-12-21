<template>
  <div
    class="flex flex-col gap-2 empty:hidden"
    data-testid="run-capacity-panel"
  >
    <RunCapacityMeter v-if="!noteOnly" :capacity :queued />
    <RunCapacityNote
      v-if="!dismissed || upgradedTo"
      :capacity
      :flush
      :upgraded-to="upgradedTo"
      @upgrade="onUpgrade"
      @contact-sales="openLink(CONTACT_SALES_URL)"
      @learn-more="openLink(LIMITS_DOCS_URL)"
      @dismiss="onDismiss"
    />
  </div>
</template>

<script setup lang="ts">
import { CONTACT_SALES_URL as SALES_URL } from '@comfyorg/account-core/billing'
import { computed } from 'vue'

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

const {
  capacity,
  queued = 0,
  noteOnly,
  flush,
} = defineProps<{
  capacity: RunCapacity
  queued?: number
  noteOnly?: boolean
  flush?: boolean
}>()

const emit = defineEmits<{ upgrade: [] }>()

const { showSubscriptionDialog } = useSubscriptionPaywall()
const dismissed = useSafeSessionStorage<boolean>(
  'Comfy.Queue.RunCapacityNoteDismissed',
  false,
)

/** The limit when Upgrade was clicked, kept while the plans dialog is open. */
const upgradeFrom = useSafeSessionStorage<number>(
  'Comfy.Queue.RunCapacityUpgradeFrom',
  0,
)
const upgradedTo = computed(() =>
  upgradeFrom.value > 0 && capacity.limit > upgradeFrom.value
    ? capacity.limit
    : undefined,
)

function onUpgrade() {
  upgradeFrom.value = capacity.limit
  emit('upgrade')
  showSubscriptionDialog()
}

function onDismiss() {
  if (upgradedTo.value === undefined) dismissed.value = true
  upgradeFrom.value = 0
}

function openLink(url: string) {
  window.open(url, '_blank', 'noopener,noreferrer')
}
</script>
