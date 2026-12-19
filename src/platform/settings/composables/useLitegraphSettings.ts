import { watch, watchEffect } from 'vue'

import { setAllHiddenLinksRevealed } from '@/lib/litegraph/src/canvas/linkRevealState'
import { clearLinkSelection } from '@/lib/litegraph/src/canvas/linkSelection'
import { releaseWireTiles } from '@/lib/litegraph/src/canvas/wireTiles'
import {
  CanvasPointer,
  LGraphNode,
  LiteGraph
} from '@/lib/litegraph/src/litegraph'
import { LinkRenderType } from '@comfyorg/graph-model/globalEnums'
import { useSettingStore } from '@/platform/settings/settingStore'
// oxlint-disable-next-line comfy/no-restricted-paths
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'

/**
 * Watch for changes in the setting store and update the LiteGraph settings accordingly.
 */
export const useLitegraphSettings = () => {
  const settingStore = useSettingStore()
  const canvasStore = useCanvasStore()

  watch(
    [
      () => settingStore.get('Comfy.Graph.CanvasInfo'),
      () => canvasStore.canvas,
      () => canvasStore.isPickingNodes
    ],
    ([canvasInfoEnabled, canvas, picking]) => {
      if (canvas) {
        canvas.show_info = canvasInfoEnabled && !picking
        canvas.draw(false, true)
      }
    },
    { immediate: true }
  )

  watchEffect(() => {
    const zoomSpeed = settingStore.get('Comfy.Graph.ZoomSpeed')
    if (canvasStore.canvas) {
      canvasStore.canvas.zoom_speed = zoomSpeed
    }
  })

  watchEffect(() => {
    const autoPanSpeed = settingStore.get('Comfy.Graph.AutoPanSpeed')
    if (canvasStore.canvas) {
      canvasStore.canvas.auto_pan_speed = autoPanSpeed
    }
  })

  watchEffect(() => {
    LiteGraph.snaps_for_comfy = settingStore.get(
      'Comfy.Node.AutoSnapLinkToSlot'
    )
  })

  watchEffect(() => {
    LiteGraph.snap_highlights_node = settingStore.get(
      'Comfy.Node.SnapHighlightsNode'
    )
  })

  watchEffect(() => {
    LGraphNode.keepAllLinksOnBypass = settingStore.get(
      'Comfy.Node.BypassAllLinksOnDelete'
    )
  })

  watchEffect(() => {
    LiteGraph.middle_click_slot_add_default_node = settingStore.get(
      'Comfy.Node.MiddleClickRerouteNode'
    )
  })

  watchEffect(() => {
    LiteGraph.prefer_link_reroutes = settingStore.get(
      'LiteGraph.Reroute.PreferLinkReroutes'
    )
  })

  watch(
    [() => settingStore.get('Comfy.LinkRenderMode'), () => canvasStore.canvas],
    ([linkRenderMode, canvas]) => {
      if (canvas) {
        canvas.links_render_mode = linkRenderMode
        if (linkRenderMode === LinkRenderType.HIDDEN_LINK)
          clearLinkSelection(canvas)
        canvas.setDirty(false, true)
      }
    },
    { immediate: true }
  )

  watch(
    [
      () => settingStore.get('Comfy.Canvas.RevealHiddenLinks'),
      () => canvasStore.canvas
    ],
    ([revealed, canvas]) => {
      setAllHiddenLinksRevealed(revealed)
      canvas?.setDirty(false, true)
    },
    { immediate: true }
  )

  watch(
    [
      () => settingStore.get('LiteGraph.Canvas.MinFontSizeForLOD'),
      () => canvasStore.canvas
    ],
    ([minFontSizeForLOD, canvas]) => {
      if (canvas) {
        canvas.min_font_size_for_lod = minFontSizeForLOD
        canvas.setDirty(true, true)
      }
    },
    { immediate: true }
  )

  watch(
    [
      () => settingStore.get('Comfy.Graph.LinkMarkers'),
      () => canvasStore.canvas
    ],
    ([linkMarkerShape, canvas]) => {
      if (canvas) {
        canvas.linkMarkerShape = linkMarkerShape
        canvas.setDirty(false, true)
      }
    },
    { immediate: true }
  )

  watchEffect(() => {
    const maximumFps = settingStore.get('LiteGraph.Canvas.MaximumFps')
    const { canvas } = canvasStore
    if (canvas) canvas.maximumFps = maximumFps
  })

  watch(
    [
      () => settingStore.get('LiteGraph.Canvas.CssBackdrop'),
      () => canvasStore.canvas
    ],
    ([cssBackdrop, canvas]) => {
      if (canvas) {
        canvas.cssBackdrop = cssBackdrop
        canvas.setDirty(true, true)
      }
    },
    { immediate: true }
  )

  watch(
    [
      () => settingStore.get('LiteGraph.Canvas.WireTiles'),
      () => canvasStore.canvas
    ],
    ([wireTiles, canvas]) => {
      if (!canvas) return
      canvas.wireTiles = wireTiles
      if (!wireTiles) releaseWireTiles(canvas)
      canvas.setDirty(false, true)
    },
    { immediate: true }
  )

  watchEffect(() => {
    const dragZoomEnabled = settingStore.get('Comfy.Graph.CtrlShiftZoom')
    const { canvas } = canvasStore
    if (canvas) canvas.dragZoomEnabled = dragZoomEnabled
  })

  watchEffect(() => {
    const liveSelection = settingStore.get('Comfy.Graph.LiveSelection')
    const { canvas } = canvasStore
    if (canvas) canvas.liveSelection = liveSelection
  })

  watchEffect(() => {
    CanvasPointer.doubleClickTime = settingStore.get(
      'Comfy.Pointer.DoubleClickTime'
    )
  })

  watchEffect(() => {
    CanvasPointer.maxClickDrift = settingStore.get('Comfy.Pointer.ClickDrift')
  })

  watchEffect(() => {
    LiteGraph.CANVAS_GRID_SIZE = settingStore.get('Comfy.SnapToGrid.GridSize')
  })

  watchEffect(() => {
    LiteGraph.alwaysSnapToGrid = settingStore.get('pysssss.SnapToGrid')
  })

  watchEffect(() => {
    LiteGraph.context_menu_scaling = settingStore.get(
      'LiteGraph.ContextMenu.Scaling'
    )
  })

  watchEffect(() => {
    LiteGraph.Reroute.maxSplineOffset = settingStore.get(
      'LiteGraph.Reroute.SplineOffset'
    )
  })

  watchEffect(() => {
    const navigationMode = settingStore.get('Comfy.Canvas.NavigationMode') as
      | 'standard'
      | 'legacy'
      | 'custom'

    LiteGraph.canvasNavigationMode = navigationMode
    LiteGraph.macTrackpadGestures = navigationMode === 'standard'
  })

  watchEffect(() => {
    const leftMouseBehavior = settingStore.get(
      'Comfy.Canvas.LeftMouseClickBehavior'
    ) as 'panning' | 'select'
    LiteGraph.leftMouseClickBehavior = leftMouseBehavior
  })

  watchEffect(() => {
    const mouseWheelScroll = settingStore.get(
      'Comfy.Canvas.MouseWheelScroll'
    ) as 'panning' | 'zoom'
    LiteGraph.mouseWheelScroll = mouseWheelScroll
  })

  watchEffect(() => {
    LiteGraph.saveViewportWithGraph = settingStore.get(
      'Comfy.EnableWorkflowViewRestore'
    )
  })
  watchEffect(() => {
    LiteGraph.trimNumericTrailingZeros = settingStore.get(
      'Comfy.TrimFloatTrailingZeros'
    )
  })
  watchEffect(() => {
    LiteGraph.namedValuesRestore = settingStore.get(
      'Comfy.Workflow.NamedValuesRestore'
    )
  })

  watchEffect(() => {
    const selectChildren = settingStore.get(
      'LiteGraph.Group.SelectChildrenOnClick'
    )
    if (canvasStore.canvas)
      canvasStore.canvas.groupSelectChildren = selectChildren
  })
}
