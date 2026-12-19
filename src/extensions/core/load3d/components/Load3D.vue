<template>
  <div
    class="relative size-full"
    @mouseenter="handleMouseEnter"
    @mouseleave="handleMouseLeave"
    @pointerdown.stop
  >
    <Load3DMenuBar
      v-model:scene-config="sceneConfig"
      v-model:model-config="modelConfig"
      v-model:camera-config="cameraConfig"
      v-model:light-config="lightConfig"
      v-model:is-recording="isRecording"
      v-model:has-recording="hasRecording"
      v-model:recording-duration="recordingDuration"
      v-model:playing="playing"
      v-model:selected-speed="selectedSpeed"
      v-model:selected-animation="selectedAnimation"
      v-model:animation-progress="animationProgress"
      :animations="animations"
      :animation-duration="animationDuration"
      :can-use-gizmo="canUseGizmo"
      :can-use-lighting="canUseLighting"
      :can-export="canExport"
      :can-use-hdri="canUseHdri"
      :can-use-background-image="canUseBackgroundImage"
      :can-fit-to-viewer="canFitToViewer"
      :can-center-camera-on-model="canCenterCameraOnModel"
      :node="node as LGraphNode"
      :enable-viewer="enable3DViewer"
      :can-use-recording="canUseRecording && !isPreview"
      :material-modes="materialModes"
      :has-skeleton="hasSkeleton"
      :model-stats="modelStats"
      :source-format="sourceFormat"
      @update-background-image="handleBackgroundImageUpdate"
      @update-hdri-file="handleHDRIFileUpdate"
      @export-model="handleExportModel"
      @fit-to-viewer="handleFitToViewer"
      @center-camera="handleCenterCameraOnModel"
      @toggle-gizmo="handleToggleGizmo"
      @set-gizmo-mode="handleSetGizmoMode"
      @reset-gizmo-transform="handleResetGizmoTransform"
      @start-recording="handleStartRecording"
      @stop-recording="handleStopRecording"
      @export-recording="handleExportRecording"
      @clear-recording="handleClearRecording"
      @seek="handleSeek"
    >
      <Load3DScene
        v-if="node"
        :initialize-load3d="initializeLoad3d"
        :cleanup="cleanup"
        :loading="loading"
        :loading-message="loadingMessage"
        :on-model-drop="isPreview ? undefined : handleModelDrop"
        :is-preview="isPreview"
      />
    </Load3DMenuBar>
  </div>
</template>

<script setup lang="ts">
import { computed, toRaw, watch } from 'vue'

import Load3DMenuBar from '@/extensions/core/load3d/components/Load3DMenuBar.vue'
import Load3DScene from '@/extensions/core/load3d/components/Load3DScene.vue'
import { useLoad3d } from '@/extensions/core/load3d/composables/useLoad3d'
import { setAnimationStripShown } from '@/extensions/core/load3d/viewportMinHeight'
import { useLiveGraphNode } from '@/composables/useLiveGraphNode'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { useSettingStore } from '@/platform/settings/settingStore'
import type { ComponentWidget } from '@/types/domWidget'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { useApp } from '@/scripts/appInstance'
import { resolveNode } from '@/utils/litegraphUtil'

const {
  widget,
  nodeId,
  canUseRecording = true,
  canUseHdri = true,
  canUseBackgroundImage = true
} = defineProps<{
  widget?: ComponentWidget<string[]>
  nodeId?: NodeId
  canUseRecording?: boolean
  canUseHdri?: boolean
  canUseBackgroundImage?: boolean
}>()

const node = useLiveGraphNode(() => {
  if (widget?.node) return widget.node
  return nodeId ? resolveNode(nodeId, useApp().rootGraphOrUndefined) : null
})

const {
  // configs
  sceneConfig,
  modelConfig,
  cameraConfig,
  lightConfig,

  // other state
  isRecording,
  isPreview,
  canFitToViewer,
  canCenterCameraOnModel,
  canUseGizmo,
  canUseLighting,
  canExport,
  materialModes,
  hasSkeleton,
  modelStats,
  sourceFormat,
  hasRecording,
  recordingDuration,
  animations,
  playing,
  selectedSpeed,
  selectedAnimation,
  animationProgress,
  animationDuration,
  loading,
  loadingMessage,

  // Methods
  initializeLoad3d,
  handleMouseEnter,
  handleMouseLeave,
  handleStartRecording,
  handleStopRecording,
  handleExportRecording,
  handleClearRecording,
  handleSeek,
  handleBackgroundImageUpdate,
  handleHDRIFileUpdate,
  handleExportModel,
  handleModelDrop,
  handleFitToViewer,
  handleCenterCameraOnModel,
  handleToggleGizmo,
  handleSetGizmoMode,
  handleResetGizmoTransform,
  cleanup
} = useLoad3d(node)

watch(
  [node, () => animations.value.length > 0],
  ([liveNode, shown]) => {
    if (liveNode) setAnimationStripShown(toRaw(liveNode), { shown })
  },
  { immediate: true }
)

const enable3DViewer = computed(() =>
  useSettingStore().get('Comfy.Load3D.3DViewerEnable')
)
</script>
