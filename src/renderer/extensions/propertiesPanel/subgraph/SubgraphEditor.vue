<script setup lang="ts">
import { useEventListener } from '@vueuse/core'
import { computed, onMounted, ref, shallowRef, watch } from 'vue'

import DraggableList from '@/components/common/DraggableList.vue'
import Button from '@comfyorg/design-system/button/Button'
import { useVueFeatureFlags } from '@/composables/useVueFeatureFlags'
import {
  demoteHostInput,
  demoteWidget,
  getPromotableWidgets,
  isRecommendedWidget,
  nodeWidgets,
  promoteWidget,
  pruneDisconnected,
  refreshPromotedWidgetRendering,
  removePreviewExposure,
  reorderSubgraphInputsByWidgetOrder
} from '@/core/graph/subgraph/promotionUtils'
import {
  promotedInputSource,
  promotedInputWidget
} from '@/core/graph/subgraph/promotedInputWidget'
import type { WidgetItem } from '@/core/graph/subgraph/promotionUtils'
import type { PreviewExposure } from '@/core/schemas/previewExposureSchema'
import type {
  INodeInputSlot,
  ISubgraphInput
} from '@comfyorg/graph-model/slots'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { SubgraphNode } from '@/lib/litegraph/src/subgraph/SubgraphNode'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import AsyncSearchInput from '@comfyorg/design-system/search-input/AsyncSearchInput'
import { useLitegraphService } from '@/services/litegraphService'
import {
  getPreviewExposureHostLocator,
  usePreviewExposureStore
} from '@/stores/previewExposureStore'
import { deriveWidgetVisibility } from '@/types/widgetVisibility'
import { cn } from '@comfyorg/tailwind-utils'

import SubgraphNodeWidget from './SubgraphNodeWidget.vue'

type PromotedRow = {
  kind: 'promoted'
  node: LGraphNode
  input: INodeInputSlot & Partial<ISubgraphInput>
  widget: IBaseWidget
}
type PreviewRow = {
  kind: 'preview'
  node: LGraphNode
  exposure: PreviewExposure
  realWidget?: IBaseWidget
}
type ActiveRow = PromotedRow | PreviewRow

const { node } = defineProps<{ node: SubgraphNode }>()

const previewExposureStore = usePreviewExposureStore()
const searchQuery = ref('')
const { shouldRenderVueNodes } = useVueFeatureFlags()

const promotedRows = shallowRef<readonly PromotedRow[]>([])
function buildPromotedRows(): PromotedRow[] {
  return node.inputs.flatMap((input): PromotedRow[] => {
    const widget = promotedInputWidget(input)
    if (!widget) return []
    const source = promotedInputSource(node, input)
    if (!source) return []
    const sourceNode = node.subgraph._nodes_by_id[source.nodeId]
    if (!sourceNode) return []
    return [{ kind: 'promoted', node: sourceNode, input, widget }]
  })
}
function refreshPromotedRows() {
  promotedRows.value = buildPromotedRows()
}
watch(() => node, refreshPromotedRows, { immediate: true })
useEventListener(
  () => node.subgraph.events,
  [
    'widget-promoted',
    'widget-demoted',
    'input-added',
    'removing-input',
    'inputs-reordered'
  ],
  refreshPromotedRows
)

const activeRows = computed<ActiveRow[]>(() => [
  ...promotedRows.value,
  ...getActivePreviewRows()
])

const activePromotedRows = computed<PromotedRow[]>({
  get() {
    return [...promotedRows.value]
  },
  set(value: PromotedRow[]) {
    reorderSubgraphInputsByWidgetOrder(
      node,
      value.map((row) => ({ widgetId: row.widget.widgetId }))
    )
    refreshPromotedWidgetRendering([node])
  }
})

function getActivePreviewRows(): PreviewRow[] {
  if (!node.graph) return []
  const hostLocator = getPreviewExposureHostLocator(node)
  if (!hostLocator) return []
  const rootGraphId = node.rootGraph.id
  const exposures = previewExposureStore.getExposures(rootGraphId, hostLocator)
  return exposures.flatMap((exposure): PreviewRow[] => {
    const sourceNode = node.subgraph.getNodeById(exposure.sourceNodeId)
    if (!sourceNode) return []
    const realWidget = getPromotableWidgets(sourceNode).find(
      (candidate) => candidate.name === exposure.sourcePreviewName
    )
    return [{ kind: 'preview', node: sourceNode, exposure, realWidget }]
  })
}

const interiorWidgets = computed<WidgetItem[]>(() => {
  const { updatePreviews } = useLitegraphService()
  const interiorNodes = node.subgraph.nodes
  for (const interiorNode of interiorNodes) {
    interiorNode.updateComputedDisabled()
    updatePreviews(interiorNode)
  }
  return interiorNodes
    .flatMap(nodeWidgets)
    .filter(([_, w]: WidgetItem) => !w.computedDisabled)
})

function activeRowSourceKey(row: ActiveRow): string {
  if (row.kind !== 'promoted')
    return `${row.exposure.sourceNodeId}:${row.exposure.sourcePreviewName}`

  const source = promotedInputSource(node, row.input)
  return `${source?.nodeId ?? row.node.id}:${source?.widgetName ?? ''}`
}

const candidateWidgets = computed<WidgetItem[]>(() => {
  const promotedSourceKeys = new Set(activeRows.value.map(activeRowSourceKey))
  return interiorWidgets.value
    .filter(([n, w]) => !promotedSourceKeys.has(`${n.id}:${w.name}`))
    .filter(([, widget]) => {
      const visibility = widget.visibility ?? deriveWidgetVisibility(widget)
      return (
        widget.name.startsWith('$$') ||
        !(shouldRenderVueNodes.value && visibility.surfaces.vueNode === 'never')
      )
    })
})
const filteredCandidates = computed<WidgetItem[]>(() => {
  const query = searchQuery.value.toLowerCase()
  if (!query) return candidateWidgets.value
  return candidateWidgets.value.filter(
    ([n, w]: WidgetItem) =>
      n.title.toLowerCase().includes(query) ||
      w.name.toLowerCase().includes(query)
  )
})

const recommendedWidgets = computed(() =>
  filteredCandidates.value.filter(isRecommendedWidget)
)

function rowMatchesQuery(row: ActiveRow, query: string): boolean {
  return (
    row.node.title.toLowerCase().includes(query) ||
    rowDisplayName(row).toLowerCase().includes(query)
  )
}

const filteredActive = computed<ActiveRow[]>(() => {
  const query = searchQuery.value.toLowerCase()
  if (!query) return activeRows.value
  return activeRows.value.filter((row) => rowMatchesQuery(row, query))
})

const filteredActivePromoted = computed<PromotedRow[]>(() =>
  filteredActive.value.filter(
    (row): row is PromotedRow => row.kind === 'promoted'
  )
)

const filteredActivePreviews = computed<PreviewRow[]>(() =>
  filteredActive.value.filter(
    (row): row is PreviewRow => row.kind === 'preview'
  )
)

function rowDisplayName(row: ActiveRow): string {
  if (row.kind === 'promoted') {
    return row.widget.label || row.widget.name
  }
  return (
    row.realWidget?.label ||
    row.realWidget?.name ||
    row.exposure.sourcePreviewName
  )
}

function rowKey(row: ActiveRow): string {
  return row.kind === 'promoted'
    ? `${row.node.id}: ${row.widget.name}`
    : `${row.node.id}: ${row.exposure.name}`
}

function demoteRow(row: ActiveRow) {
  if (row.kind === 'promoted') {
    demoteHostInput(node, row.input)
    refreshPromotedWidgetRendering([node])
    return
  }
  if (row.realWidget) {
    demoteWidget(row.node, row.realWidget, [node])
    return
  }
  removePreviewExposure(node, row.exposure.name)
  refreshPromotedWidgetRendering([node])
}

function promoteCandidate([sourceNode, widget]: WidgetItem) {
  promoteWidget(sourceNode, widget, [node])
  refreshPromotedRows()
}

function showAll() {
  for (const item of filteredCandidates.value) {
    promoteCandidate(item)
  }
}
function hideAll() {
  for (const row of filteredActive.value) {
    demoteRow(row)
  }
}
function showRecommended() {
  for (const item of recommendedWidgets.value) {
    promoteCandidate(item)
  }
}

onMounted(() => pruneDisconnected(node))
</script>

<template>
  <div class="flex h-full flex-col">
    <div class="flex gap-2 border-b px-4 pt-1 pb-4">
      <AsyncSearchInput
        v-model="searchQuery"
        :clear-label="$t('g.clear')"
        :placeholder="$t('g.searchPlaceholder', { subject: '' })"
        :accessible-label="$t('g.search')"
      />
    </div>

    <div class="flex-1">
      <div
        v-if="
          searchQuery &&
          filteredActive.length === 0 &&
          filteredCandidates.length === 0
        "
        class="px-4 py-10 text-center text-sm text-muted-foreground"
      >
        {{ $t('rightSidePanel.noneSearchDesc') }}
      </div>

      <div
        v-if="filteredActive.length"
        data-testid="subgraph-editor-shown-section"
        class="flex flex-col border-b"
      >
        <div
          class="sticky top-0 z-10 flex min-h-12 items-center justify-between px-4 backdrop-blur-xl"
        >
          <div class="line-clamp-1 text-sm font-semibold uppercase">
            {{ $t('subgraphStore.shown') }}
          </div>
          <a
            class="cursor-pointer text-right text-xs font-normal whitespace-nowrap text-muted-foreground hover:text-primary"
            @click.stop="hideAll"
          >
            {{ $t('subgraphStore.hideAll') }}</a
          >
        </div>
        <DraggableList v-slot="{ dragClass }" v-model="activePromotedRows">
          <SubgraphNodeWidget
            v-for="row in filteredActivePromoted"
            :key="rowKey(row)"
            :data-nodeid="row.node.id"
            :class="cn(!searchQuery && dragClass, 'bg-background')"
            :node-title="row.node.title"
            :widget-name="rowDisplayName(row)"
            :is-draggable="!searchQuery"
            is-physical
            is-shown
            @toggle-visibility="demoteRow(row)"
          />
        </DraggableList>
        <div class="mt-0.5 space-y-0.5 px-2 pb-2">
          <SubgraphNodeWidget
            v-for="row in filteredActivePreviews"
            :key="rowKey(row)"
            :data-nodeid="row.node.id"
            class="bg-background"
            :node-title="row.node.title"
            :widget-name="rowDisplayName(row)"
            :is-draggable="false"
            is-shown
            @toggle-visibility="demoteRow(row)"
          />
        </div>
      </div>

      <div
        v-if="filteredCandidates.length"
        data-testid="subgraph-editor-hidden-section"
        class="flex flex-col border-b"
      >
        <div
          class="sticky top-0 z-10 flex min-h-12 items-center justify-between px-4 backdrop-blur-xl"
        >
          <div class="line-clamp-1 text-sm font-semibold uppercase">
            {{ $t('subgraphStore.hidden') }}
          </div>
          <a
            class="cursor-pointer text-right text-xs font-normal whitespace-nowrap text-muted-foreground hover:text-primary"
            @click.stop="showAll"
          >
            {{ $t('subgraphStore.showAll') }}</a
          >
        </div>
        <div class="mt-0.5 space-y-0.5 px-2 pb-2">
          <SubgraphNodeWidget
            v-for="[node, widget] in filteredCandidates"
            :key="`${node.id}:${widget.name}`"
            :data-nodeid="node.id"
            class="bg-background"
            :node-title="node.title"
            :widget-name="widget.name"
            @toggle-visibility="promoteCandidate([node, widget])"
          />
        </div>
      </div>

      <div
        v-if="recommendedWidgets.length"
        class="flex justify-center border-b py-4"
      >
        <Button size="sm" class="px-3 py-0.5" @click.stop="showRecommended">
          {{ $t('subgraphStore.showRecommended') }}
        </Button>
      </div>
    </div>
  </div>
</template>
