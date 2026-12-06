<template>
  <div
    v-show="isLoading"
    data-testid="app-loading-overlay"
    class="fixed inset-0 z-blocking bg-black/10"
    :aria-busy="isLoading"
  />
</template>

<script setup lang="ts">
import { computed, onMounted, watch } from 'vue'

import { useAgentExtensionNotices } from '@/composables/useAgentExtensionNotices'
import { useConflictDetection } from '@/platform/customNodes/manager/composables/useConflictDetection'
import { useWorkspaceStore } from '@/stores/workspaceStore'

const workspaceStore = useWorkspaceStore()
const conflictDetection = useConflictDetection()
useAgentExtensionNotices()

const isLoading = computed<boolean>(() => workspaceStore.spinner)

watch(
  isLoading,
  (loading, prevLoading) => {
    if (prevLoading && !loading) {
      document.getElementById('splash-loader')?.remove()
    }
  },
  { flush: 'post' }
)

onMounted(() => {
  void conflictDetection.initializeConflictDetection()
})
</script>
