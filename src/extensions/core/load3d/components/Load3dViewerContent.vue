<template>
  <div
    ref="viewerContentRef"
    class="flex size-full max-sm:flex-col"
    @mouseenter="viewer.handleMouseEnter"
    @mouseleave="viewer.handleMouseLeave"
  >
    <div
      class="relative flex-1 max-sm:h-[42dvh] max-sm:w-full max-sm:flex-none"
    >
      <div
        ref="containerRef"
        class="absolute size-full"
        @resize="viewer.handleResize"
        @dragover.prevent.stop="handleDragOver"
        @dragleave.stop="handleDragLeave"
        @drop.prevent.stop="handleDrop"
      />
      <AnimationControls
        v-if="viewer.animations.value && viewer.animations.value.length > 0"
        v-model:animations="viewer.animations.value"
        v-model:playing="viewer.playing.value"
        v-model:selected-speed="viewer.selectedSpeed.value"
        v-model:selected-animation="viewer.selectedAnimation.value"
        v-model:animation-progress="viewer.animationProgress.value"
        v-model:animation-duration="viewer.animationDuration.value"
        @seek="viewer.handleSeek"
      />
      <div
        v-if="isDragging"
        class="pointer-events-none absolute inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
      >
        <div
          class="rounded-lg border-2 border-dashed border-blue-400 bg-blue-500/20 px-6 py-4 text-lg font-medium text-blue-100"
        >
          {{ dragMessage }}
        </div>
      </div>
    </div>

    <div
      class="flex w-72 flex-col max-sm:min-h-0 max-sm:w-full max-sm:flex-1 max-sm:border-t max-sm:border-border"
      data-testid="load3d-viewer-sidebar"
    >
      <div class="flex-1 overflow-y-auto p-4 max-sm:p-2">
        <div class="space-y-2">
          <div class="space-y-4 p-2">
            <SceneControls
              v-model:background-color="viewer.backgroundColor.value"
              v-model:show-grid="viewer.showGrid.value"
              v-model:background-render-mode="viewer.backgroundRenderMode.value"
              v-model:fov="viewer.fov.value"
              :has-background-image="viewer.hasBackgroundImage.value"
              :disable-background-upload="viewer.isStandaloneMode.value"
              @update-background-image="viewer.handleBackgroundImageUpdate"
            />
          </div>

          <div class="space-y-4 p-2">
            <ModelControls
              v-model:up-direction="viewer.upDirection.value"
              v-model:material-mode="viewer.materialMode.value"
              :material-modes="viewer.materialModes.value"
            />
          </div>

          <div class="space-y-4 p-2">
            <CameraControls
              v-model:camera-type="viewer.cameraType.value"
              v-model:fov="viewer.fov.value"
            />
          </div>

          <div v-if="viewer.canUseLighting.value" class="space-y-4 p-2">
            <LightControls
              v-model:light-intensity="viewer.lightIntensity.value"
            />
          </div>

          <div v-if="viewer.canUseGizmo.value" class="space-y-4 p-2">
            <GizmoControls
              v-model:gizmo-enabled="viewer.gizmoEnabled.value"
              v-model:gizmo-mode="viewer.gizmoMode.value"
              @reset-transform="viewer.resetGizmoTransform"
            />
          </div>

          <div v-if="viewer.canExport.value" class="space-y-4 p-2">
            <ExportControls
              :source-format="viewer.sourceFormat.value"
              @export-model="viewer.exportModel"
            />
          </div>
        </div>
      </div>

      <div
        class="p-4 max-sm:border-t max-sm:border-border max-sm:p-2 max-sm:pb-[calc(0.5rem+env(safe-area-inset-bottom))]"
      >
        <div class="flex gap-2">
          <Button
            variant="secondary"
            class="max-sm:w-full"
            @click="handleCancel"
          >
            <i class="icon-[lucide--x]" />
            {{ t('g.cancel') }}
          </Button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { onBeforeUnmount, onMounted, ref, toRaw } from 'vue'
import { useI18n } from 'vue-i18n'

import AnimationControls from '@/extensions/core/load3d/components/controls/AnimationControls.vue'
import CameraControls from '@/extensions/core/load3d/components/controls/viewer/ViewerCameraControls.vue'
import ExportControls from '@/extensions/core/load3d/components/controls/viewer/ViewerExportControls.vue'
import GizmoControls from '@/extensions/core/load3d/components/controls/viewer/ViewerGizmoControls.vue'
import LightControls from '@/extensions/core/load3d/components/controls/viewer/ViewerLightControls.vue'
import ModelControls from '@/extensions/core/load3d/components/controls/viewer/ViewerModelControls.vue'
import SceneControls from '@/extensions/core/load3d/components/controls/viewer/ViewerSceneControls.vue'
import { useLoad3dDrag } from '@/extensions/core/load3d/composables/useLoad3dDrag'
import { useLoad3dViewer } from '@/extensions/core/load3d/composables/useLoad3dViewer'
import { useLoad3dService } from '@/extensions/core/load3d/services/load3dService'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { useDialogStore } from '@/stores/dialogStore'

const { t } = useI18n()
const props = defineProps<{
  node?: LGraphNode
  modelUrl?: string
}>()

const viewerContentRef = ref<HTMLDivElement>()
const containerRef = ref<HTMLDivElement>()
const mutationObserver = ref<MutationObserver | null>(null)

const isStandaloneMode = !props.node && props.modelUrl

// Use sync version since useLoad3dViewer is already imported (module is loaded)
const viewer = props.node
  ? useLoad3dService().getOrCreateViewerSync(toRaw(props.node), useLoad3dViewer)
  : useLoad3dViewer()

const { isDragging, dragMessage, handleDragOver, handleDragLeave, handleDrop } =
  useLoad3dDrag({
    onModelDrop: async (file) => {
      await viewer.handleModelDrop(file)
    },
    disabled: viewer.isPreview.value || !!isStandaloneMode,
  })

onMounted(async () => {
  if (!containerRef.value) return

  if (isStandaloneMode && props.modelUrl) {
    await viewer.initializeStandaloneViewer(containerRef.value, props.modelUrl)
  } else if (props.node) {
    const source = await useLoad3dService().getLoad3dAsync(props.node)
    if (source) {
      await viewer.initializeViewer(containerRef.value, source)
    }
  }

  if (viewerContentRef.value) {
    mutationObserver.value = new MutationObserver((mutations) => {
      mutations.forEach((mutation) => {
        if (
          mutation.type === 'attributes' &&
          mutation.attributeName === 'maximized'
        ) {
          setTimeout(() => {
            viewer.refreshViewport()
          }, 0)
        }
      })
    })

    mutationObserver.value.observe(viewerContentRef.value, {
      attributes: true,
      attributeFilter: ['maximized'],
    })
  }

  window.addEventListener('resize', viewer.handleResize)
})

const handleCancel = () => {
  if (!isStandaloneMode) {
    viewer.restoreInitialState()
  }
  useDialogStore().closeDialog()
}

onBeforeUnmount(() => {
  window.removeEventListener('resize', viewer.handleResize)

  if (mutationObserver.value) {
    mutationObserver.value.disconnect()
    mutationObserver.value = null
  }

  // we will manually cleanup the viewer in dialog close handler
})
</script>
