<template>
  <div
    class="flex flex-col gap-2 empty:hidden"
    data-testid="run-capacity-panel"
  >
    <RunCapacityMeter v-if="!noteOnly" :capacity :queued />
    <RunCapacityNote
      v-if="!noteHidden || upgradedTo"
      :capacity
      :upgraded-to="upgradedTo"
      :flat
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
import {
  useSafeLocalStorage,
  useSafeSessionStorage,
} from '@/platform/storage/useSafeStorage'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'

import type { RunCapacity } from './runCapacity'
import RunCapacityMeter from './RunCapacityMeter.vue'
import RunCapacityNote from './RunCapacityNote.vue'

const CONTACT_SALES_URL = productLink(SALES_URL, 'parallel_runs_note')
const LIMITS_DOCS_URL = productLink(
  'https://docs.comfy.org/tutorials/partner-nodes/concurrency-limits',
  'parallel_runs_note',
)

/** After this many closes the note stays away for good. */
const MAX_NOTE_CLOSES = 2

const {
  capacity,
  queued = 0,
  noteOnly,
  flat,
} = defineProps<{
  capacity: RunCapacity
  queued?: number
  noteOnly?: boolean
  flat?: boolean
}>()

const emit = defineEmits<{ upgrade: [] }>()

const { showSubscriptionDialog } = useSubscriptionPaywall()
const workspaceIdentity = useWorkspaceIdentity()
const workspaceId = computed(() => workspaceIdentity.activeWorkspaceId ?? null)
const dismissed = useSafeSessionStorage<boolean>(
  'Comfy.Queue.RunCapacityNoteDismissed',
  false,
)
const timesClosed = useSafeLocalStorage<number>(
  'Comfy.Queue.RunCapacityNoteTimesClosed',
  0,
)
const noteHidden = computed(
  () => dismissed.value || timesClosed.value >= MAX_NOTE_CLOSES,
)

/** The limit when Upgrade was clicked, and the workspace it belongs to. */
const upgradeFrom = useSafeSessionStorage<{
  workspaceId: string | null
  limit: number
}>('Comfy.Queue.RunCapacityUpgradeFrom', { workspaceId: null, limit: 0 })
const upgradedTo = computed(() => {
  const from = upgradeFrom.value
  const upgradedHere = from.workspaceId === workspaceId.value && from.limit > 0
  return upgradedHere && capacity.limit > from.limit
    ? capacity.limit
    : undefined
})

function onUpgrade() {
  upgradeFrom.value = { workspaceId: workspaceId.value, limit: capacity.limit }
  emit('upgrade')
  showSubscriptionDialog()
}

function onDismiss() {
  if (upgradedTo.value === undefined) {
    dismissed.value = true
    timesClosed.value += 1
  }
  upgradeFrom.value = { workspaceId: null, limit: 0 }
}

function openLink(url: string) {
  window.open(url, '_blank', 'noopener,noreferrer')
}
</script>
