<template>
  <div
    class="m-auto w-[min(90vw,42rem)] rounded-2xl bg-background/80 p-8 backdrop-blur-sm"
  >
    <WaveAudioPlayer
      :src="resultItemUrl(result)"
      variant="expanded"
      :height="120"
      :bar-count="80"
    />
  </div>
</template>

<script setup lang="ts">
import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'

import WaveAudioPlayer from '@/components/common/WaveAudioPlayer.vue'
import { resultItemUrl } from '@/utils/resultItemUrl'

const { result } = defineProps<{
  result: AugmentedResultItem
}>()
</script>
