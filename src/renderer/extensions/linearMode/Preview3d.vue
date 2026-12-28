<script setup lang="ts">
import { onUnmounted, ref, useTemplateRef, watch } from 'vue'

import AnimationControls from '@/extensions/core/load3d/components/controls/AnimationControls.vue'
import Load3DControls from '@/extensions/core/load3d/components/Load3DControls.vue'
import { useLoad3dViewer } from '@/extensions/core/load3d/composables/useLoad3dViewer'

const { modelUrl } = defineProps<{
  modelUrl: string
}>()

const containerRef = useTemplateRef('containerRef')

const viewer = ref(useLoad3dViewer())

watch(
  [containerRef, () => modelUrl],
  async () => {
    if (!containerRef.value || !modelUrl) return

    viewer.value.cleanup()
    await viewer.value.initializeStandaloneViewer(containerRef.value, modelUrl)
  },
  { flush: 'post' },
)

onUnmounted(() => {
  viewer.value.cleanup()
})

//TODO: refactor to add control buttons
</script>
<template>
  <div
    ref="containerRef"
    class="relative size-full self-center md:w-[calc(100%-150px)]"
    @mouseenter="viewer.handleMouseEnter"
    @mouseleave="viewer.handleMouseLeave"
    @resize="viewer.handleResize"
  >
    <div class="pointer-events-none absolute top-0 left-0 size-full">
      <Load3DControls
        v-model:scene-config="viewer"
        v-model:model-config="viewer"
        v-model:camera-config="viewer"
        v-model:light-config="viewer"
        :can-use-gizmo="viewer.canUseGizmo"
        :can-use-lighting="viewer.canUseLighting"
        :can-export="viewer.canExport"
        :material-modes="viewer.materialModes"
        :has-skeleton="viewer.hasSkeleton"
        :source-format="viewer.sourceFormat"
        @update-background-image="viewer.handleBackgroundImageUpdate"
        @export-model="viewer.exportModel"
      />
      <AnimationControls
        v-if="viewer.animations && viewer.animations.length > 0"
        v-model:animations="viewer.animations"
        v-model:playing="viewer.playing"
        v-model:selected-speed="viewer.selectedSpeed"
        v-model:selected-animation="viewer.selectedAnimation"
        v-model:animation-progress="viewer.animationProgress"
        v-model:animation-duration="viewer.animationDuration"
        @seek="viewer.handleSeek"
      />
    </div>
  </div>
</template>
