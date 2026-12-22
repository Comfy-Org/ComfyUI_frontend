<template>
  <div
    v-if="state"
    role="status"
    class="relative flex w-full gap-3 rounded-lg bg-secondary p-3"
    :data-kind="state"
    data-testid="run-capacity-note"
  >
    <i
      v-if="state === 'upgraded'"
      class="icon-[lucide--circle-check] text-success"
      aria-hidden="true"
    />
    <div class="flex min-w-0 flex-1 flex-col gap-1">
      <p class="m-0 pr-6 text-sm/4 font-medium text-foreground">
        {{ title }}
      </p>
      <p class="m-0 text-xs/4 text-muted-foreground">{{ body }}</p>
      <div v-if="action" class="mt-2 flex">
        <Button
          :variant="actionVariant"
          size="sm"
          data-testid="run-capacity-note-action"
          @click="onAction"
        >
          {{ actionLabel }}
        </Button>
      </div>
    </div>
    <Button
      variant="muted-textonly"
      size="icon-sm"
      class="absolute top-2 right-2"
      :aria-label="t('g.close')"
      data-testid="run-capacity-note-dismiss"
      @click="emit('dismiss')"
    >
      <i class="icon-[lucide--x]" aria-hidden="true" />
    </Button>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { RunCapacity } from './runCapacity'
import { capacityNoteKind, runsStartedByUpgrade } from './runCapacity'

const { capacity, upgradedTo } = defineProps<{
  capacity: RunCapacity
  upgradedTo?: number
}>()

const emit = defineEmits<{
  upgrade: []
  contactSales: []
  learnMore: []
  dismiss: []
}>()

const { t } = useI18n()

const kind = computed(() => capacityNoteKind(capacity))
const state = computed(() =>
  upgradedTo === undefined ? kind.value : 'upgraded',
)

const limitTitle = computed(() => {
  if (capacity.scope === 'workspace')
    return t('queue.capacity.workspaceTitle', { limit: capacity.limit })
  return capacity.limit === 1
    ? t('queue.capacity.upgradeTitleOne')
    : t('queue.capacity.upgradeTitle', { limit: capacity.limit })
})

const title = computed(() => {
  if (upgradedTo !== undefined)
    return t('queue.capacity.upgradedTitle', { limit: upgradedTo })
  if (kind.value === 'partnerInfo')
    return t('queue.capacity.partnerTitle', { limit: capacity.limit })
  return limitTitle.value
})

const body = computed(() => {
  if (upgradedTo !== undefined) return t('queue.capacity.upgradedBody')
  const { offer } = capacity
  switch (kind.value) {
    case 'upgrade':
      return offer.kind === 'upgrade'
        ? t('queue.capacity.upgradeBody', {
            plan: offer.planName,
            limit: offer.limit,
            count: runsStartedByUpgrade(capacity),
          })
        : ''
    case 'askOwner':
      return t('queue.capacity.askOwnerBody')
    case 'contactSales':
      return t('queue.capacity.contactSalesBody')
    case 'partnerInfo':
      return t('queue.capacity.partnerBody')
    default:
      return ''
  }
})

const action = computed(() => {
  if (upgradedTo !== undefined) return null
  switch (kind.value) {
    case 'upgrade':
      return 'upgrade'
    case 'contactSales':
      return 'contactSales'
    case 'partnerInfo':
      return 'learnMore'
    default:
      return null
  }
})

/** Yellow is for plans the reader can buy here; sales is a conversation. */
const actionVariant = computed(() => {
  if (action.value === 'upgrade') return 'subscribe'
  if (action.value === 'contactSales') return 'inverted'
  return 'outline'
})

const actionLabel = computed(() => {
  switch (action.value) {
    case 'upgrade':
      return t('queue.capacity.upgradeAction')
    case 'contactSales':
      return t('queue.capacity.contactSalesAction')
    default:
      return t('queue.capacity.learnMore')
  }
})

function onAction() {
  if (action.value === 'upgrade') emit('upgrade')
  else if (action.value === 'contactSales') emit('contactSales')
  else emit('learnMore')
}
</script>
