import type { Point2D as Position } from '@comfyorg/shared-frontend-utils/geometry'
import { reportError } from '@comfyorg/telemetry/reportError'
import type { NodeAddSource } from '@comfyorg/telemetry/types'
import { ref, shallowRef } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { t } from '@/i18n'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { withNodeAddSource } from '@/platform/telemetry/nodeAdded/nodeAddSource'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useLitegraphService } from '@/services/litegraphService'
import { matchesWidgetName } from '@/utils/widgetBinding'
import type { WidgetValueBinding } from '@/utils/widgetBinding'

type DragMode = 'click' | 'native'

interface StartDragOptions {
  mode?: DragMode
  widgetValues?: readonly WidgetValueBinding[]
  source?: NodeAddSource
}

const isDragging = ref(false)
const draggedNode = shallowRef<ComfyNodeDefImpl | null>(null)
const dragMode = ref<DragMode>('click')
const lastNativeDragPosition = shallowRef<Position>()
const pendingWidgetValues = shallowRef<readonly WidgetValueBinding[]>()
const pendingSource = ref<NodeAddSource>('sidebar_drag')
let listenersSetup = false

const MAX_DIAGNOSTIC_FIELD_LENGTH = 128

function boundDiagnosticField(value: string) {
  return value.slice(0, MAX_DIAGNOSTIC_FIELD_LENGTH)
}

// Firefox dragend can report stale clientX/Y and `drag` can fire with
// (0, 0). dragover on the target reliably reports real client coords.
// https://bugzilla.mozilla.org/show_bug.cgi?id=1773886
function trackNativeDragPosition(e: DragEvent) {
  if (dragMode.value !== 'native') return
  if (e.clientX === 0 && e.clientY === 0) return
  lastNativeDragPosition.value = { x: e.clientX, y: e.clientY }
}

function applyWidgetValues(
  node: LGraphNode,
  values: readonly WidgetValueBinding[],
) {
  for (const { selector, value } of values) {
    const widget = node.widgets?.find((w) =>
      matchesWidgetName(w.name, selector),
    )
    if (!widget) {
      const nodeType = boundDiagnosticField(node.type)
      const widgetName = boundDiagnosticField(String(selector))
      reportError(
        new Error(
          `Widget "${widgetName}" is missing from added node ${nodeType}`,
        ),
        {
          surface: 'graph',
          errorType: 'failure_setting_dragged_node_widget',
          tags: {
            failure_kind: 'bad_state',
            feature_area: 'nodes',
            operation: 'configure',
            outcome: 'failed',
          },
          context: {
            drag_mode: dragMode.value,
            node_type: nodeType,
            widget_name: widgetName,
          },
          level: 'error',
        },
      )
      useToast().warning(t('g.warning'), {
        description: t('assetBrowser.failedToSetModelValue'),
      })
      continue
    }
    widget.value = value
  }
}

function isOverCanvas(clientX: number, clientY: number): boolean {
  const canvasElement = useCanvasStore().canvas?.canvas
  if (!canvasElement) return false
  const rect = canvasElement.getBoundingClientRect()
  return (
    clientX >= rect.left &&
    clientX <= rect.right &&
    clientY >= rect.top &&
    clientY <= rect.bottom
  )
}

function addNodeAtPosition(clientX: number, clientY: number): boolean {
  const nodeDef = draggedNode.value
  if (!nodeDef) return false
  const canvas = useCanvasStore().canvas
  if (!canvas) return false
  if (!isOverCanvas(clientX, clientY)) return false

  const pos = canvas.convertEventToCanvasOffset({
    clientX,
    clientY,
  } as PointerEvent)
  const node = withNodeAddSource(pendingSource.value, () =>
    useLitegraphService().addNodeOnGraph(nodeDef, { pos }),
  )
  if (!node) {
    const nodeType = boundDiagnosticField(nodeDef.name)
    reportError(
      new Error(`Failed to add dragged node ${nodeType} to the graph`),
      {
        surface: 'graph',
        errorType: 'failure_adding_dragged_node',
        tags: {
          failure_kind: 'bad_state',
          feature_area: 'nodes',
          operation: 'add',
          outcome: 'failed',
        },
        context: {
          drag_mode: dragMode.value,
          node_type: nodeType,
          has_widget_values: pendingWidgetValues.value !== undefined,
        },
        level: 'error',
      },
    )
    useToast().error(t('g.error'), {
      description: t('assetBrowser.failedToCreateNode'),
    })
    return true
  }

  if (pendingWidgetValues.value)
    applyWidgetValues(node, pendingWidgetValues.value)
  canvas.selectItems([node])
  return true
}

function endDrag(e: PointerEvent) {
  if (!isDragging.value || !draggedNode.value) return
  if (dragMode.value !== 'click') return

  try {
    addNodeAtPosition(e.clientX, e.clientY)
  } finally {
    cancelDrag()
  }
}

function handleKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') cancelDrag()
}

// Prevent LiteGraph's empty-canvas hit-test from deselecting the placed node on pointerup.
function blockCommitPointerDown(e: PointerEvent) {
  if (!isDragging.value || dragMode.value !== 'click') return
  if (!isOverCanvas(e.clientX, e.clientY)) return
  e.stopImmediatePropagation()
}

function setupGlobalListeners() {
  if (listenersSetup) return
  listenersSetup = true

  document.addEventListener('pointerdown', blockCommitPointerDown, true)
  document.addEventListener('pointerup', endDrag, true)
  document.addEventListener('keydown', handleKeydown)
  document.addEventListener('dragover', trackNativeDragPosition)
}

function cleanupGlobalListeners() {
  if (!listenersSetup) return
  listenersSetup = false

  document.removeEventListener('pointerdown', blockCommitPointerDown, true)
  document.removeEventListener('pointerup', endDrag, true)
  document.removeEventListener('keydown', handleKeydown)
  document.removeEventListener('dragover', trackNativeDragPosition)
}

function cancelDrag() {
  isDragging.value = false
  draggedNode.value = null
  dragMode.value = 'click'
  lastNativeDragPosition.value = undefined
  pendingWidgetValues.value = undefined
  pendingSource.value = 'sidebar_drag'
  cleanupGlobalListeners()
}

export function useNodeDragToCanvas() {
  function startDrag(
    nodeDef: ComfyNodeDefImpl,
    {
      mode = 'click',
      widgetValues,
      source = 'sidebar_drag',
    }: StartDragOptions = {},
  ) {
    isDragging.value = true
    draggedNode.value = nodeDef
    dragMode.value = mode
    pendingWidgetValues.value = widgetValues
    pendingSource.value = source
    setupGlobalListeners()
  }

  function handleNativeDrop(clientX: number, clientY: number) {
    if (dragMode.value !== 'native') return
    const tracked = lastNativeDragPosition.value
    try {
      addNodeAtPosition(tracked?.x ?? clientX, tracked?.y ?? clientY)
    } finally {
      cancelDrag()
    }
  }

  return {
    isDragging,
    draggedNode,
    pendingWidgetValues,
    startDrag,
    cancelDrag,
    handleNativeDrop,
  }
}
