<script
  setup
  lang="ts"
  generic="TNode extends SubgraphInputNode | SubgraphOutputNode"
>
import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'
import { usePointMenu } from '@comfyorg/design-system/lib/menu/usePointMenu'
import Menu from '@comfyorg/design-system/menu/Menu'
import { RenderShape } from '@comfyorg/graph-model/globalEnums'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import type { NodeState } from '@comfyorg/graph-model/nodeState'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import { useLinkStore } from '@comfyorg/graph-state/linkStore'
import { isBreakLinkClick } from '@comfyorg/litegraph/canvas/breakLinkClick'
import type { SlotMenuTarget } from '@comfyorg/litegraph/canvas/slotMenuSource'
import { CanvasPointer } from '@comfyorg/litegraph/CanvasPointer'
import type { SubgraphInputNode } from '@comfyorg/litegraph/subgraph/SubgraphInputNode'
import { SubgraphIONodeBase } from '@comfyorg/litegraph/subgraph/SubgraphIONodeBase'
import type { SubgraphOutputNode } from '@comfyorg/litegraph/subgraph/SubgraphOutputNode'
import {
  isSubgraphInput,
  reorderSubgraphInputs,
  reorderSubgraphOutputs,
} from '@comfyorg/litegraph/subgraph/subgraphUtils'
import { getNodeByState } from '@comfyorg/litegraph/utils/graphTraversalUtil'
import { cn } from '@comfyorg/tailwind-utils'
import { computedWithControl, useEventListener } from '@vueuse/core'
import { partition } from 'es-toolkit'
import { computed, nextTick, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useFocusNode } from '@/composables/canvas/useFocusNode'
import {
  getSlotLinkOptions,
  splitAroundSlotEntries,
} from '@/composables/graph/slotLinkMenu'
import { resolveInputValueSources } from '@/core/graph/subgraph/resolveInputValueSource'
import type {
  EditableInputValueSource,
  InputValueSource,
} from '@/core/graph/subgraph/resolveInputValueSource'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useSlotLinkDragUIState } from '@/renderer/core/canvas/links/slotLinkDragUIState'
import { useCanvasInteractions } from '@/renderer/core/canvas/useCanvasInteractions'
import { useLinkDestinationNavigation } from '@/renderer/core/canvas/useLinkDestinationNavigation'
import { toMenuItems } from '@/renderer/extensions/graphContextMenu/menuOption'
import NodeResizeHandle from '@/renderer/extensions/vueNodes/components/NodeResizeHandle.vue'
import SlotConnectionDot from '@/renderer/extensions/vueNodes/components/SlotConnectionDot.vue'
import { RESIZE_HANDLES } from '@/renderer/extensions/vueNodes/interactions/resize/resizeHandleConfig'
import { useDialogService } from '@/services/dialogService'
import { useSubgraphNavigationStore } from '@/stores/subgraphNavigationStore'

import SubgraphInputValue from './SubgraphInputValue.vue'
import { useSubgraphIoLayout } from './useSubgraphIoLayout'
import { useSubgraphIoReorder } from './useSubgraphIoReorder'

type Port = TNode['allSlots'][number]

const { ioNode } = defineProps<{ ioNode: TNode }>()

const { t } = useI18n()
const navigationStore = useSubgraphNavigationStore()
const canvasStore = useCanvasStore()
const linkStore = useLinkStore()
const {
  handleWheel,
  handlePointerDown,
  handlePointerMove,
  handlePointerUp,
  forwardEventToCanvas,
} = useCanvasInteractions()

const slots = computedWithControl(
  () => ioNode,
  (): TNode['allSlots'] => ioNode.allSlots,
)
useEventListener(
  () => ioNode.subgraph.events,
  [
    'input-added',
    'removing-input',
    'renaming-input',
    'inputs-reordered',
    'output-added',
    'removing-output',
    'renaming-output',
    'outputs-reordered',
    'widget-promoted',
    'widget-demoted',
    'configured',
  ],
  slots.trigger,
)
const isInputNode = computed(() => ioNode === ioNode.subgraph.inputNode)
const graphScope = computed(() => graphScopeOf(ioNode.subgraph))
function isConnected(index: number) {
  return isInputNode.value
    ? linkStore.isOutputSlotConnected(graphScope.value, ioNode.id, index)
    : linkStore.isInputSlotConnected(graphScope.value, ioNode.id, index)
}
const side = computed(() =>
  isInputNode.value
    ? {
        testId: 'subgraph-input-values',
        direction: 'input',
        panel: 'w-(--node-width)',
        row: '',
        edge: '-right-px rounded-r-(--node-radius) border-l-0',
      }
    : {
        testId: 'subgraph-output-ports',
        direction: 'output',
        panel: 'w-fit max-w-(--node-width)',
        row: 'flex-row-reverse',
        edge: '-left-px rounded-l-(--node-radius) border-r-0',
      },
)
const title = computed(() => {
  const host = navigationStore.currentHost
  return host
    ? t('subgraphInputValues.instance', { title: host.title, id: host.id })
    : ioNode.subgraph.name
})

const sources = computed(() => {
  const host = navigationStore.currentHost
  return host && canvasStore.rootGraphId
    ? resolveInputValueSources(canvasStore.rootGraphId, host)
    : new Map<string, InputValueSource>()
})

function upstreamOf(source: InputValueSource | undefined) {
  if (!source || source.kind === 'unavailable') return undefined
  return source.node === navigationStore.currentHost ? undefined : source.node
}

function statusOf(source: InputValueSource | undefined) {
  if (!source || source.kind === 'editable') return undefined
  return t(
    source.kind === 'linked'
      ? 'subgraphInputValues.linked'
      : 'subgraphInputValues.unavailable',
  )
}

function sourceTitleOf(source: EditableInputValueSource | undefined) {
  return source?.shared
    ? `${t('subgraphInputValues.sharedSource')}. ${t('subgraphInputValues.sourceHint')}`
    : t('subgraphInputValues.locateSource')
}

function portFieldsOf(port: Port) {
  const { direction } = side.value
  const isAddPort = port === ioNode.emptySlot
  return {
    port,
    isAddPort,
    reorderable: !isAddPort && !canvasStore.isReadOnly,
    portTestId: isAddPort
      ? `subgraph-add-${direction}`
      : `subgraph-${direction}-port`,
    portLabel: isAddPort ? undefined : port.displayName,
    dotShape:
      port.shape === RenderShape.HollowCircle
        ? RenderShape.HollowCircle
        : RenderShape.CIRCLE,
  }
}

function sourceFieldsOf(
  source: InputValueSource | undefined,
  editedWidgets: Set<WidgetId>,
) {
  const editable = source?.kind === 'editable' ? source : undefined
  const editedEarlier = !!editable && editedWidgets.has(editable.widgetId)
  if (editable) editedWidgets.add(editable.widgetId)
  return {
    shared: editable?.shared,
    editable: editedEarlier ? undefined : editable,
    upstream: upstreamOf(source),
    status: editedEarlier
      ? t('subgraphInputValues.sharedSource')
      : statusOf(source),
    sourceTitle: sourceTitleOf(editable),
  }
}

const sections = computed(() => {
  const ports: Port[] = [...slots.value]
  const [addPort, interfacePorts] = partition(
    ports,
    (port) => port === ioNode.emptySlot,
  )
  const groups = [
    ...partition(
      interfacePorts,
      (port) =>
        !isSubgraphInput(port) || port.getConnectedWidgets().length === 0,
    ),
    addPort,
  ]
  return groups.map((group, index) => {
    const first = groups
      .slice(0, index)
      .reduce((count, earlier) => count + earlier.length, 0)
    return { ports: group, first, last: first + group.length - 1 }
  })
})

const rows = computed(() => {
  const editedWidgets = new Set<WidgetId>()
  const ports: Port[] = [...slots.value]
  return sections.value.flatMap(({ ports: group, first, last }, sectionIndex) =>
    group.map((port, index) => ({
      labelCorners:
        sectionIndex === 0
          ? cn(
              index === 0 && 'rounded-t-(--node-widget-radius)',
              index === group.length - 1 && 'rounded-b-(--node-widget-radius)',
            )
          : 'rounded-(--node-widget-radius)',
      section: { first, last },
      slotIndex: ports.indexOf(port),
      ...portFieldsOf(port),
      ...sourceFieldsOf(
        isInputNode.value ? sources.value.get(port.name) : undefined,
        editedWidgets,
      ),
    })),
  )
})
const hint = computed(() =>
  isInputNode.value && !navigationStore.currentHost
    ? t('subgraphInputValues.enterInstanceHint')
    : undefined,
)

const { focusNodeInstance } = useFocusNode()
async function locate(node: NodeState) {
  const live = getNodeByState(ioNode.subgraph.rootGraph, node)
  if (live) await focusNodeInstance(live)
}

function captureEdits() {
  useWorkflowStore().activeWorkflow?.changeTracker.captureCanvasState()
}

function editPort(edit: (node: SubgraphIONodeBase<Port>) => void) {
  edit(ioNode)
  ioNode.subgraph.setDirtyCanvas(true, true)
  captureEdits()
}

async function renamePort(port: Port) {
  const name = await useDialogService().prompt({
    title: t('g.rename'),
    message: t('g.enterNewNamePrompt'),
    defaultValue: port.displayName,
  })
  if (name) editPort((node) => node.renameSlot(port, name))
}

function isEditable(port: Port) {
  return port !== ioNode.emptySlot && !canvasStore.isReadOnly
}

const { goToSocketLinkDestination } = useLinkDestinationNavigation()

function portTarget(port: Port): SlotMenuTarget | undefined {
  const { inputNode, outputNode } = ioNode.subgraph
  const input = inputNode.slots.findIndex((slot) => slot === port)
  if (input !== -1) return { node: inputNode, slot: input, direction: 'output' }
  const output = outputNode.slots.findIndex((slot) => slot === port)
  if (output !== -1)
    return { node: outputNode, slot: output, direction: 'input' }
}

function portLinkOptions(port: Port) {
  const { canvas } = canvasStore
  const target = portTarget(port)
  if (!canvas || !target) return []
  return getSlotLinkOptions(canvas, ioNode.subgraph, target, {
    goTo: goToSocketLinkDestination,
  })
}

function portMenu(port: Port): MenuItem[] {
  if (!isEditable(port)) return []
  const { leading, trailing } = splitAroundSlotEntries(portLinkOptions(port))
  const trailingItems: MenuItem[] = trailing.length
    ? [{ separator: true }, ...toMenuItems(trailing)]
    : []
  return [
    ...toMenuItems(leading),
    { label: t('contextMenu.Rename Slot'), command: () => renamePort(port) },
    { separator: true },
    {
      label: t('contextMenu.Remove Slot'),
      variant: 'destructive',
      command: () => editPort((node) => node.removeSlot(port)),
    },
    ...trailingItems,
  ]
}

const menuPort = shallowRef<Port>()
const portMenuItems = computed(() =>
  menuPort.value ? portMenu(menuPort.value) : [],
)
const { menuProps, show: showMenu } = usePointMenu()

type PortPress = { port: Port; event: PointerEvent }
let pressing: PortPress | undefined
let lastClick: PortPress | undefined

function drift(from: PointerEvent, to: PointerEvent) {
  return Math.hypot(to.clientX - from.clientX, to.clientY - from.clientY)
}

useEventListener(
  document,
  'pointermove',
  (event: PointerEvent) => {
    if (pressing && drift(pressing.event, event) > CanvasPointer.maxClickDrift)
      pressing = undefined
  },
  { capture: true },
)
useEventListener(
  document,
  ['pointerup', 'pointercancel'],
  (event: PointerEvent) => {
    lastClick = event.type === 'pointerup' ? pressing : undefined
    pressing = undefined
  },
  { capture: true },
)

function completesDoubleClick(event: PointerEvent, port: Port) {
  const previous = lastClick
  lastClick = undefined
  pressing = { port, event }
  return (
    previous?.port === port &&
    event.timeStamp - previous.event.timeStamp <
      CanvasPointer.doubleClickTime &&
    drift(previous.event, event) <= CanvasPointer.maxClickDrift
  )
}

async function renameOnDoubleClick(event: PointerEvent, port: Port) {
  const onControl =
    event.target instanceof Element &&
    !!event.target.closest('.lg-node-widgets, button')
  if (
    event.button !== 0 ||
    onControl ||
    isBreakLinkClick(event) ||
    !isEditable(port)
  )
    return
  if (!completesDoubleClick(event, port)) return
  pressing = undefined
  event.stopPropagation()
  await renamePort(port)
}

function openPortMenu(event: MouseEvent, port: Port) {
  if (!isEditable(port)) return
  menuPort.value = port
  showMenu(event)
}

const { state: linkDrag } = useSlotLinkDragUIState()
const linkDragSource = computed(() =>
  linkDrag.active
    ? canvasStore.canvas?.linkConnector.renderLinks[0]?.fromSlot
    : undefined,
)
function isDimmed(port: Port) {
  const from = linkDragSource.value
  return !!from && !port.isValidTarget(from)
}

const panel = useTemplateRef('panel')
const { style, startResize, resizeHeight } = useSubgraphIoLayout(
  () => ioNode,
  panel,
  () => slots.value,
)

function reorder(from: number, to: number) {
  if (canvasStore.isReadOnly) return
  const order = rows.value
    .filter(({ isAddPort }) => !isAddPort)
    .map(({ slotIndex }) => slotIndex)
  order.splice(to, 0, ...order.splice(from, 1))
  const applied = isInputNode.value
    ? reorderSubgraphInputs(ioNode.subgraph, order)
    : reorderSubgraphOutputs(ioNode.subgraph, order)
  if (applied) captureEdits()
}

const { draggingIndex, rowStyle, startDrag, stepWithKeyboard, cancelDrag } =
  useSubgraphIoReorder(
    () =>
      [
        ...(panel.value?.querySelectorAll<HTMLElement>(
          '[data-subgraph-port]',
        ) ?? []),
      ].slice(0, ioNode.slots.length),
    panel,
    (index) => rows.value[index].section,
    reorder,
  )

watch(
  () =>
    rows.value
      .map(({ port, section }) => `${port.id}:${section.first}:${section.last}`)
      .join(),
  cancelDrag,
)

function isDragged(index: number) {
  return draggingIndex.value === index || undefined
}

function dragRowClass(index: number) {
  if (draggingIndex.value === undefined) return undefined
  return draggingIndex.value === index
    ? 'z-1 rounded-(--node-widget-radius) bg-node shadow-lg'
    : 'transition-transform duration-150'
}

async function stepHandle(event: KeyboardEvent, index: number, id: string) {
  if (!stepWithKeyboard(event, index)) return
  await nextTick()
  panel.value
    ?.querySelector<HTMLElement>(`[data-reorder-handle="${CSS.escape(id)}"]`)
    ?.focus()
}

function stopUnmodifiedKeys(event: KeyboardEvent) {
  if (
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    event.key !== 'Escape'
  ) {
    event.stopPropagation()
  }
}

function forwardToCanvas(event: PointerEvent) {
  const opensMenu = event.button === 2
  const onButton =
    event.target instanceof Element &&
    !!event.target.closest('button, [role="button"]')
  if (!opensMenu && !onButton) forwardEventToCanvas(event)
}
</script>

<template>
  <div
    ref="panel"
    :data-testid="side.testId"
    data-subgraph-io-panel
    :inert="canvasStore.isPickingNodes"
    role="group"
    :aria-label="title"
    :class="
      cn(
        'group/node lg-node pointer-events-auto absolute top-0 left-0 isolate z-panel flex min-h-(--node-height) origin-top-left cursor-grab touch-none flex-col text-xs text-node-foreground contain-layout contain-style',
        side.panel,
      )
    "
    :style
    @wheel="handleWheel"
    @pointerdown.capture="handlePointerDown"
    @pointermove.capture="handlePointerMove"
    @pointerup.capture="handlePointerUp"
    @pointerdown="forwardToCanvas"
    @pointermove="forwardToCanvas"
    @pointerup="forwardToCanvas"
    @keydown="stopUnmodifiedKeys"
  >
    <div
      data-testid="subgraph-input-body"
      class="flex min-h-0 flex-1 flex-col py-5"
      @contextmenu.prevent
      @focusout="captureEdits"
    >
      <div
        v-for="(row, index) in rows"
        :key="row.port.id"
        :data-subgraph-port="row.slotIndex"
        :class="
          cn(
            'relative flex min-w-0 items-center has-data-expands:min-h-0 has-data-expands:flex-1',
            side.row,
            dragRowClass(index),
          )
        "
        :style="rowStyle(index)"
        @contextmenu="openPortMenu($event, row.port)"
        @pointerdown="renameOnDoubleClick($event, row.port)"
      >
        <button
          v-if="row.upstream"
          type="button"
          class="absolute top-1/2 right-full mr-0.5 flex -translate-y-1/2 cursor-pointer items-center gap-1 rounded-sm border-none bg-transparent px-1 text-2xs whitespace-nowrap text-muted-foreground hover:text-foreground"
          :title="row.sourceTitle"
          :aria-label="t('subgraphInputValues.locateSource')"
          @click="locate(row.upstream)"
        >
          <span>{{
            t('subgraphInputValues.fromSource', {
              title: row.upstream.title,
              id: row.upstream.id,
            })
          }}</span>
          <i
            v-if="row.shared"
            role="img"
            class="icon-[lucide--link] size-2"
            :aria-label="t('subgraphInputValues.sharedSource')"
          />
        </button>
        <button
          v-if="row.reorderable"
          type="button"
          :data-reorder-handle="row.port.id"
          :data-dragging="isDragged(index)"
          :aria-label="
            t('subgraphInputValues.reorderPort', { name: row.portLabel })
          "
          :title="t('subgraphInputValues.reorderHint')"
          class="flex h-5 w-4 shrink-0 cursor-grab touch-none items-center justify-center rounded-sm border-none bg-transparent p-0 text-muted-foreground hover:text-foreground data-dragging:cursor-grabbing data-dragging:text-foreground"
          @pointerdown="startDrag($event, index)"
          @keydown="stepHandle($event, index, row.port.id)"
        >
          <i aria-hidden="true" class="icon-[lucide--grip-vertical] size-3.5" />
        </button>
        <div
          class="flex min-h-0 min-w-0 flex-1 flex-col self-stretch has-[.lg-node-widgets]:py-0.5"
          :inert="canvasStore.isReadOnly"
        >
          <SubgraphInputValue
            v-if="!row.isAddPort"
            :class="row.labelCorners"
            :source="row.editable"
            :label="row.port.displayName"
            :status="row.status"
            :resizable="!canvasStore.isReadOnly && !ioNode.pinned"
            @resize="resizeHeight"
            @commit="captureEdits"
          />
        </div>
        <div
          :data-testid="row.portTestId"
          :aria-label="row.portLabel"
          :class="
            cn(
              'lg-slot flex h-5 w-0 shrink-0 cursor-crosshair items-center justify-center',
              isDimmed(row.port) && 'opacity-40',
            )
          "
        >
          <SlotConnectionDot
            data-port-anchor
            class="shrink-0"
            :slot-data="row.port"
            :connected="isConnected(row.slotIndex)"
            :shape="row.dotShape"
          />
        </div>
      </div>
      <p v-if="hint" class="mx-3 my-0 text-muted-foreground">
        {{ hint }}
      </p>
    </div>
    <div
      aria-hidden="true"
      :class="
        cn(
          'pointer-events-none absolute inset-y-0 -z-1 border-2 border-foreground',
          side.edge,
        )
      "
      :style="{ width: `${SubgraphIONodeBase.roundedRadius}px` }"
    />
    <NodeResizeHandle
      v-if="isInputNode"
      :handle="RESIZE_HANDLES[0]"
      @resize="startResize"
    />
    <Menu v-bind="menuProps" :items="portMenuItems" />
  </div>
</template>
