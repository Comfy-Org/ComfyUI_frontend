<template>
  <ViewportWidgetShell
    ref="shell"
    bottom-class="h-12"
    @mouseenter="handleMouseEnter"
    @mouseleave="handleMouseLeave"
    @pointerdown.capture="openPreset = null"
  >
    <template #top>
      <Button
        v-for="option in viewModeOptions"
        :key="option.value"
        variant="textonly"
        size="unset"
        :tooltip="option.tooltip"
        tooltip-side="bottom"
        type="button"
        :class="actionClass(viewMode === option.value)"
        :aria-pressed="viewMode === option.value"
        :aria-label="option.label"
        @click="setViewMode(option.value)"
      >
        <i :class="option.icon" />
        <span v-if="!compact">{{ option.label }}</span>
      </Button>
      <div class="mx-1 h-5 w-px shrink-0 bg-border" />
      <Button
        variant="textonly"
        size="unset"
        :tooltip="previewLabel"
        tooltip-side="bottom"
        type="button"
        :disabled="viewMode === 'object'"
        :class="actionClass(viewMode === 'camera' && previewVisible)"
        :aria-pressed="viewMode === 'camera' && previewVisible"
        :aria-label="previewLabel"
        @click="setPreviewVisible(!previewVisible)"
      >
        <i class="icon-[lucide--picture-in-picture-2]" />
        <span v-if="!compact">{{ $t('cameraAngle.preview') }}</span>
      </Button>
      <span
        class="ml-auto min-w-0 truncate text-muted-foreground"
        :title="prompt"
        data-testid="camera-angle-prompt"
      >
        {{ prompt }}
      </span>
    </template>
    <template #bottom>
      <Select
        v-for="group in presetGroups"
        :key="group.field"
        :model-value="group.current"
        :open="openPreset === group.field"
        @update:model-value="(key) => selectPreset(group.field, key)"
        @update:open="(open) => setPresetOpen(group.field, open)"
      >
        <SelectTrigger
          size="md"
          class="min-w-0 flex-1"
          :aria-label="group.label"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem
            v-for="term in group.terms"
            :key="term.key"
            :value="term.key"
          >
            {{ $t(`cameraAngle.${group.field}.${term.key}`) }}
          </SelectItem>
        </SelectContent>
      </Select>
    </template>
  </ViewportWidgetShell>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import ViewportWidgetShell from '@comfyorg/design-system/common/ViewportWidgetShell'
import Select from '@comfyorg/design-system/select/Select'
import SelectContent from '@comfyorg/design-system/select/SelectContent'
import SelectItem from '@comfyorg/design-system/select/SelectItem'
import SelectTrigger from '@comfyorg/design-system/select/SelectTrigger'
import SelectValue from '@comfyorg/design-system/select/SelectValue'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import type { LGraphNode } from '@comfyorg/litegraph/LGraphNode'
import type { ComponentWidget } from '@comfyorg/litegraph/types/domWidget'
import { getNodeByLocatorId } from '@comfyorg/litegraph/utils/graphTraversalUtil'
import {
  DISTANCE_TERMS,
  HORIZONTAL_TERMS,
  VERTICAL_TERMS,
  distanceTerm,
  horizontalTerm,
  verticalTerm,
} from '@comfyorg/viewport3d/cameraAngle/cameraAngleMath'
import type { CameraAngleTerm } from '@comfyorg/viewport3d/cameraAngle/cameraAngleMath'
import type {
  CameraAngleField,
  CameraAngleViewMode,
} from '@comfyorg/viewport3d/cameraAngle/types'
import { useElementSize } from '@vueuse/core'
import {
  computed,
  onMounted,
  onBeforeUnmount,
  ref,
  useTemplateRef,
  watch,
} from 'vue'
import { useI18n } from 'vue-i18n'

import { useLiveGraphNode } from '@/composables/useLiveGraphNode'
import { actionClass } from '@/extensions/core/load3d/components/menubar/menuBarStyles'
import { useCameraAngle } from '@/extensions/core/load3d/composables/useCameraAngle'
import { widgetNodeLocatorId } from '@/renderer/extensions/vueNodes/widgets/widgetEntity'
import { useApp } from '@/scripts/appInstance'

const { widget, widgetId, nodeId } = defineProps<{
  widget?: ComponentWidget<string | object>
  widgetId?: WidgetId
  nodeId?: NodeId
}>()

const node = useLiveGraphNode(resolveOwnerNode)

const { t } = useI18n()
const shell = useTemplateRef<InstanceType<typeof ViewportWidgetShell>>('shell')
const { width: toolbarWidth } = useElementSize(
  computed(() => shell.value?.toolbar ?? null),
)
const compactWidthThreshold = 420
const compact = computed(
  () => toolbarWidth.value > 0 && toolbarWidth.value < compactWidthThreshold,
)

const {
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
  prompt,
} = useCameraAngle(node, {
  renderedNodeId: () => nodeId,
  faceLabels: () => ({
    back: t('cameraAngle.faces.back'),
    left: t('cameraAngle.faces.left'),
    right: t('cameraAngle.faces.right'),
    top: t('cameraAngle.faces.top'),
    bottom: t('cameraAngle.faces.bottom'),
  }),
})

const previewLabel = computed(() =>
  previewVisible.value
    ? t('cameraAngle.hidePreview')
    : t('cameraAngle.showPreview'),
)

const viewModeOptions = computed<
  {
    value: CameraAngleViewMode
    label: string
    tooltip: string
    icon: string
  }[]
>(() => [
  {
    value: 'camera',
    label: t('cameraAngle.cameraView'),
    tooltip: t('cameraAngle.cameraViewTooltip'),
    icon: 'icon-[lucide--video]',
  },
  {
    value: 'object',
    label: t('cameraAngle.objectView'),
    tooltip: t('cameraAngle.objectViewTooltip'),
    icon: 'icon-[lucide--box]',
  },
])

interface PresetGroup {
  field: CameraAngleField
  label: string
  terms: readonly CameraAngleTerm[]
  current: string
}

const presetGroups = computed<PresetGroup[]>(() => [
  {
    field: 'horizontal',
    label: t('cameraAngle.horizontalLabel'),
    terms: HORIZONTAL_TERMS,
    current: horizontalTerm(state.value.horizontal).key,
  },
  {
    field: 'vertical',
    label: t('cameraAngle.verticalLabel'),
    terms: VERTICAL_TERMS,
    current: verticalTerm(state.value.vertical).key,
  },
  {
    field: 'zoom',
    label: t('cameraAngle.zoomLabel'),
    terms: DISTANCE_TERMS,
    current: distanceTerm(state.value.zoom).key,
  },
])

const openPreset = ref<CameraAngleField | null>(null)

function setPresetOpen(field: CameraAngleField, open: boolean) {
  if (open) openPreset.value = field
  else if (openPreset.value === field) openPreset.value = null
}

function selectPreset(field: CameraAngleField, key: unknown) {
  const group = presetGroups.value.find((g) => g.field === field)
  const term = group?.terms.find((candidate) => candidate.key === key)
  if (term) setField(field, term.preset)
}

function resolveOwnerNode(): LGraphNode | null {
  if (widget?.node) return widget.node
  const locatorId = widgetId && widgetNodeLocatorId(widgetId)
  const graph = useApp().rootGraphOrUndefined
  return locatorId && graph ? getNodeByLocatorId(graph, locatorId) : null
}

onMounted(() => {
  watch(
    node,
    (current) => {
      const container = shell.value?.container
      if (!container) return
      if (current) initialize(container)
      else cleanup()
    },
    { immediate: true },
  )
})

onBeforeUnmount(() => {
  cleanup()
})
</script>
