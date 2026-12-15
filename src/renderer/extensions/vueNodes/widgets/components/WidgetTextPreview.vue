<template>
  <div class="widget-text-preview group relative w-full">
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

    <p
      v-if="livePreview?.kind === 'requiresRun'"
      role="status"
      class="text-xs text-muted-foreground"
    >
      {{
        $t('g.textPreviewRequiresRun', {
          reason: $t(previewBlockMessages[livePreview.reason])
        })
      }}
    </p>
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
          'overflow-y-auto'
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
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import Textarea from '@comfyorg/design-system/textarea/Textarea'
import { useCopyToClipboard } from '@/composables/useCopyToClipboard'
import { widgetInputPreview } from '@/composables/widgetInputSource'
import type { PreviewBlock } from '@/core/graph/preview/previewRegistry'
import { useToast } from '@/components/ui/toast/toastStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { api } from '@/scripts/api'
import { downloadFile } from '@/base/common/downloadUtil'
import type {
  NodeOutputWith,
  ResultItem
} from '@comfyorg/api-client/executionTypes'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import {
  stripGraphPrefix,
  useWidgetValueStore
} from '@/stores/widgetValueStore'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { widgetName } from '@/renderer/extensions/vueNodes/widgets/widgetEntity'
import { widgetId as toWidgetId } from '@comfyorg/graph-model/widgetId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import { resolveNode } from '@/utils/litegraphUtil'
import { cn } from '@comfyorg/tailwind-utils'

import MarkdownView from './MarkdownView.vue'
import { WidgetInputBaseClass } from './layout'

type SaveTextOutput = NodeOutputWith<{
  files?: ResultItem[]
}>

const MODE_WIDGET_NAME = 'preview_mode'

const previewBlockMessages = {
  formatSyntax: 'g.textPreviewBlock.formatSyntax',
  formatValue: 'g.textPreviewBlock.formatValue',
  regexPattern: 'g.textPreviewBlock.regexPattern',
  regexCaseFolding: 'g.textPreviewBlock.regexCaseFolding',
  regexExtractMode: 'g.textPreviewBlock.regexExtractMode',
  regexReplacement: 'g.textPreviewBlock.regexReplacement',
  invalidJson: 'g.textPreviewBlock.invalidJson',
  jsonValue: 'g.textPreviewBlock.jsonValue',
  unicodeCaseConversion: 'g.textPreviewBlock.unicodeCaseConversion',
  pythonSerialization: 'g.textPreviewBlock.pythonSerialization',
  textLimit: 'g.textPreviewBlock.textLimit'
} satisfies Record<PreviewBlock['reason'], string>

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
const { copyToClipboard } = useCopyToClipboard()
const canvasStore = useCanvasStore()
const widgetValueStore = useWidgetValueStore()
const nodeOutputStore = useNodeOutputStore()
const { nodeToNodeLocatorId } = useWorkflowStore()

const localNodeId = computed(() =>
  nodeId === undefined ? null : stripGraphPrefix(nodeId)
)

const showMarkdown = computed<boolean>(() => {
  const graphId = canvasStore.canvas?.graph?.rootGraph.id
  if (!graphId || localNodeId.value === null) return false
  return (
    widgetValueStore.getWidget(
      toWidgetId(graphId, localNodeId.value, MODE_WIDGET_NAME)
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
    type: file.type ?? 'output'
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
