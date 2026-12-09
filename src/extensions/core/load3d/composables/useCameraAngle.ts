import { computed, ref, toRaw, toValue, watch } from 'vue'
import type { MaybeRef } from 'vue'

import {
  createSceneHoverHandlers,
  useViewportNodeWiring
} from '@/extensions/core/load3d/composables/useViewportNodeWiring'
import { CameraAngleViewport } from '@comfyorg/viewport3d/cameraAngle/CameraAngleViewport'
import {
  clampState,
  describeCameraAngle,
  roundState
} from '@comfyorg/viewport3d/cameraAngle/cameraAngleMath'
import {
  CAMERA_ANGLE_WIDGET_NAMES,
  DEFAULT_CAMERA_ANGLE_STATE
} from '@comfyorg/viewport3d/cameraAngle/types'
import type {
  CameraAngleField,
  CameraAngleState,
  CameraAngleViewMode,
  SubjectFaceLabels
} from '@comfyorg/viewport3d/cameraAngle/types'
import {
  readStateFromWidgets,
  readViewMode,
  writeStateToWidgets,
  writeViewMode
} from '@/extensions/core/load3d/cameraAngle/widgetBridge'
import type { NodeWithWidgets } from '@/extensions/core/load3d/cameraAngle/widgetBridge'
import { t } from '@/i18n'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { useToast } from '@/components/ui/toast/toastStore'
import { widgetInputImageUrls } from '@/composables/widgetInputSource'
import type { NodeId } from '@comfyorg/graph-model/nodeId'

const IMAGE_INPUT_NAME = 'image'
const WIDGET_NAMES = Object.values(CAMERA_ANGLE_WIDGET_NAMES)

export interface UseCameraAngleOptions {
  faceLabels?: () => SubjectFaceLabels
  renderedNodeId?: () => NodeId | undefined
}

export function useCameraAngle(
  nodeRef: MaybeRef<LGraphNode | undefined>,
  options: UseCameraAngleOptions = {}
) {
  const wiring = useViewportNodeWiring()
  let viewport: CameraAngleViewport | null = null

  const state = ref<CameraAngleState>(DEFAULT_CAMERA_ANGLE_STATE)
  const viewMode = ref<CameraAngleViewMode>('camera')
  const previewVisible = ref(false)
  const prompt = computed(() => describeCameraAngle(state.value))

  const rawNode = () => toRaw(toValue(nodeRef))

  const subjectImageUrl = computed(() => {
    const raw = rawNode()
    if (!raw) return null
    const renderedNodeId = options.renderedNodeId?.() ?? raw.id
    return (
      widgetInputImageUrls(raw, IMAGE_INPUT_NAME, renderedNodeId)?.[0] ?? null
    )
  })

  const initialize = (container: HTMLElement): void => {
    const raw = rawNode()
    if (!raw) return
    if (viewport) cleanup()

    try {
      const target = raw as NodeWithWidgets
      state.value = readStateFromWidgets(target)
      viewMode.value = readViewMode(target)
      viewport = new CameraAngleViewport(container, state.value, {
        faceLabels: options.faceLabels?.(),
        onStateChange: (next) => {
          state.value = roundState(next)
          writeStateToWidgets(target, next)
        }
      })
      viewport.setViewMode(viewMode.value)
      viewport.setPreviewVisible(previewVisible.value)
      wiring.wireWidgets(target, WIDGET_NAMES, () => {
        if (!viewport) return
        state.value = readStateFromWidgets(target)
        viewport.applyState(state.value)
      })
      wiring.wireNode(raw, {
        viewport: () => viewport?.viewport
      })
      void viewport.setImage(subjectImageUrl.value)
    } catch (error) {
      console.error('Failed to initialize CameraAngleViewport:', error)
      cleanup()
      useToast().warning(t('toastMessages.failedToInitializeCameraAngleViewer'))
    }
  }

  const cleanup = (): void => {
    wiring.unwire()
    viewport?.remove()
    viewport = null
  }

  const { handleMouseEnter, handleMouseLeave } = createSceneHoverHandlers(
    () => viewport?.viewport
  )

  const setViewMode = (mode: CameraAngleViewMode): void => {
    viewMode.value = mode
    const raw = rawNode()
    if (raw) writeViewMode(raw as NodeWithWidgets, mode)
    viewport?.setViewMode(mode)
  }

  const setPreviewVisible = (visible: boolean): void => {
    previewVisible.value = visible
    viewport?.setPreviewVisible(visible)
  }

  const setField = (field: CameraAngleField, value: number): void => {
    const next = clampState({ ...state.value, [field]: value })
    state.value = next
    const raw = rawNode()
    if (raw) writeStateToWidgets(raw as NodeWithWidgets, next)
    viewport?.applyState(next)
  }

  watch(subjectImageUrl, (url) => {
    void viewport?.setImage(url)
  })

  return {
    initialize,
    cleanup,
    handleMouseEnter,
    handleMouseLeave,
    setViewMode,
    setPreviewVisible,
    setField,
    state,
    viewMode,
    previewVisible,
    prompt
  }
}
