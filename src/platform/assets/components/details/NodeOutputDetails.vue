<template>
  <AssetDetailsModal
    :asset="store.asset"
    :assets="store.asset ? [store.asset] : []"
    :index="0"
    @close="store.close"
    @open-controls="openDedicatedViewer"
  />
</template>

<script setup lang="ts">
import { onUnmounted } from 'vue'

import AssetDetailsModal from '@/platform/assets/components/details/AssetDetailsModal.vue'
import { openDedicatedViewer } from '@/platform/assets/integration/openDedicatedViewer'
import { useNodeOutputDetailsStore } from '@/platform/assets/stores/nodeOutputDetailsStore'

const store = useNodeOutputDetailsStore()
onUnmounted(store.close)
</script>
