<template>
  <div v-if="reservedPacks.length" class="flex min-w-0 items-center gap-2">
    <span class="min-w-0 truncate">{{ label }}</span>
    <Button
      variant="secondary"
      :size
      :disabled="isCancelling"
      :aria-label="cancelLabel"
      @click.stop="cancelReservations"
    >
      <DotSpinner
        v-if="isCancelling"
        duration="1s"
        :size="size === 'sm' ? 12 : 16"
      />
      <span>{{ t('g.cancel') }}</span>
    </Button>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import type { ButtonVariants } from '@comfyorg/design-system/button.variants'
import DotSpinner from '@comfyorg/design-system/common/DotSpinner'
import type { components } from '@/types/comfyRegistryTypes'
import { useComfyManagerStore } from '@/platform/customNodes/manager/stores/comfyManagerStore'

type NodePack = components['schemas']['Node']

const {
  nodePacks,
  summarize = false,
  size = 'sm'
} = defineProps<{
  nodePacks: NodePack[]
  summarize?: boolean
  size?: ButtonVariants['size']
}>()

const { t } = useI18n()
const managerStore = useComfyManagerStore()
const isCancelling = ref(false)

const reservedPacks = computed(() =>
  nodePacks.flatMap((pack) => (pack.id ? [{ ...pack, id: pack.id }] : []))
)
const singlePack = computed(() =>
  !summarize && reservedPacks.value.length === 1
    ? reservedPacks.value[0]
    : undefined
)
const label = computed(() =>
  singlePack.value
    ? managerStore.getReservedActionLabel(singlePack.value.id)
    : t('manager.reserved.packCount', reservedPacks.value.length)
)
const cancelLabel = computed(() =>
  singlePack.value
    ? t('manager.reserved.cancelFor', {
        name: singlePack.value.name ?? singlePack.value.id,
        action: label.value
      })
    : t('manager.reserved.cancelForCount', reservedPacks.value.length)
)

async function cancelReservations() {
  isCancelling.value = true
  try {
    for (const pack of reservedPacks.value) {
      await managerStore.cancelReservation(pack.id)
    }
  } finally {
    isCancelling.value = false
  }
}
</script>
