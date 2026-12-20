<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { downloadFile } from '@/base/common/downloadUtil'
import Button from '@comfyorg/design-system/button/Button'
import Menu from '@comfyorg/design-system/menu/Menu'
import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'
import { useAppMode } from '@/composables/useAppMode'
import { useMediaAssetActions } from '@/platform/assets/composables/useMediaAssetActions'
import { getOutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { extractWorkflowFromAsset } from '@/platform/workflow/utils/workflowExtractionUtil'
import ImagePreview from '@/renderer/extensions/linearMode/ImagePreview.vue'
import LatentPreview from '@/renderer/extensions/linearMode/LatentPreview.vue'
import LinearWelcome from '@/renderer/extensions/linearMode/LinearWelcome.vue'
import LinearArrange from '@/renderer/extensions/linearMode/LinearArrange.vue'
import MediaOutputPreview from '@/renderer/extensions/linearMode/MediaOutputPreview.vue'
import OutputHistory from '@/renderer/extensions/linearMode/OutputHistory.vue'
import { useOutputHistory } from '@/renderer/extensions/linearMode/useOutputHistory'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useProjectPermissions } from '@/platform/workspace/projects/useProjectPermissions'
import type { OutputSelection } from '@/renderer/extensions/linearMode/linearModeTypes'
import { useApp } from '@/scripts/appInstance'
import type { WorkflowChangeTracker } from '@/platform/workflow/management/stores/comfyWorkflow'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import { resultItemUrl } from '@/utils/resultItemUrl'
import { cn } from '@comfyorg/tailwind-utils'

const { t } = useI18n()
const projectsStore = useProjectsStore()
const { can, canCancelQueue } = useProjectPermissions()
const mediaActions = useMediaAssetActions()
const { isBuilderMode, isArrangeMode } = useAppMode()
const { outputs, allOutputs, isWorkflowActive, cancelActiveWorkflowJobs } =
  useOutputHistory()
const { runButtonClick, mobile } = defineProps<{
  runButtonClick?: (e: Event) => void
  mobile?: boolean
}>()

const selectedItem = ref<AssetItem>()
const selectedOutput = ref<AugmentedResultItem>()
const canShowPreview = ref(true)
const latentPreview = ref<string>()
const showSkeleton = ref(false)
const menuSeparator: MenuItem = { separator: true }

const selectedItemMenuEntries = computed<MenuItem[]>(() => {
  const item = selectedItem.value
  if (!item) return []

  let canDelete = true
  if (projectsStore.available) {
    const metadata = getOutputAssetMetadata(item.user_metadata)
    canDelete = metadata?.can_delete === true
  }
  return [
    ...(allOutputs(item).length > 1
      ? [
          {
            icon: 'icon-[lucide--download]',
            label: t('linearMode.downloadAll', {
              count: allOutputs(item).length,
            }),
            command: () => downloadAsset(item),
          },
          ...(canDelete ? [menuSeparator] : []),
        ]
      : []),
    ...(canDelete
      ? [
          {
            icon: 'icon-[lucide--trash-2]',
            label: t('g.delete'),
            command: async () => {
              if (await mediaActions.deleteAssets(item))
                await outputs.invalidate()
            },
          },
        ]
      : []),
  ]
})

function handleSelection(sel: OutputSelection) {
  selectedItem.value = sel.asset
  selectedOutput.value = sel.output
  canShowPreview.value = sel.canShowPreview
  latentPreview.value = sel.latentPreviewUrl
  showSkeleton.value = sel.showSkeleton ?? false
}

function downloadAsset(item?: AssetItem) {
  for (const output of allOutputs(item))
    downloadFile(resultItemUrl(output), output.filename, 'linear')
}

function downloadOutput(output?: AugmentedResultItem) {
  if (!output) return
  const url = resultItemUrl(output)
  if (url) downloadFile(url, undefined, 'linear')
}

async function loadWorkflow(item: AssetItem | undefined) {
  if (!item) return
  const { workflow } = await extractWorkflowFromAsset(item)
  if (!workflow) return

  if (workflow.id !== useApp().rootGraphOrUndefined?.id)
    return useApp().loadGraphData(workflow, true, true, null, {
      initiator: 'user',
    })
  const changeTracker = useWorkflowStore().activeWorkflow?.changeTracker
  if (!changeTracker)
    return useApp().loadGraphData(workflow, true, true, null, {
      initiator: 'user',
    })
  await replaceGraphKeepingOldOnUndo(changeTracker, workflow)
}

async function replaceGraphKeepingOldOnUndo(
  changeTracker: WorkflowChangeTracker,
  workflow: ComfyWorkflowJSON,
) {
  changeTracker.redoQueue = []
  await changeTracker.updateState([workflow], changeTracker.undoQueue)
}

async function rerun(e: Event) {
  if (!runButtonClick) return
  await loadWorkflow(selectedItem.value)
  runButtonClick(e)
}
</script>
<template>
  <section
    v-if="selectedItem || selectedOutput || showSkeleton || isWorkflowActive"
    data-testid="linear-output-info"
    class="flex w-full flex-wrap justify-center gap-2 p-4 text-sm tabular-nums md:z-10"
  >
    <template v-if="selectedItem">
      <Button v-if="can('project.queue', 'write_own')" size="md" @click="rerun">
        {{ t('linearMode.rerun') }}
        <i class="icon-[lucide--refresh-cw]" />
      </Button>
      <Button size="md" @click="() => loadWorkflow(selectedItem)">
        {{ t('linearMode.reuseParameters') }}
        <i class="icon-[lucide--list-restart]" />
      </Button>
      <div class="mx-1 border-r border-border/50" />
    </template>
    <Button
      v-if="selectedOutput"
      :tooltip="t('g.download')"
      size="icon"
      :aria-label="t('g.download')"
      @click="() => downloadOutput(selectedOutput)"
    >
      <i class="icon-[lucide--download]" />
    </Button>
    <Button
      v-if="isWorkflowActive && !selectedItem && canCancelQueue()"
      data-testid="linear-cancel-run"
      variant="destructive"
      @click="cancelActiveWorkflowJobs()"
    >
      <i class="icon-[lucide--x]" />
      {{ t('linearMode.cancelThisRun') }}
    </Button>
    <Menu
      v-if="selectedItem && selectedItemMenuEntries.length > 0"
      :items="selectedItemMenuEntries"
    >
      <template #trigger>
        <Button
          size="icon"
          :aria-label="t('g.moreOptions')"
          icon="icon-[lucide--ellipsis]"
        />
      </template>
    </Menu>
  </section>
  <ImagePreview
    v-if="canShowPreview && latentPreview"
    :mobile
    :src="latentPreview"
    :show-size="false"
  />
  <MediaOutputPreview
    v-else-if="selectedOutput"
    :output="selectedOutput"
    :mobile
  />
  <LatentPreview v-else-if="showSkeleton || isWorkflowActive" />
  <LinearArrange v-else-if="isArrangeMode" />
  <LinearWelcome v-else />
  <OutputHistory
    v-if="!isBuilderMode"
    :class="cn(!mobile && 'z-10 min-w-0')"
    @update-selection="handleSelection"
  />
</template>
