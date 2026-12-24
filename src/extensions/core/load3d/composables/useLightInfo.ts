import { onGraphIntent } from '@comfyorg/graph-state/graphIntents'
import type { LGraphNode } from '@comfyorg/litegraph/LGraphNode'
import { reportError } from '@comfyorg/telemetry/reportError'
import { LightInfoViewport } from '@comfyorg/viewport3d/lightInfo/LightInfoViewport'
import type { LightTransformGizmoMode } from '@comfyorg/viewport3d/lightInfo/LightInfoViewport'
import { normalizeLightsValue } from '@comfyorg/viewport3d/lightInfo/lightsValue'
import {
  cloneLights,
  createDefaultLight,
} from '@comfyorg/viewport3d/lightInfo/types'
import type {
  LightInfoEntry,
  LightInfoType,
} from '@comfyorg/viewport3d/lightInfo/types'
import { computed, ref, toRaw, unref } from 'vue'
import type { MaybeRef } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { useWidgetValueHistory } from '@/composables/useWidgetValueHistory'
import {
  getNodeWidgetValue,
  setNodeWidgetValue,
} from '@/core/graph/widgets/nodeWidgetValues'
import {
  createSceneHoverHandlers,
  useViewportNodeWiring,
} from '@/extensions/core/load3d/composables/useViewportNodeWiring'
import { t } from '@/i18n'
import type { WidgetHistoryScope } from '@/stores/widgetHistoryStore'

const EDITOR_WIDGET_NAME = 'editor_state'

export function useLightInfo(
  nodeRef: MaybeRef<LGraphNode | undefined>,
  historyScope: () => WidgetHistoryScope | null = () => null,
) {
  let viewport: LightInfoViewport | null = null
  let host: LGraphNode | null = null
  let stopObserving: (() => void) | null = null
  const wiring = useViewportNodeWiring()
  let suppressEcho = false

  const lights = ref<LightInfoEntry[]>([])
  const selectedIndex = ref(-1)

  const selectedLight = computed<LightInfoEntry | null>(
    () => lights.value[selectedIndex.value] ?? null,
  )

  const {
    canUndo,
    canRedo,
    undo,
    redo,
    commit: commitHistory,
    syncBaseline,
    discardHistory,
  } = useWidgetValueHistory({
    scope: historyScope,
    read: () => lights.value,
    apply: (value) => commit(normalizeLightsValue(value)),
  })

  const initialize = (container: HTMLElement): void => {
    const raw = toRaw(unref(nodeRef))
    if (!raw) return
    if (viewport) cleanup()

    try {
      host = raw
      lights.value = normalizeLightsValue(
        getNodeWidgetValue(raw, EDITOR_WIDGET_NAME),
      )
      selectedIndex.value = lights.value.length ? 0 : -1
      syncBaseline()
      viewport = new LightInfoViewport(container, lights.value, {
        onLightsChange: (next) => {
          lights.value = next
          writeWidgetValue(next)
        },
        onSelectLight: (index) => {
          selectedIndex.value = index
        },
        onEditEnd: () => commitHistory(),
      })
      viewport.applyLights(lights.value, selectedIndex.value)
      observeExternalChanges(raw)
      wiring.wireNode(raw, { viewport: () => viewport?.viewport })
    } catch (error) {
      reportError(error, {
        errorType: 'failure_initializing_light_info_viewport',
        surface: 'graph',
      })
      cleanup()
      useToast().warning(t('toastMessages.failedToInitializeLightInfoViewer'))
    }
  }

  const cleanup = (): void => {
    stopObserving?.()
    stopObserving = null
    wiring.unwire()
    host = null
    viewport?.remove()
    viewport = null
  }

  const { handleMouseEnter, handleMouseLeave } = createSceneHoverHandlers(
    () => viewport?.viewport,
  )

  const setGizmosVisible = (on: boolean): void => {
    viewport?.setGizmosVisible(on)
  }

  const setTransformGizmoMode = (mode: LightTransformGizmoMode): void => {
    viewport?.setTransformGizmoMode(mode)
  }

  const resetViewToOutput = (): void => {
    viewport?.resetViewToOutput()
  }

  const setCameraLocked = (locked: boolean): void => {
    viewport?.setCameraLocked(locked)
  }

  const selectLight = (index: number): void => {
    if (index < 0 || index >= lights.value.length) return
    selectedIndex.value = index
    viewport?.applyLights(lights.value, index)
  }

  const addLight = (type: LightInfoType): void => {
    const next = [...lights.value, createDefaultLight(type)]
    selectedIndex.value = next.length - 1
    commit(next)
    commitHistory()
  }

  const removeSelectedLight = (): void => {
    if (selectedIndex.value < 0) return
    const next = [...lights.value]
    next.splice(selectedIndex.value, 1)
    selectedIndex.value = Math.min(selectedIndex.value, next.length - 1)
    commit(next)
    commitHistory()
  }

  const updateSelectedLight = (patch: Partial<LightInfoEntry>): void => {
    const current = selectedLight.value
    if (!current) return
    const next = [...lights.value]
    next[selectedIndex.value] = normalizeLightsValue([
      { ...current, ...patch },
    ])[0]
    commit(next)
    commitHistory(
      `light:${selectedIndex.value}:${Object.keys(patch).sort().join(',')}`,
    )
  }

  const setSelectedLightType = (type: LightInfoType): void => {
    const current = selectedLight.value
    if (!current || current.type === type) return
    const base = createDefaultLight(type)
    const next = [...lights.value]
    next[selectedIndex.value] = {
      ...base,
      color: current.color,
      position: { ...current.position },
      ...(base.target && current.target
        ? { target: { ...current.target } }
        : {}),
    }
    commit(next)
    commitHistory()
  }

  function commit(next: LightInfoEntry[]): void {
    lights.value = next
    if (selectedIndex.value >= next.length) {
      selectedIndex.value = next.length - 1
    } else if (selectedIndex.value < 0 && next.length) {
      selectedIndex.value = 0
    }
    writeWidgetValue(next)
    viewport?.applyLights(next, selectedIndex.value)
  }

  function writeWidgetValue(next: LightInfoEntry[]): void {
    if (!host) return
    suppressEcho = true
    try {
      setNodeWidgetValue(host, EDITOR_WIDGET_NAME, cloneLights(next))
    } finally {
      suppressEcho = false
    }
  }

  function applyExternalValue(value: unknown): void {
    if (suppressEcho || !viewport) return
    lights.value = normalizeLightsValue(value)
    if (selectedIndex.value >= lights.value.length) {
      selectedIndex.value = lights.value.length - 1
    } else if (selectedIndex.value < 0 && lights.value.length) {
      selectedIndex.value = 0
    }
    viewport.applyLights(lights.value, selectedIndex.value)
    discardHistory()
  }

  function observeExternalChanges(target: LGraphNode): void {
    const graphId = target.graph?.rootGraph.id
    if (!graphId) return
    stopObserving = onGraphIntent((intent) => {
      if (
        intent.type === 'set_widget' &&
        intent.graphId === graphId &&
        intent.nodeId === target.id &&
        intent.name === EDITOR_WIDGET_NAME
      ) {
        applyExternalValue(intent.value)
      }
    })
  }

  return {
    initialize,
    cleanup,
    handleMouseEnter,
    handleMouseLeave,
    setGizmosVisible,
    setTransformGizmoMode,
    resetViewToOutput,
    setCameraLocked,
    lights,
    selectedIndex,
    selectedLight,
    selectLight,
    addLight,
    removeSelectedLight,
    updateSelectedLight,
    setSelectedLightType,
    canUndo,
    canRedo,
    undo,
    redo,
  }
}
