<template>
  <div
    class="text-xs"
    :class="
      cn(
        WidgetInputBaseClass,
        'flex w-full items-center justify-center gap-2 px-2',
        useWidgetHeight()
      )
    "
    :data-widget-name="widgetName(widgetId)"
  >
    <template v-if="resolution">
      <span data-testid="resolution-preview-value">
        {{ resolution.width }} × {{ resolution.height }}
      </span>
      <span class="text-muted-foreground">
        {{ resolution.mpLabel }}
      </span>
    </template>
    <span v-else class="text-muted-foreground"> — </span>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { useLiveGraphNode } from '@/composables/useLiveGraphNode'
import type { IWidgetResolutionPreviewOptions } from '@comfyorg/graph-model/widgets'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import {
  widgetName,
  widgetOptions
} from '@/renderer/extensions/vueNodes/widgets/widgetEntity'
import { widgetId as toWidgetId } from '@comfyorg/graph-model/widgetId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import { useWidgetHeight } from '@/types/widgetTypes'
import { useApp } from '@/scripts/appInstance'
import { resolveNode } from '@/utils/litegraphUtil'
import { cn } from '@comfyorg/tailwind-utils'

import { WidgetInputBaseClass } from './layout'

const { widgetId, nodeId } = defineProps<{
  widgetId: WidgetId
  nodeId?: NodeId
}>()

const options = computed<IWidgetResolutionPreviewOptions>(() =>
  widgetOptions(widgetId)
)

const { t } = useI18n()
const widgetValueStore = useWidgetValueStore()

const hostNode = useLiveGraphNode(() =>
  nodeId === undefined
    ? undefined
    : resolveNode(nodeId, useApp().rootGraphOrUndefined)
)

function siblingValue(name: string): unknown {
  const node = hostNode.value
  const graphId = node?.graph?.rootGraph.id
  if (!node || !graphId) return undefined
  return widgetValueStore.getWidget(toWidgetId(graphId, node.id, name))?.value
}

// Python round() ties to even; Math.round ties up.
function roundHalfToEven(value: number): number {
  const floor = Math.floor(value)
  if (value - floor !== 0.5) return Math.round(value)
  return floor % 2 === 0 ? floor : floor + 1
}

const resolution = computed(() => {
  const ratioRaw = siblingValue(options.value.ratio_widget ?? 'aspect_ratio')
  const mpRaw = siblingValue(options.value.megapixels_widget ?? 'megapixels')
  const multipleRaw = siblingValue(options.value.multiple_widget ?? 'multiple')

  const match =
    typeof ratioRaw === 'string'
      ? /^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)/.exec(ratioRaw)
      : null
  const megapixels = typeof mpRaw === 'number' ? mpRaw : NaN
  const multiple =
    typeof multipleRaw === 'number' && multipleRaw > 0 ? multipleRaw : null
  if (
    !match ||
    !Number.isFinite(megapixels) ||
    megapixels <= 0 ||
    multiple === null
  ) {
    return null
  }

  const wRatio = Number(match[1])
  const hRatio = Number(match[2])
  if (!(wRatio > 0) || !(hRatio > 0)) return null
  const scale = Math.sqrt((megapixels * 1024 * 1024) / (wRatio * hRatio))
  const width = roundHalfToEven((wRatio * scale) / multiple) * multiple
  const height = roundHalfToEven((hRatio * scale) / multiple) * multiple
  if (!width || !height) return null

  return {
    width,
    height,
    mpLabel: t('g.megapixelsValue', {
      count: ((width * height) / (1024 * 1024)).toFixed(2)
    })
  }
})
</script>
