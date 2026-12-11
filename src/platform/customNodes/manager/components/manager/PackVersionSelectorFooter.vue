<template>
  <div
    v-if="managerStore.getReservedAction(nodePack.id)"
    class="flex items-center justify-between gap-2 px-3 py-1 text-sm"
  >
    <PackReservedAction :node-packs="[nodePack]" />
    <Button variant="muted-textonly" class="text-sm" @click="emit('cancel')">
      {{ $t('g.close') }}
    </Button>
  </div>
  <div v-else class="flex justify-end gap-2 px-3 py-1">
    <Button
      variant="muted-textonly"
      class="text-sm"
      :disabled="isQueueing"
      @click="emit('cancel')"
    >
      {{ $t('g.cancel') }}
    </Button>
    <Button
      variant="secondary"
      class="px-4 py-2.5 text-sm"
      :disabled="isInstallDisabled"
      @click="emit('install')"
    >
      {{ $t('g.install') }}
    </Button>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import type { components } from '@/types/comfyRegistryTypes'
import PackReservedAction from '@/platform/customNodes/manager/components/manager/PackReservedAction.vue'
import { useComfyManagerStore } from '@/platform/customNodes/manager/stores/comfyManagerStore'

const { nodePack, isQueueing, isInstallDisabled } = defineProps<{
  nodePack: components['schemas']['Node']
  isQueueing: boolean
  isInstallDisabled: boolean
}>()

const emit = defineEmits<{
  cancel: []
  install: []
}>()

const managerStore = useComfyManagerStore()
</script>
