<template>
  <div
    v-if="upgradedTo !== undefined || kind"
    role="status"
    class="flex w-full gap-2.5 rounded-lg border border-foreground/10 bg-foreground/5 py-2.5 pr-1.5 pl-3"
    :data-kind="upgradedTo !== undefined ? 'upgraded' : kind"
    data-testid="run-capacity-note"
  >
    <i
      :class="
        cn(
          'mt-0.5',
          upgradedTo !== undefined
            ? 'icon-[lucide--circle-check] text-success'
            : kind === 'partnerInfo'
              ? 'icon-[lucide--plug-zap] text-muted-foreground'
              : 'icon-[lucide--gauge] text-credit',
        )
      "
      aria-hidden="true"
    />
    <div class="flex min-w-0 flex-1 flex-col gap-0.5">
      <p class="m-0 text-[13px]/4 font-medium text-foreground">{{ title }}</p>
      <p class="m-0 text-xs/4 text-muted-foreground">{{ body }}</p>
      <div v-if="action" class="mt-2 flex flex-wrap items-center gap-1">
        <Button
          :variant="action === 'upgrade' ? 'subscribe' : 'secondary'"
          size="sm"
          class="h-7 px-2.5"
          data-testid="run-capacity-note-action"
          @click="onAction"
        >
          {{ actionLabel }}
        </Button>
        <Button
          v-if="action !== 'learnMore'"
          variant="muted-textonly"
          size="sm"
          class="h-7"
          data-testid="run-capacity-note-not-now"
          @click="emit('dismiss')"
        >
          {{ t('queue.capacity.notNow') }}
        </Button>
      </div>
    </div>
    <Button
      variant="muted-textonly"
      size="icon-sm"
      class="size-6 shrink-0 hover:text-foreground"
      :aria-label="t('g.close')"
      data-testid="run-capacity-note-dismiss"
      @click="emit('dismiss')"
    >
      <i class="icon-[lucide--x] size-3.5" aria-hidden="true" />
    </Button>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { cn } from '@comfyorg/tailwind-utils'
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
    case 'upgrade': {
      const count = runsStartedByUpgrade(capacity)
      return offer.kind === 'upgrade'
        ? t(
            'queue.capacity.upgradeBody',
            { plan: offer.planName, limit: offer.limit, count },
            count,
          )
        : ''
    }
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
