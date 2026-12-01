<template>
  <p
    v-if="buildAdd?.status === 'failed'"
    role="alert"
    class="m-0 text-destructive"
  >
    {{ buildAdd.error }}
  </p>
  <p v-else-if="buildAdd?.status === 'adding'" class="m-0">
    {{ $t('assetBrowser.fileUpload.addingToBuild') }}
  </p>
  <p v-else-if="buildAdd?.status === 'added'" class="m-0">
    {{ $t('assetBrowser.fileUpload.addedToBuild') }}
  </p>
</template>

<script setup lang="ts">
import type { BuildModelAdd } from '@/platform/assets/composables/useUploadModelFile'

const { buildAdd } = defineProps<{
  buildAdd?: BuildModelAdd
}>()
</script>
