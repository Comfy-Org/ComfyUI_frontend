<template>
  <div
    class="widget-text-preview group relative w-full"
    :data-node-tooltip="blockedPreviewTooltip"
  >
    <div
      class="invisible absolute top-1.5 right-1.5 z-10 flex gap-1 group-focus-within:visible group-hover:visible"
    >
      <Button
        variant="textonly"
        size="icon"
        class="hover:bg-foreground/10"
        :title="$t('g.copyToClipboard')"
        :aria-label="$t('g.copyToClipboard')"
        @click="handleCopy"
        @pointerdown.capture.stop
      >
        <i class="icon-[lucide--copy] text-foreground" />
      </Button>
      <Button
        v-if="downloadUrl"
        variant="textonly"
        size="icon"
        class="hover:bg-foreground/10"
        :title="$t('g.download')"
        :aria-label="$t('g.download')"
        @click="handleDownload"
        @pointerdown.capture.stop
      >
        <i class="icon-[lucide--download] text-foreground" />
      </Button>
    </div>

    <MarkdownView
      v-if="showMarkdown"
      class="text-sm"
      :aria-label="previewName"
      :markdown="displayText"
    />
    <Textarea
      v-else
      :model-value="displayText"
      readonly
      :aria-label="previewName"
      :class="
        cn(
          WidgetInputBaseClass,
          'size-full min-h-0 resize-none font-mono text-(length:--comfy-textarea-font-size) leading-normal',
          'overflow-y-auto',
        )
      "
      data-capture-wheel="true"
      @pointerdown.capture.stop
      @pointermove.capture.stop
      @pointerup.capture.stop
    />
  </div>
</template>

<script setup lang="ts">
import type {
  NodeOutputWith,
  ResultItem,
} from '@comfyorg/api-client/executionTypes'
import Button from '@comfyorg/design-system/button/Button'
import Textarea from '@comfyorg/design-system/textarea/Textarea'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { widgetId as toWidgetId } from '@comfyorg/graph-model/widgetId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import { cn } from '@comfyorg/tailwind-utils'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { downloadFile } from '@/base/common/downloadUtil'
import { useToast } from '@/components/ui/toast/toastStore'
import { useCopyToClipboard } from '@/composables/useCopyToClipboard'
import { widgetInputPreview } from '@/composables/widgetInputSource'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { previewBlockMessages } from '@/renderer/extensions/vueNodes/previewBlockMessages'
import { widgetName } from '@/renderer/extensions/vueNodes/widgets/widgetEntity'
import { api } from '@/scripts/api'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'
import {
  stripGraphPrefix,
  useWidgetValueStore,
} from '@/stores/widgetValueStore'
import { resolveNode } from '@/utils/litegraphUtil'

import { WidgetInputBaseClass } from './layout'
import MarkdownView from './MarkdownView.vue'

type SaveTextOutput = NodeOutputWith<{
  files?: ResultItem[]
}>

const MODE_WIDGET_NAME = 'preview_mode'

const { widgetId, nodeId } = defineProps<{
  widgetId: WidgetId
  nodeId?: NodeId
}>()

const previewName = computed(() => widgetName(widgetId))

const modelValue = defineModel<string>({ default: '' })

const livePreview = computed(() => {
  if (nodeId === undefined) return undefined
  const node = resolveNode(nodeId)
  return node?.comfyClass === 'PreviewAny'
    ? widgetInputPreview(node, 'source', nodeId)
    : undefined
})

const displayText = computed(() => {
  if (livePreview.value?.kind !== 'value') return modelValue.value
  const { value } = livePreview.value
  if (typeof value === 'string') return value
  if (typeof value === 'boolean') return value ? 'True' : 'False'
  return modelValue.value
})

const { t } = useI18n()
const settings = useSettingStore()
const blockedPreviewTooltip = computed(() => {
  const preview = livePreview.value
  if (preview?.kind !== 'requiresRun' || !settings.get('Comfy.EnableTooltips'))
    return undefined
  return t('g.textPreviewRequiresRun', {
    reason: t(previewBlockMessages[preview.reason]),
  })
})
const { copyToClipboard } = useCopyToClipboard()
const canvasStore = useCanvasStore()
const widgetValueStore = useWidgetValueStore()
const nodeOutputStore = useNodeOutputStore()
const { nodeToNodeLocatorId } = useWorkflowStore()

const localNodeId = computed(() =>
  nodeId === undefined ? null : stripGraphPrefix(nodeId),
)

const showMarkdown = computed<boolean>(() => {
  const graphId = canvasStore.canvas?.graph?.rootGraph.id
  if (!graphId || localNodeId.value === null) return false
  return (
    widgetValueStore.getWidget(
      toWidgetId(graphId, localNodeId.value, MODE_WIDGET_NAME),
    )?.value === true
  )
})

const savedFile = computed(() => {
  if (nodeId === undefined) return undefined
  const node = resolveNode(nodeId)
  if (!node) return undefined
  const outputs = nodeOutputStore.nodeOutputs[nodeToNodeLocatorId(node)] as
    | SaveTextOutput
    | undefined
  return outputs?.files?.[0]
})

const downloadUrl = computed(() => {
  const file = savedFile.value
  if (!file?.filename) return undefined
  const params = new URLSearchParams({
    filename: file.filename,
    subfolder: file.subfolder ?? '',
    type: file.type ?? 'output',
  })
  return api.apiURL(`/view?${params}`)
})

function handleCopy() {
  void copyToClipboard(displayText.value)
}

function handleDownload() {
  if (!downloadUrl.value) return
  try {
    downloadFile(downloadUrl.value, savedFile.value?.filename, 'node_preview')
  } catch {
    useToast().error(t('g.error'), { description: t('g.failedToDownloadFile') })
  }
}
</script>
